"""Invoice impact of an amendment. Fixed rules, no model.

A casebook change is also a billing change: a new visit is a new line in every site's
per-visit budget, new forms and rules are hours on the CRO's change order, new samples are
units on the lab's work order. This module derives those lines from the casebook diff and
the enrolled participants, and says who has to check each one. The checker depends on the
party: a site confirms only its own counts, the CRO verifies every line against contract
rates, the sponsor approves the money.

The rate card is synthetic (the real contracts are not public); the quantities are computed.
"""
from __future__ import annotations

import re

from . import casebook, seed

# Synthetic rate card, USD.
RATES = {
    "visit": 185.0,          # site, per new visit performed
    "procedure": 65.0,       # site, per new assessment at an existing visit
    "datapoint": 8.0,        # site, per added field collected
    "reconsent": 120.0,      # site, per participant re-consented
    "ec_submission": 750.0,  # site, ethics committee submission of the amendment
    "config_hour": 165.0,    # CRO, casebook configuration
    "uat_hour": 150.0,       # CRO, validation
    "activation": 350.0,     # CRO, per site rolled out
    "dm_visit": 22.0,        # CRO, data management and SDV per new visit
    "sample": 140.0,         # central lab, per sample analysed
}
CONFIG_HOURS = {"add_event": 1.0, "add_event_group": 0.5, "set_event_window": 0.25, "add_form": 2.0, "add_item": 0.5,
                "assign_form": 0.25, "add_codelist_entries": 0.25, "add_rule": 2.5, "modify_rule": 1.5, "update_review_plan": 0.5}
LAB_FORM = re.compile(r"sampl|blood|\blab", re.I)

DOCS = {
    "site": {"title": "Site budgets", "sub": "Clinical trial agreement, per-visit schedule", "flow": "Site → Sponsor, paid through the CRO"},
    "cro": {"title": "CRO change order", "sub": "Work order change CO-001", "flow": "CRO → Sponsor"},
    "lab": {"title": "Central lab work order", "sub": "Sample analysis", "flow": "Lab → Sponsor"},
}
# Who checks a line in each document, and what their check means. Order is the order shown.
DUTIES = {
    "site": [("site", "Confirms participants and visit counts"), ("cro", "Verifies against contract rates"), ("sponsor", "Approves the budget increase")],
    "cro": [("cro", "Confirms scope and hours"), ("sponsor", "Approves the change order")],
    "lab": [("cro", "Confirms sample counts"), ("sponsor", "Approves the work order")],
}


def _ahead(subject: dict, event: dict) -> bool:
    """Is this event still to come for a participant in treatment?"""
    if subject["status"] != "treatment" or event["day"] is None:
        return False
    return event["day"] + (event.get("window_after") or 0) >= subject["study_day"]


def _money(lines: list[dict]) -> float:
    return round(sum(x["amount"] for x in lines), 2)


def _part(label: str, qty: float, rate: float, unit: str) -> dict:
    return {"label": label, "qty": qty, "rate": rate, "unit": unit, "amount": round(qty * rate, 2)}


