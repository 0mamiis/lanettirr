#!/usr/bin/env bash
set -euo pipefail
set +m 2>/dev/null || true

ROOT="$(cd "$(dirname "$0")" && pwd)"
RUNTIME_DIR="$ROOT/.runtime"
LOG_DIR="$RUNTIME_DIR/logs"
PID_FILE="$RUNTIME_DIR/pids.txt"
mkdir -p "$LOG_DIR"

if [ -f "$ROOT/.env" ]; then
  while IFS= read -r raw || [ -n "$raw" ]; do
    line="$(printf '%s' "$raw" | tr -d '\r' | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
    case "$line" in ''|'#'*) continue ;; esac
    case "$line" in *=*) ;; *) continue ;; esac
    key="${line%%=*}"
    val="${line#*=}"
    key="$(printf '%s' "$key" | sed 's/[[:space:]]*$//')"
    val="$(printf '%s' "$val" | sed 's/^[[:space:]]*//')"
    is_quoted=0
    if [ "${#val}" -ge 2 ]; then
      first="${val%"${val#?}"}"
      last="${val#"${val%?}"}"
      if [ "$first$last" = '""' ] || [ "$first$last" = "''" ]; then
        val="${val#?}"
        val="${val%?}"
        is_quoted=1
      fi
    fi
    if [ "$is_quoted" -eq 0 ]; then
      val="$(printf '%s' "$val" | sed 's/[[:space:]]*#.*$//; s/[[:space:]]*$//')"
    fi
    case "$key" in
      ""|[0-9]*|*[!A-Za-z0-9_]*) continue ;;
      LD_PRELOAD|LD_LIBRARY_PATH|DYLD_INSERT_LIBRARIES|DYLD_LIBRARY_PATH|BASH_ENV|ENV|IFS|PROMPT_COMMAND|SHELLOPTS|BASHOPTS|JAVA_TOOL_OPTIONS|_JAVA_OPTIONS|JDK_JAVA_OPTIONS|NODE_OPTIONS|OPENSSL_CONF|NODE_EXTRA_CA_CERTS|NODE_TLS_REJECT_UNAUTHORIZED|FFMPEG_PATH|FFPROBE_PATH|MEGA_FFPROBE|CURL_BIN|CS_HOST_TOKEN|PATH) continue ;;
      *) export "$key=$val" ;;
    esac
  done < "$ROOT/.env"
fi

export BB_PORT="${BB_PORT:-7200}"
export EGRESS_PORT="${EGRESS_PORT:-7301}"
export EGRESS_HOST="127.0.0.1"
export BRIDGE_PORT="${BRIDGE_PORT:-7000}"
export BRIDGE_HOST="127.0.0.1"
export BRIDGE_ORIGIN="http://127.0.0.1:$BRIDGE_PORT"
export BB_HOST="http://127.0.0.1:$BB_PORT"
export HUB_PORT="${HUB_PORT:-7100}"
export HUB_HOST="127.0.0.1"
export UNIFIED_PORT="$HUB_PORT"
IS_TERMUX="${IS_TERMUX:-0}"
if [ "$IS_TERMUX" != "1" ]; then
  IS_TERMUX=0
  if [ -n "${PREFIX:-}" ] && printf '%s' "$PREFIX" | grep -q "com.termux"; then IS_TERMUX=1; fi
fi
if [ "${IS_LOW_MEM:-}" = "1" ]; then
  IS_LOW_MEM=1
elif [ "${IS_LOW_MEM:-}" = "0" ]; then
  IS_LOW_MEM=0
elif [ "$IS_TERMUX" -eq 1 ]; then
  IS_LOW_MEM=1
