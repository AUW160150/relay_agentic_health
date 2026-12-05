"""Build the cache used by demo mode (RELAY_MODE=demo).

Runs the sponsor's read / plan / audit stages once against a recorded live session
(default replays/live5), with no network, and saves what they produced: the amendment
record and every audit-trail step. Demo mode plays that back in a few seconds instead of
calling the models again.

  backend/.venv/bin/python scripts/build_demo_cache.py [session]
"""
import asyncio
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["RELAY_MODE"] = "live"
os.environ["RELAY_TOUR"] = "0"

from relay import config, llm  # noqa: E402
from relay.orchestrator import Agent, Store  # noqa: E402

SPONSOR = "elena.marsh@sponsor.example"


class Hub:
    async def broadcast(self, msg):
        pass


async def main(session: str):
    llm.recorder.start(session, True, 100000)
    store = Store(Path(tempfile.mkdtemp()))
    llm.on_call = store.on_model_call

    async def send(msg):
        pass

    ag = Agent(store, Hub(), SPONSOR, send)
    steps = []
    real = ag.proof

    async def proof(title, **kw):
        mo = kw.get("model_out") or {}
        steps.append({"state": ag.flow.state, "title": title,
                      **{k: v for k, v in kw.items() if k != "model_out"},
                      "model": mo.get("model"), "prompt_hash": mo.get("prompt_hash")})
        return await real(title, **kw)

    ag.proof = proof
    await ag.run_sponsor()
    a = store.amendment
    assert store.flow.state == "gate_option", store.flow.state
    out = {"session": session, "steps": steps,
           "amendment": {k: a[k] for k in ("changes", "summary", "protocol", "options", "builds", "audits")},
           "pipeline": {j: {k: p[k] for k in ("detail", "calls", "seconds", "cost_usd")} for j, p in store.pipeline.items() if p["calls"] or p["detail"]}}
    path = ROOT / "backend" / "relay" / "data" / "demo_cache.json"
    path.write_text(json.dumps(out, indent=1))
    print(f"{path.relative_to(ROOT)}: {len(steps)} steps, {len(a['changes'])} changes, options {[o['id'] for o in a['options']]}, "
          f"builds {{{', '.join(f'{k}: {len(b['ops'])} ops' for k, b in a['builds'].items())}}}")


asyncio.run(main(sys.argv[1] if len(sys.argv) > 1 else "live5"))
