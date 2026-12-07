#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="$ROOT/.runtime/pids.txt"
UID_VAL="$(id -u 2>/dev/null || true)"

escape_ere() {
  printf '%s' "$1" | sed 's/[][.^$*+?(){}|\/]/\\&/g'
}
ROOT_RE="$(escape_ere "$ROOT")"

pid_belongs_to_root() {
  local pid="$1" cmdline=""
  case "$pid" in ''|*[!0-9]*) return 1 ;; esac
  if [ -r "/proc/$pid/cmdline" ]; then
    cmdline="$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null || true)"
  elif command -v ps >/dev/null 2>&1; then
    cmdline="$(ps -p "$pid" -o args= 2>/dev/null || true)"
  fi
  [ -n "$cmdline" ] || return 1
  case "$cmdline" in
    *"$ROOT"*) return 0 ;;
    *) return 1 ;;
  esac
}

pkill_scoped() {
  local sig="$1" pat="$2"
  if ! command -v pkill >/dev/null 2>&1; then return 0; fi
  if [ -n "$UID_VAL" ]; then
    pkill "$sig" -u "$UID_VAL" -f "$pat" >/dev/null 2>&1 || true
  else
    pkill "$sig" -f "$pat" >/dev/null 2>&1 || true
  fi
}

pgrep_scoped() {
  local pat="$1"
  if ! command -v pgrep >/dev/null 2>&1; then return 1; fi
  if [ -n "$UID_VAL" ]; then
    pgrep -u "$UID_VAL" -f "$pat" >/dev/null 2>&1
  else
    pgrep -f "$pat" >/dev/null 2>&1
  fi
}

if [ -f "$PID_FILE" ]; then
  while read -r name pid; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1 && pid_belongs_to_root "$pid"; then
      kill "$pid" >/dev/null 2>&1 || true
    fi
  done < "$PID_FILE"
fi

PATS=(
  "${ROOT_RE}/mega-bridge/index\.js"
  "${ROOT_RE}/index\.js"
  "${ROOT_RE}/trhub/hub\.mjs"
  "${ROOT_RE}/kraptor-bridge/server\.mjs"
  "${ROOT_RE}/kraptor-bridge/pluginchild\.mjs"
  "${ROOT_RE}/egress/egress\.mjs"
  "${ROOT_RE}/cs-host/out.*Host"
  "${ROOT_RE}/cs-host/run-host\.sh"
)

for pat in "${PATS[@]}"; do
  pkill_scoped -TERM "$pat"
done

for _ in 1 2 3 4 5 6; do
  still=0
  if [ -f "$PID_FILE" ]; then
    while read -r name pid; do
      if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1 && pid_belongs_to_root "$pid"; then still=1; break; fi
    done < "$PID_FILE"
  fi
  if [ "$still" -eq 0 ] && command -v pgrep >/dev/null 2>&1; then
    for pat in "${PATS[@]}"; do
      if pgrep_scoped "$pat"; then still=1; break; fi
    done
  fi
  [ "$still" -eq 0 ] && break
  sleep 0.5
done
if [ -f "$PID_FILE" ]; then
  while read -r name pid; do
    if [ -n "${pid:-}" ] && kill -0 "$pid" >/dev/null 2>&1 && pid_belongs_to_root "$pid"; then
      kill -9 "$pid" >/dev/null 2>&1 || true
    fi
  done < "$PID_FILE"
  rm -f "$PID_FILE"
fi
for pat in "${PATS[@]}"; do
  pkill_scoped -KILL "$pat"
done

if command -v termux-wake-unlock >/dev/null 2>&1; then
  termux-wake-unlock >/dev/null 2>&1 || true
fi

echo "[OK] Lanettirr stopped."
if command -v termux-toast >/dev/null 2>&1; then
  termux-toast "Lanettirr stopped" >/dev/null 2>&1 || true
fi