else
  IS_LOW_MEM=0
  if [ "$(uname -s 2>/dev/null || true)" = "Linux" ]; then
    eff_mem=0
    if [ -r /proc/meminfo ]; then
      mt_kb="$(awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo 2>/dev/null || true)"
      case "$mt_kb" in
        ''|*[!0-9]*) ;;
        *) eff_mem=$((mt_kb * 1024)) ;;
      esac
    fi
    for cg_file in /sys/fs/cgroup/memory.max /sys/fs/cgroup/memory/memory.limit_in_bytes; do
      if [ -r "$cg_file" ]; then
        cg_raw="$(tr -d '[:space:]' < "$cg_file" 2>/dev/null || true)"
        case "$cg_raw" in
          ''|max|*[!0-9]*) ;;
          *)
            if [ "${#cg_raw}" -le 16 ] && [ "$cg_raw" -gt 0 ] && [ "$cg_raw" -lt 1125899906842624 ]; then
              if [ "$eff_mem" -eq 0 ] || [ "$cg_raw" -lt "$eff_mem" ]; then
                eff_mem="$cg_raw"
              fi
            fi
            ;;
        esac
      fi
    done
    if [ "$eff_mem" -gt 0 ] && [ "$eff_mem" -le 4831838208 ]; then
      IS_LOW_MEM=1
    fi
  fi
fi
export IS_TERMUX IS_LOW_MEM
if [ "$IS_TERMUX" -eq 1 ] || [ "$IS_LOW_MEM" -eq 1 ]; then
  export MALLOC_ARENA_MAX="${MALLOC_ARENA_MAX:-2}"
fi
if [ "$IS_TERMUX" -eq 1 ]; then
  export NU_CONC="${NU_CONC:-4}"
  export BB_CONC="${BB_CONC:-4}"
  export BB_THREADS="${BB_THREADS:-4}"
  export BB_HTTP_THREADS="${BB_HTTP_THREADS:-6}"
  export BB_DYN_MAX_PER_LANG="${BB_DYN_MAX_PER_LANG:-10}"
  export BB_DYN_MAX_TOTAL="${BB_DYN_MAX_TOTAL:-32}"
  export MEGA_PROV_CONC="${MEGA_PROV_CONC:-12}"
  export MEGA_HTTP_CONC="${MEGA_HTTP_CONC:-14}"
  export MEGA_FFPROBE_CONC="${MEGA_FFPROBE_CONC:-1}"
  export EGRESS_CACHE_MB="${EGRESS_CACHE_MB:-20}"
  export EGRESS_PREFETCH="${EGRESS_PREFETCH:-0}"
  export KRAPTOR_MEDIA_CACHE_MB="${KRAPTOR_MEDIA_CACHE_MB:-16}"
  export TL_LITE="${TL_LITE:-1}"
  export CS_HOST_XMX="${CS_HOST_XMX:-192m}"
elif [ "$IS_LOW_MEM" -eq 1 ]; then
  export NU_CONC="${NU_CONC:-4}"
  export BB_CONC="${BB_CONC:-5}"
  export BB_THREADS="${BB_THREADS:-5}"
  export BB_HTTP_THREADS="${BB_HTTP_THREADS:-8}"
  export BB_DYN_MAX_PER_LANG="${BB_DYN_MAX_PER_LANG:-15}"
  export BB_DYN_MAX_TOTAL="${BB_DYN_MAX_TOTAL:-48}"
  export MEGA_PROV_CONC="${MEGA_PROV_CONC:-16}"
  export MEGA_HTTP_CONC="${MEGA_HTTP_CONC:-20}"
  export MEGA_FFPROBE_CONC="${MEGA_FFPROBE_CONC:-2}"
  export EGRESS_CACHE_MB="${EGRESS_CACHE_MB:-24}"
  export EGRESS_PREFETCH="${EGRESS_PREFETCH:-0}"
  export KRAPTOR_MEDIA_CACHE_MB="${KRAPTOR_MEDIA_CACHE_MB:-16}"
  export TL_LITE="${TL_LITE:-1}"
  export CS_HOST_XMX="${CS_HOST_XMX:-224m}"
else
  export NU_CONC="${NU_CONC:-12}"
  export EGRESS_CACHE_MB="${EGRESS_CACHE_MB:-64}"
  export MEGA_FFPROBE_CONC="${MEGA_FFPROBE_CONC:-3}"
fi
export PORT="${MEGA_PORT:-${PORT:-17410}}"
export HOST="${MEGA_HOST:-${HOST:-127.0.0.1}}"
export HUB_URL="http://127.0.0.1:$HUB_PORT"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock >/dev/null 2>&1 || true
fi