def lines_for(v1: dict, v2: dict, ops: list[dict], subjects_n: int, sites: list[dict]) -> list[dict]:
    old_events = {e["id"] for e in v1["events"]}
    old_forms = {f["id"] for f in v1["forms"]}
    ev = {e["id"]: e for e in v2["events"]}
    new_events = [e for e in v2["events"] if e["id"] not in old_events and e["day"] is not None]
    # new form-at-visit cells on visits that already existed
    new_cells = [(f, e) for f, evs in v2["schedule"].items() for e in evs if e in old_events and e not in v1["schedule"].get(f, [])]
    # fields added to forms that already existed, counted at each visit the form is collected
    old_items = {f["id"]: {i["id"] for i in f["items"]} for f in v1["forms"]}
    new_items = [(f["id"], i["id"]) for f in v2["forms"] if f["id"] in old_forms for i in f["items"] if i["id"] not in old_items[f["id"]]]
    form_label = {f["id"]: f["label"] for f in v2["forms"]}
    lab_forms = {f for f in v2["schedule"] if LAB_FORM.search(form_label.get(f, ""))}

    def drivers(kinds, pred=lambda o: True):
        return [{"op_id": o["op_id"], "kind": o["kind"], "target": o["target_id"], "page": o.get("source_page"), "quote": o.get("source_quote")}
                for o in ops if o["kind"] in kinds and pred(o)]

    # the same money, grouped by the protocol change that causes it
    causes: dict[str, dict] = {}

    def cause(key, label, detail, amount, op=None):
        c = causes.setdefault(key, {"label": label, "detail": detail, "amount": 0.0, "page": (op or {}).get("source_page"), "quote": (op or {}).get("source_quote")})
        c["amount"] = round(c["amount"] + amount, 2)

    def op_for(target, kinds):
        return next((o for o in ops if o["kind"] in kinds and o["target_id"] == target), None)

    out, tot_visits, tot_samples, tot_proc = [], 0, 0, 0
    for s in sites:
        visits = samples = proc = points = 0
        touched = set()
        for p in s["subjects"]:
            for e in new_events:
                if (p["pk_substudy"] if e["dynamic"] else True) and _ahead(p, e):
                    visits += 1
                    touched.add(p["id"])
                    n = sum(e["id"] in v2["schedule"].get(f, []) for f in lab_forms)
                    samples += n
                    cause("visits", "New visits: " + ", ".join(x["id"] for x in new_events), "Visit fees, data review and samples",
                          RATES["visit"] + RATES["dm_visit"] + n * RATES["sample"], op_for(e["id"], {"add_event"}))
            for f, e in new_cells:
                if _ahead(p, ev[e]):
                    proc += 1
                    samples += f in lab_forms
                    cause("cell:" + f, form_label.get(f, f), "Collected at more visits", RATES["procedure"] + (f in lab_forms) * RATES["sample"],
                          op_for(f, {"assign_form", "add_form"}))
            for f, _ in new_items:
                n = sum(_ahead(p, ev[e]) for e in v1["schedule"].get(f, []) if e in ev)
                points += n
                if n:
                    k = sum(x == f for x, _ in new_items)
                    cause("item:" + f, form_label.get(f, f), f"{k} new field{'s' if k != 1 else ''} at every visit that collects it", n * RATES["datapoint"], op_for(f, {"add_item"}))
        if touched:
            cause("visits", "", "", len(touched) * RATES["reconsent"])
        cause("setup", "Amendment set-up", "Ethics submissions, casebook build, validation, site rollout", RATES["ec_submission"])
        parts = [_part("Ethics committee submission", 1, RATES["ec_submission"], "submission")]
        if visits:
            parts += [_part("New visits for enrolled participants", visits, RATES["visit"], "visit"),
                      _part("Re-consent", len(touched), RATES["reconsent"], "participant")]
        if proc:
            parts.append(_part("New assessments at existing visits", proc, RATES["procedure"], "assessment"))
        if points:
            parts.append(_part("Added fields", points, RATES["datapoint"], "field"))
        tot_visits, tot_samples, tot_proc = tot_visits + visits, tot_samples + samples, tot_proc + proc
        out.append({"id": f"SITE-{s['id']}", "doc": "site", "site_id": s["id"], "label": f"{s['id']} · {s['name']}",
                    "note": f"{len(touched)} participant{'s' if len(touched) != 1 else ''}, {visits} new visit{'s' if visits != 1 else ''}"
                            if visits else ("No new visits" if not proc and not points else f"{proc} new assessments"),
                    "parts": parts, "amount": _money(parts),
                    "drivers": drivers({"add_event", "assign_form", "add_item"})[:8]})

    hours = sum(CONFIG_HOURS.get(o["kind"], 0.5) for o in ops)
    n_rules = sum(o["kind"] in ("add_rule", "modify_rule") for o in ops)
    uat = subjects_n * 1.5 + n_rules * 0.5
    live = sum(bool(s["ec_approved"]) for s in sites)
    cro = [("CRO-CONFIG", "Casebook configuration", f"{len(ops)} changes to the build", [_part("Configuration", hours, RATES["config_hour"], "hour")], drivers(set(CONFIG_HOURS))),
           ("CRO-UAT", "Validation", f"{subjects_n} test subjects, {n_rules} rules", [_part("Validation", uat, RATES["uat_hour"], "hour")], drivers({"add_rule", "modify_rule"})),
           ("CRO-ROLLOUT", "Site rollout and training", f"{live} sites with ethics approval", [_part("Site activation", live, RATES["activation"], "site")], [])]
    if tot_visits:
        cro.append(("CRO-DM", "Data management and SDV", f"{tot_visits} new visits to review", [_part("New visits reviewed", tot_visits, RATES["dm_visit"], "visit")],
                    drivers({"add_event", "update_review_plan"})))
    out += [{"id": i, "doc": "cro", "site_id": None, "label": lab, "note": note, "parts": parts, "amount": _money(parts), "drivers": d[:8]} for i, lab, note, parts, d in cro]
    cause("setup", "", "", hours * RATES["config_hour"] + uat * RATES["uat_hour"] + live * RATES["activation"])
    if tot_samples:
        parts = [_part("Samples analysed", tot_samples, RATES["sample"], "sample")]
        out.append({"id": "LAB-SAMPLES", "doc": "lab", "site_id": None, "label": "Sample analysis", "note": f"{tot_samples} more samples from enrolled participants",
                    "parts": parts, "amount": _money(parts), "drivers": drivers({"assign_form", "add_event"}, lambda o: o["kind"] == "add_event" or o["target_id"] in lab_forms)[:8]})
    return out, sorted(causes.values(), key=lambda c: -c["amount"])


