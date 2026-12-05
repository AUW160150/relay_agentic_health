"""Schedule impact of each design candidate. Fixed rules, no model.

The planner proposes several ways to build an amendment. They differ most in what they do to
the visit schedule: new visits, moved windows, forms collected at more visits. This module
applies each candidate's operations to casebook v1 one at a time, records what every operation
does to the schedule, and attributes it to the protocol change the operation cites. The result
answers two questions for the person choosing: which protocol change moves the schedule, and
what the schedule looks like under each candidate.
"""
from __future__ import annotations

import copy
import hashlib
import json

from . import casebook


def _win(e: dict) -> str:
    if e["window_before"] is None and e["window_after"] is None:
        return "no window"
    b, a = e["window_before"] or 0, e["window_after"] or 0
    return f"±{a} d" if a == b else f"-{b}/+{a} d"


def _state(cb: dict) -> tuple[dict, set]:
    events = {e["id"]: (e["day"], e["window_before"], e["window_after"]) for e in cb["events"]}
    cells = {(f, e) for f, evs in cb["schedule"].items() for e in evs}
    return events, cells


def _other(op: dict) -> str:
    """One line for an operation that leaves the schedule alone."""
    k, t = op["kind"], op["target_id"]
    if k == "add_item":
        return f"New item {(op.get('item') or {}).get('id', '')} on form {t}"
    if k == "add_codelist_entries":
        return f"Codelist {t}: {', '.join(op.get('entries') or [])}"
    if k in ("add_rule", "modify_rule"):
        return f"Rule {t} {'added' if k == 'add_rule' else 'modified'}"
    if k == "add_form":
        return f"New form {t}"
    if k == "update_review_plan":
        return f"Review plan {t} extended"
    return f"{k.replace('_', ' ')} {t}"


def candidate(v1: dict, ops: list[dict], changes: list[dict]) -> dict:
    """The schedule one candidate produces, and where each difference from v1 comes from."""
    cb = copy.deepcopy(v1)
    by_id = {c["id"]: c for c in changes}
    old_events, old_cells = _state(v1)
    event_source: dict[str, dict] = {}
    cell_source: dict[str, dict] = {}
    drivers: dict[str, dict] = {}

    # An operation may cite several protocol changes. Its schedule effect is credited to the one that
    # the most operations in this candidate cite, so one set of new visits is not listed under two changes.
    weight: dict[str, int] = {}
    for op in ops:
        for c in op.get("source_change_ids") or []:
            weight[c] = weight.get(c, 0) + (3 if op["kind"] in ("add_event", "set_event_window", "assign_form") else 1)

    def cited(op: dict) -> list[str]:
        return sorted((c for c in op.get("source_change_ids") or [] if c in by_id), key=lambda c: -weight.get(c, 0))

    def source(op: dict) -> dict:
        cid = next(iter(cited(op)), None)
        return {"change_id": cid, "op_id": op.get("op_id"), "page": op.get("source_page") or (by_id[cid]["page"] if cid else None),
                "quote": op.get("source_quote") or (by_id[cid]["quote"] if cid else None)}

    def note(op: dict, text: str, on_schedule: bool):
        ids = cited(op)
        for cid in (ids[:1] if on_schedule else ids):
            d = drivers.setdefault(cid, {"schedule": [], "other": []})
            d["schedule" if on_schedule else "other"].append(text)

    for op in ops:
        before_e, before_c = _state(cb)
        try:
            casebook.apply_op(cb, op)
        except casebook.DiffError:
            continue
        after_e, after_c = _state(cb)
        labels = {e["id"]: e for e in cb["events"]}
        touched = False
        for eid in [e for e in after_e if e not in before_e]:
            e = labels[eid]
            event_source[eid] = source(op)
            note(op, f"New visit {e['label']} on Day {e['day']}" if e["day"] is not None else f"New unscheduled visit {e['label']}", True)
            touched = True
        for eid in [e for e in after_e if e in before_e and after_e[e] != before_e[e]]:
            event_source[eid] = source(op)
            note(op, f"{labels[eid]['label']}: window now {_win(labels[eid])}", True)
            touched = True
        added = sorted(after_c - before_c)
        if added:
            form = added[0][0]
            for f, e in added:
                cell_source[f"{f}@{e}"] = source(op)
            note(op, f"Form {form} collected at {', '.join(labels[e]['label'] for _, e in added if e in labels)}", True)
            touched = True
        if not touched:
            note(op, _other(op), False)

    new_events = [e for e in cb["events"] if e["id"] not in old_events]
    changed = [e for e in cb["events"] if e["id"] in old_events and (e["day"], e["window_before"], e["window_after"]) != old_events[e["id"]]]
    new_cells = _state(cb)[1] - old_cells
    return {
        "events": cb["events"], "event_groups": cb["event_groups"], "schedule": cb["schedule"],
        "forms": [{"id": f["id"], "label": f["label"], "new": f["id"] not in {x["id"] for x in v1["forms"]}} for f in cb["forms"]],
        "new_events": [e["id"] for e in new_events], "changed_events": [e["id"] for e in changed],
        "counts": {"events_before": len(v1["events"]), "events_after": len(cb["events"]), "visits_added": len(new_events), "visits_changed": len(changed),
                   "cells_added": len(new_cells), "forms_added": sum(f["id"] not in {x["id"] for x in v1["forms"]} for f in cb["forms"])},
        "event_source": event_source, "cell_source": cell_source, "drivers": drivers,
    }


def view(st) -> dict | None:
    """Every candidate side by side, plus the protocol changes that move the schedule in at least one of them."""
    a = st.amendment
    if not a["builds"]:
        return None
    cache = st.__dict__.setdefault("_schedule_cache", {})
    options = {}
    for oid, b in a["builds"].items():
        key = hashlib.sha256(json.dumps([st.v1.get("version"), len(st.v1["events"]), [o.get("op_id") for o in b["ops"]]]).encode()).hexdigest()
        if cache.get(oid, (None,))[0] != key:
            cache[oid] = (key, candidate(st.v1, b["ops"], a["changes"]))
        options[oid] = cache[oid][1]
    moving = [c for c in a["changes"] if any(o["drivers"].get(c["id"], {}).get("schedule") for o in options.values())]
    drivers = [{**{k: c.get(k) for k in ("id", "type", "section", "page", "quote", "summary")},
                "cited": bool(c.get("citation") and (c["citation"]["ok"] or c["citation"]["moved"])),
                "by_option": {oid: o["drivers"].get(c["id"], {"schedule": [], "other": []}) for oid, o in options.items()}} for c in moving]
    return {"options": options, "drivers": drivers, "chosen": a["chosen"]}


def spoken(v: dict, option_ids: list[str]) -> str:
    """Two sentences for the agent: which change moves the schedule, and how the candidates differ."""
    if not v or not v["drivers"]:
        return ""
    top = max(v["drivers"], key=lambda d: max(len(x["schedule"]) for x in d["by_option"].values()))
    parts = []
    for oid in option_ids:
        c = v["options"][oid]["counts"]
        n = c["visits_added"]
        parts.append(f"option {oid} adds {n} visit{'s' if n != 1 else ''}" if n else f"option {oid} keeps the {c['events_before']} visits")
    rest = ", ".join(parts) + "."
    return f"The schedule moves because of {top['id']} on page {top['page']}: {top['summary']} " + rest[0].upper() + rest[1:]