port_open() {
  local p="$1"
  if command -v node >/dev/null 2>&1; then
    node -e 'const n=require("net");const s=n.connect(Number(process.argv[1]),"127.0.0.1");s.setTimeout(350);s.on("connect",()=>{s.destroy();process.exit(0)});s.on("error",()=>process.exit(1));s.on("timeout",()=>{s.destroy();process.exit(1)});' "$p" >/dev/null 2>&1
    return $?
  fi
  return 1
}

wait_http() {
  local url="$1" secs="$2" i=0
  while [ "$i" -lt "$((secs * 2))" ]; do
    if command -v curl >/dev/null 2>&1 && curl -fsS --max-time 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}

wait_port() {
  local p="$1" secs="$2" i=0
  while [ "$i" -lt "$((secs * 2))" ]; do
    if port_open "$p"; then return 0; fi
    sleep 0.5
    i=$((i + 1))
  done
  return 1
}

svc_node_options() {
  local name="$1"
  if [ -n "${NODE_OPTIONS:-}" ]; then
    printf '%s' "$NODE_OPTIONS"
    return 0
  fi
  if [ "$IS_TERMUX" -eq 1 ]; then
    case "$name" in
      egress) printf '%s' "${EGRESS_NODE_OPTIONS:---max-old-space-size=96}" ;;
      kraptor-bridge) printf '%s' "${KRAPTOR_NODE_OPTIONS:---max-old-space-size=128}" ;;
      trhub) printf '%s' "${TRHUB_NODE_OPTIONS:---max-old-space-size=192}" ;;
      mega-bridge) printf '%s' "${MEGA_NODE_OPTIONS:---max-old-space-size=320}" ;;
    esac
  elif [ "$IS_LOW_MEM" -eq 1 ]; then
    case "$name" in
      egress) printf '%s' "${EGRESS_NODE_OPTIONS:---max-old-space-size=96}" ;;
      kraptor-bridge) printf '%s' "${KRAPTOR_NODE_OPTIONS:---max-old-space-size=128}" ;;
      trhub) printf '%s' "${TRHUB_NODE_OPTIONS:---max-old-space-size=192}" ;;
      mega-bridge) printf '%s' "${MEGA_NODE_OPTIONS:---max-old-space-size=288}" ;;
    esac
  fi
}

svc_proc_pattern() {
  case "$1" in
    cs-host) printf '%s' 'cs-app\.jar.*Host|cs-host/run-host\.sh' ;;
    egress) printf '%s' 'egress/egress\.mjs' ;;
    kraptor-bridge) printf '%s' 'kraptor-bridge/server\.mjs' ;;
    trhub) printf '%s' 'trhub/hub\.mjs' ;;
    mega-bridge) printf '%s' 'mega-bridge/index\.js' ;;
    *) printf '%s' '' ;;
  esac
}

svc_owned_running() {
  local name="$1" pat="" uid="" rc=0
  pat="$(svc_proc_pattern "$name")"
  [ -n "$pat" ] || return 0
  command -v pgrep >/dev/null 2>&1 || return 0
  uid="$(id -u 2>/dev/null || true)"
  if [ -n "$uid" ]; then
    pgrep -u "$uid" -f "$pat" >/dev/null 2>&1 || rc=$?
    if [ "$rc" -eq 0 ]; then
      return 0
    elif [ "$rc" -eq 1 ]; then
      return 1
    fi
  fi
  pgrep -f "$pat" >/dev/null 2>&1
}

