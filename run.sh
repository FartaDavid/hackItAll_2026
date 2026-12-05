#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

MODE="${1:-mock}"

if [[ "$MODE" == "-h" || "$MODE" == "--help" ]]; then
  cat <<'EOF'
ORIGIN 2080 — Local Website Runner

Usage:
  ./run.sh          Start all 3 websites in interactive mock mode (default)
  ./run.sh mock     Start all 3 websites in interactive mock mode (no backend needed)
  ./run.sh live     Setup local secrets/DB if needed and start Express + all 3 websites

Websites:
  ORIGIN Authority  ->  http://authority.localhost:5173
  ORIGIN Wallet     ->  http://wallet.localhost:5174
  ORIGIN Democracy  ->  http://democracy.localhost:5175
EOF
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed or not in PATH." >&2
  exit 1
fi

if [[ ! -d node_modules ]]; then
  echo "Installing workspace dependencies (npm ci)..."
  npm ci
fi

case "$MODE" in
  mock)
    exec npm run dev:mock
    ;;
  live)
    if [[ ! -f .env || ! -f var/origin.sqlite ]]; then
      echo "Initializing local secrets, keys, and SQLite seed (npm run setup:local)..."
      npm run setup:local
    fi
    echo "Starting Express API (127.0.0.1:4000) + Authority (:5173) + Wallet (:5174) + Democracy (:5175)..."
    exec npm run dev
    ;;
  *)
    echo "Unknown mode: $MODE" >&2
    echo "Run './run.sh --help' for usage." >&2
    exit 1
    ;;
esac
