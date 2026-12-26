#!/usr/bin/env bash
# Starts backend + desktop window; stops the backend on exit.
set -e
root="$(cd "$(dirname "$0")" && pwd)"
(cd "$root/backend" && exec .venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8756) &
backend=$!
trap 'kill "$backend" 2>/dev/null' EXIT
cd "$root/frontend" && npm run tauri dev
