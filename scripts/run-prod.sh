#!/usr/bin/env bash
set -euo pipefail
node scripts/preflight.js || true
exec node scripts/start-all.js
