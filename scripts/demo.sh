#!/bin/sh
# Start RELAY in demo mode: reading, planning and audit are played back from a cached live run
# (backend/relay/data/demo_cache.json) and the build is entered by script. No key, no network.
#   scripts/demo.sh                       http://127.0.0.1:8017
#   RELAY_DEMO_PACE=0.6 scripts/demo.sh   slower playback of the cached steps (seconds per step, default 0.3)
# Rebuild the cache from a recorded session with: backend/.venv/bin/python scripts/build_demo_cache.py live5
RELAY_MODE=demo exec "$(dirname "$0")/dev_server.sh" "$@"
