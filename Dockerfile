# RELAY: one container. Stage 1 builds the UI, stage 2 runs the server, which also serves the UI.
FROM node:22-slim AS ui
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
# The eval and browser-test packages are not needed to serve the app.
RUN grep -vE '^(matplotlib|numpy|playwright|pytest|pytest-asyncio)==' backend/requirements.txt > /tmp/req.txt && pip install -r /tmp/req.txt
COPY backend/relay backend/relay
COPY config config
COPY assets assets
COPY --from=ui /ui/dist frontend/dist
# Demo mode by default: reading, planning and audit are played back from the cached run, so no key is
# needed. Set GEMINI_API_KEY as well to turn the voice on; set RELAY_MODE=live for real model calls.
ENV RELAY_MODE=demo RELAY_DATA_DIR=/tmp/relay-data
WORKDIR /app/backend
CMD ["sh", "-c", "exec python -m uvicorn relay.app:app --host 0.0.0.0 --port ${PORT:-8017} --log-level warning"]