start_svc() {
  local name="$1" port="$2" workdir="$3"
  shift 3
  if [ "$port" -gt 0 ] && port_open "$port"; then
    if ! svc_owned_running "$name"; then
      echo "[WARN] $name port $port is occupied by an old/other-UID process (for example from a previously uninstalled Termux). Reboot the phone once and run lanettirr-start again."
    else
      echo "[SKIP] $name already listening on port $port"
    fi
    return 0
  fi
  if [ -f "$PID_FILE" ]; then
    local tmp_pid
    tmp_pid="$(mktemp "${PID_FILE}.XXXXXX")"
    grep -v "^$name " "$PID_FILE" > "$tmp_pid" 2>/dev/null || true
    mv -f "$tmp_pid" "$PID_FILE"
  fi
  local svc_nopts=""
  svc_nopts="$(svc_node_options "$name")"
  (
    cd "$workdir"
    if [ -n "$svc_nopts" ]; then
      export NODE_OPTIONS="$svc_nopts"
    fi
    trap '' HUP
    if command -v setsid >/dev/null 2>&1 && command -v nohup >/dev/null 2>&1; then
      setsid nohup "$@" >"$LOG_DIR/$name.out.log" 2>"$LOG_DIR/$name.err.log" </dev/null &
    elif command -v setsid >/dev/null 2>&1; then
      setsid "$@" >"$LOG_DIR/$name.out.log" 2>"$LOG_DIR/$name.err.log" </dev/null &
    elif command -v nohup >/dev/null 2>&1; then
      nohup "$@" >"$LOG_DIR/$name.out.log" 2>"$LOG_DIR/$name.err.log" </dev/null &
    else
      "$@" >"$LOG_DIR/$name.out.log" 2>"$LOG_DIR/$name.err.log" </dev/null &
    fi
    svc_pid=$!
    disown "$svc_pid" 2>/dev/null || true
    echo "$name $svc_pid" >> "$PID_FILE"
  )
  echo "[START] $name (port $port)"
}

if [ -f "$PID_FILE" ]; then
  PID_KEEP="$(mktemp "${PID_FILE}.keep.XXXXXX")"
  : > "$PID_KEEP"
  while read -r pname ppid; do
    if [ -n "${ppid:-}" ] && kill -0 "$ppid" >/dev/null 2>&1; then
      printf '%s %s\n' "$pname" "$ppid" >> "$PID_KEEP"
    fi
  done < "$PID_FILE"
  mv -f "$PID_KEEP" "$PID_FILE"
else
  : > "$PID_FILE"
fi
if [ -z "${CS_HOST_TOKEN:-}" ]; then
  CS_HOST_TOKEN="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))" 2>/dev/null || true)"
  if [ -n "$CS_HOST_TOKEN" ]; then export CS_HOST_TOKEN; fi
fi
echo "=== Starting Lanettirr ==="

if [ "${SKIP_CS_HOST:-0}" != "1" ] && [ -f "$ROOT/cs-host/lib/cs-app.jar" ] && [ -x "$ROOT/cs-host/run-host.sh" ] && command -v java >/dev/null 2>&1; then
  start_svc "cs-host" "$BB_PORT" "$ROOT/cs-host" bash "$ROOT/cs-host/run-host.sh"
  wait_http "http://127.0.0.1:$BB_PORT/health" 20 || true
else
  echo "[INFO] cs-host skipped (Java or cs-host-deps not installed)"
fi

start_svc "egress" "$EGRESS_PORT" "$ROOT/egress" node "$ROOT/egress/egress.mjs"
wait_port "$EGRESS_PORT" 8 || true

start_svc "kraptor-bridge" "$BRIDGE_PORT" "$ROOT/kraptor-bridge" node "$ROOT/kraptor-bridge/server.mjs"
wait_port "$BRIDGE_PORT" 12 || true

start_svc "trhub" "$HUB_PORT" "$ROOT/trhub" node "$ROOT/trhub/hub.mjs"
wait_http "http://127.0.0.1:$HUB_PORT/en-repo/manifest.json" 20 || true

start_svc "mega-bridge" "$PORT" "$ROOT/mega-bridge" node "$ROOT/mega-bridge/index.js"
if wait_http "http://127.0.0.1:$PORT/health" 20; then
  echo ""
  echo "=== Lanettirr Ready ==="
  echo "  Configure UI : http://127.0.0.1:$PORT/configure"
  echo "  Nuvio Repo   : http://127.0.0.1:$PORT/saved/nuvio-repo/manifest.json"
  echo "  CloudStream  : http://127.0.0.1:$PORT/saved/cs3/repo.json"
  echo "  Fusion Badges: http://127.0.0.1:$PORT/badges.json"
  echo "  Stremio      : http://127.0.0.1:$PORT/saved/manifest.json"
  if command -v termux-toast >/dev/null 2>&1; then
    termux-toast "Lanettirr ready on :$PORT" >/dev/null 2>&1 || true
  fi
else
  echo "[WARN] mega-bridge did not respond on :$PORT yet. Check $LOG_DIR/mega-bridge.err.log"
fi