def _target(store, oid: str) -> tuple[dict, list[dict], int] | None:
    b = store.amendment["builds"].get(oid)
    if not b:
        return None
    try:
        return casebook.apply_diff(store.v1, b["ops"]), b["ops"], len(b["subjects"])
    except Exception:
        return None


def impact(store, role: str, site_id: str | None = None) -> dict | None:
    """Everything the Invoice impact page shows for this person. None until the amendment is planned."""
    a = store.amendment
    if not a["builds"]:
        return None
    by_option = {}
    for oid in a["builds"]:
        t = _target(store, oid)
        if t:
            ls, _ = lines_for(store.v1, *t, store.sites)
            by_option[oid] = {"total": _money(ls), **{d: _money([x for x in ls if x["doc"] == d]) for d in DOCS}}
    basis = a["chosen"] or next((o["id"] for o in a["options"] if o.get("recommended") and o["id"] in by_option), next(iter(by_option), None))
    t = basis and _target(store, basis)
    if not t:
        return None
    # once signed, the signed casebook is the basis, not the plan
    v2 = store.casebooks.get(2) or t[0]
    lines, causes = lines_for(store.v1, v2, t[1], t[2], store.sites)
    site_user = {s["id"]: s["coordinator"] for s in store.sites}
    people = {u["role"]: u["name"] for u in store.users.values() if u["role"] != "site"}
    done = store.billing_checks.get(basis, {})
    is_open = bool(a["chosen"])
    for x in lines:
        x["checks"] = []
        for r, duty in DUTIES[x["doc"]]:
            mine = r == role and (r != "site" or x["site_id"] == site_id)
            x["checks"].append({"role": r, "who": site_user[x["site_id"]] if r == "site" else people[r], "duty": duty,
                                "done": done.get(x["id"], {}).get(r), "mine": mine})
        x["status"] = "checked" if all(c["done"] for c in x["checks"]) else "open"
    if role == "site":   # a site sees its own budget only
        lines = [x for x in lines if x["site_id"] == site_id]
    todo = [x["id"] for x in lines for c in x["checks"] if c["mine"] and not c["done"]]
    return {"basis": basis, "final": 2 in store.casebooks, "open": is_open, "by_option": by_option, "lines": lines, "total": _money(lines), "causes": [] if role == "site" else causes,
            "docs": [{"id": d, **meta, "total": _money([x for x in lines if x["doc"] == d]),
                      "duties": [{"role": r, "duty": duty} for r, duty in DUTIES[d]]} for d, meta in DOCS.items() if any(x["doc"] == d for x in lines)],
            "todo": todo, "rates": RATES, "today": seed.TODAY.isoformat()}


def check(store, role: str, site_id: str | None, user_id: str, name: str, line_ids: list[str]) -> list[str]:
    """Record this person's check on each line that is theirs to check. Returns the ids recorded."""
    view = impact(store, role, site_id)
    if not view or not view["open"]:
        raise ValueError("Nothing to check until a design is chosen.")
    ok = []
    for x in view["lines"]:
        if x["id"] not in line_ids:
            continue
        c = next((c for c in x["checks"] if c["mine"]), None)
        if not c or c["done"]:
            continue
        e = store.ledger.append(actor_type="person", actor_id=user_id, role=role, action="invoice_line_checked", record=x["id"],
                                after={"amount_usd": x["amount"], "document": x["doc"], "basis": f"option {view['basis']}"}, reason=c["duty"])
        store.billing_checks.setdefault(view["basis"], {}).setdefault(x["id"], {})[role] = {"by": name, "at": e["ts"], "seq": e["seq"]}
        ok.append(x["id"])
    if line_ids and not ok:
        raise ValueError("None of these lines is yours to check.")
    return ok
