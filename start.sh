#!/usr/bin/env bash
# C2, C3: Start the 24-hour server on the user's remote Linux server.
set -euo pipefail

export PORT="${PORT:-3880}"
export HOST="${HOST:-0.0.0.0}"
export REMOTE_DEPLOYED="1"

exec node src/server.js
