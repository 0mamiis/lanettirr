#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="$ROOT/.runtime/pids.txt"

if [ -f "$PID_FILE" ]; then
  while read -r name pid; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1; then
      kill "$pid" >/dev/null 2>&1 || true
    fi
  done < "$PID_FILE"
fi

for pat in "$ROOT/mega-bridge/index.js" "$ROOT/index.js" "$ROOT/trhub/hub.mjs" "$ROOT/kraptor-bridge/server.mjs" "$ROOT/kraptor-bridge/pluginchild.mjs" "$ROOT/egress/egress.mjs" "mega-bridge/index.js" "trhub/hub.mjs" "kraptor-bridge/server.mjs" "kraptor-bridge/pluginchild.mjs" "egress/egress.mjs" "cs-host/out.*Host" "run-host.sh"; do
  pkill -f "$pat" >/dev/null 2>&1 || true
done

for _ in 1 2 3 4 5 6; do
  still=0
  if [ -f "$PID_FILE" ]; then
    while read -r name pid; do
      if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1; then still=1; break; fi
    done < "$PID_FILE"
  fi
  if [ "$still" -eq 0 ] && command -v pgrep >/dev/null 2>&1; then
    for pat in "mega-bridge/index.js" "trhub/hub.mjs" "kraptor-bridge/server.mjs" "egress/egress.mjs" "cs-host/out.*Host"; do
      if pgrep -f "$pat" >/dev/null 2>&1; then still=1; break; fi
    done
  fi
  [ "$still" -eq 0 ] && break
  sleep 0.5
done
if [ -f "$PID_FILE" ]; then
  while read -r name pid; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1; then
      kill -9 "$pid" >/dev/null 2>&1 || true
    fi
  done < "$PID_FILE"
  rm -f "$PID_FILE"
fi
for pat in "mega-bridge/index.js" "trhub/hub.mjs" "kraptor-bridge/server.mjs" "kraptor-bridge/pluginchild.mjs" "egress/egress.mjs" "cs-host/out.*Host"; do
  pkill -9 -f "$pat" >/dev/null 2>&1 || true
done

if command -v termux-wake-unlock >/dev/null 2>&1; then
  termux-wake-unlock >/dev/null 2>&1 || true
fi

echo "[OK] Lanettirr stopped."
if command -v termux-toast >/dev/null 2>&1; then
  termux-toast "Lanettirr stopped" >/dev/null 2>&1 || true
fi

