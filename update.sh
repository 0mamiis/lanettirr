#!/usr/bin/env bash
set -euo pipefail

run_update() {
DEFAULT_REPO="0mamiis/lanettirr"
REPO="${LANETTIRR_UPDATE_REPO:-$DEFAULT_REPO}"
BRANCH="${LANETTIRR_UPDATE_BRANCH:-main}"
EXPECTED_SHA256="${LANETTIRR_UPDATE_SHA256:-}"
FROM_UI=0
NO_RESTART=0
SKIP_NPM=0
STATUS_FILE=""
TARGET_VER=""
ROOT_OVERRIDE=""
CLEANUP_SELF=0
SELF_PATH="$0"

while [ $# -gt 0 ]; do
  case "$1" in
    --from-ui) FROM_UI=1; shift ;;
    --no-restart) NO_RESTART=1; shift ;;
    --skip-npm) SKIP_NPM=1; shift ;;
    --cleanup-self) CLEANUP_SELF=1; shift ;;
    --root)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --root" >&2; return 2; fi
      ROOT_OVERRIDE="$2"; shift 2 ;;
    --status-file)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --status-file" >&2; return 2; fi
      STATUS_FILE="$2"; shift 2 ;;
    --repo)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --repo" >&2; return 2; fi
      REPO="$2"; shift 2 ;;
    --branch)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --branch" >&2; return 2; fi
      BRANCH="$2"; shift 2 ;;
    --target-version)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --target-version" >&2; return 2; fi
      TARGET_VER="$2"; shift 2 ;;
    --sha256)
      if [ $# -lt 2 ]; then echo "[ERROR] Missing value for --sha256" >&2; return 2; fi
      EXPECTED_SHA256="$2"; shift 2 ;;
    *) shift ;;
  esac
done

if ! printf '%s' "$REPO" | grep -Eq '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$'; then
  echo "[ERROR] Invalid --repo format: $REPO" >&2
  return 2
fi
if [ "$FROM_UI" -eq 1 ] && [ "$REPO" != "$DEFAULT_REPO" ]; then
  echo "[ERROR] Non-default --repo is not allowed with --from-ui: $REPO" >&2
  return 2
fi
if ! printf '%s' "$BRANCH" | grep -Eq '^[A-Za-z0-9._/-]+$' || [ "${BRANCH#-}" != "$BRANCH" ] || printf '%s' "$BRANCH" | grep -Fq '..'; then
  echo "[ERROR] Invalid --branch format: $BRANCH" >&2
  return 2
fi
if [ -n "$EXPECTED_SHA256" ]; then
  EXPECTED_SHA256="$(printf '%s' "$EXPECTED_SHA256" | tr 'A-F' 'a-f' | tr -d ' \t\r\n')"
  if ! printf '%s' "$EXPECTED_SHA256" | grep -Eq '^[0-9a-f]{64}$'; then
    echo "[ERROR] Invalid --sha256 format (expected 64 hex chars)" >&2
    return 2
  fi
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
if [ -n "$ROOT_OVERRIDE" ] && [ -d "$ROOT_OVERRIDE" ]; then
  ROOT="$(cd "$ROOT_OVERRIDE" && pwd)"
else
  ROOT="$SCRIPT_DIR"
fi
RUNTIME_DIR="$ROOT/.runtime"
mkdir -p "$RUNTIME_DIR"
if [ -z "$STATUS_FILE" ]; then
  STATUS_FILE="$RUNTIME_DIR/update-status.json"
else
  mkdir -p "$(dirname "$STATUS_FILE")"
fi

read_local_ver() {
  for f in "$ROOT/VERSION" "$ROOT/mega-bridge/VERSION"; do
    if [ -f "$f" ]; then
      tr -d '\r\n ' < "$f" | sed 's/^v//'
      return 0
    fi
  done
  echo "0.0.0"
}

CUR_VER="$(read_local_ver)"
if [ -z "$TARGET_VER" ]; then TARGET_VER="$CUR_VER"; fi
STARTED_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date)"
LAST_PCT=5
COMPLETED=0
ERR_WRITTEN=0

write_status() {
  local running="$1" stage="$2" pct="$3" msg="$4" done="$5" err="$6"
  LAST_PCT="$pct"
  local now
  now="$(date -u +"%Y-%m-%dT%H:%M:%SZ" 2>/dev/null || date)"
  local tmp="${STATUS_FILE}.tmp.$$"
  if command -v node >/dev/null 2>&1; then
    node -e 'const fs=require("fs");const [r,st,pc,m,dn,er,cv,tv,sa,ua,pid,out]=process.argv.slice(1);fs.writeFileSync(out,JSON.stringify({running:r==="true",stage:st,percent:Number(pc)||0,message:m,done:dn==="true",error:er||null,currentVersion:cv,targetVersion:tv,startedAt:sa,updatedAt:ua,pid:Number(pid)||null},null,2));' "$running" "$stage" "$pct" "$msg" "$done" "$err" "$CUR_VER" "$TARGET_VER" "$STARTED_AT" "$now" "$$" "$tmp"
  else
    esc_json() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\r\n' '  '; }
    printf '{"running":%s,"stage":"%s","percent":%s,"message":"%s","done":%s,"error":%s,"currentVersion":"%s","targetVersion":"%s","startedAt":"%s","updatedAt":"%s","pid":%s}\n' "$running" "$(esc_json "$stage")" "$pct" "$(esc_json "$msg")" "$done" "$([ -n "$err" ] && printf '"%s"' "$(esc_json "$err")" || printf 'null')" "$(esc_json "$CUR_VER")" "$(esc_json "$TARGET_VER")" "$(esc_json "$STARTED_AT")" "$(esc_json "$now")" "$$" > "$tmp"
  fi
  mv -f "$tmp" "$STATUS_FILE"
}

say() {
  if [ "$FROM_UI" -eq 0 ]; then printf '%s\n' "$1"; fi
}

TMP_WORK="$(mktemp -d 2>/dev/null || mktemp -d -t lanettirr-upd)"
cleanup() {
  if [ "${COMPLETED:-0}" -eq 0 ] && [ "${ERR_WRITTEN:-0}" -eq 0 ]; then
    write_status false "error" "$LAST_PCT" "Update interrupted" false "Updater exited unexpectedly" || true
  fi
  rm -rf "$TMP_WORK" 2>/dev/null || true
  if [ "${CLEANUP_SELF:-0}" -eq 1 ] && [ -f "$SELF_PATH" ]; then
    local self_dir self_real tmp_root
    self_dir="$(cd "$(dirname "$SELF_PATH")" 2>/dev/null && pwd || true)"
    self_real="${self_dir}/$(basename "$SELF_PATH")"
    tmp_root="${TMPDIR:-/tmp}"
    tmp_root="${tmp_root%/}"
    case "$self_real" in
      /tmp/*|"${tmp_root}"/*)
        rm -f "$self_real" 2>/dev/null || true
        ;;
    esac
  fi
}
on_err() {
  local code=$?
  ERR_WRITTEN=1
  write_status false "error" "$LAST_PCT" "Update failed" false "Update exited with code $code" || true
  say "[HATA] Guncelleme basarisiz (kod: $code)"
  cleanup
  exit "$code"
}
trap on_err ERR
trap cleanup EXIT

say "=== Lanettirr Guncelleyici ==="
write_status true "starting" 5 "Starting update..." false ""

if command -v curl >/dev/null 2>&1; then
  VER_URL="https://raw.githubusercontent.com/${REPO}/${BRANCH}/VERSION?t=$(date +%s 2>/dev/null || echo 1)"
  case "$VER_URL" in
    https://*) ;;
    *) echo "[ERROR] Non-HTTPS update URL rejected: $VER_URL" >&2; return 2 ;;
  esac
  RV="$(curl --proto '=https' --tlsv1.2 -fsSL --max-time 10 "$VER_URL" 2>/dev/null | tr -d '\r\n ' | sed 's/^v//' || true)"
  if [ -n "$RV" ]; then TARGET_VER="$RV"; fi
fi

say "[1/5] Ayarlar yedekleniyor..."
write_status true "backup" 15 "Backing up user settings..." false ""
BAK_DIR="$TMP_WORK/backup"
mkdir -p "$BAK_DIR"
for rel in .env mega-bridge/saved-config.json mega-bridge/blacklist.json mega-bridge/custom-repos.json mega-bridge/custom-m3u.json mega-bridge/custom-mdblist.json mega-bridge/.proxy-hmac-key mega-bridge/.admin-csrf-token cs-host/unrestricted-repos.txt saved-config.json blacklist.json .proxy-hmac-key .admin-csrf-token; do
  if [ -f "$ROOT/$rel" ]; then
    mkdir -p "$BAK_DIR/$(dirname "$rel")"
    cp -f "$ROOT/$rel" "$BAK_DIR/$rel"
  fi
done

hash_file() {
  if [ ! -f "$1" ]; then echo ""; return 0; fi
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; return 0; fi
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}'; return 0; fi
  wc -c < "$1"
}
sha256_file() {
  if [ ! -f "$1" ]; then return 1; fi
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}' | tr 'A-F' 'a-f'; return 0; fi
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | awk '{print $1}' | tr 'A-F' 'a-f'; return 0; fi
  return 1
}

TR_PKG_B="$(hash_file "$ROOT/trhub/package.json")"
TR_LCK_B="$(hash_file "$ROOT/trhub/package-lock.json")"
MB_DIR="$ROOT/mega-bridge"
if [ ! -d "$MB_DIR" ] && [ -f "$ROOT/index.js" ]; then MB_DIR="$ROOT"; fi
MB_PKG_B="$(hash_file "$MB_DIR/package.json")"
MB_LCK_B="$(hash_file "$MB_DIR/package-lock.json")"

if [ -z "$EXPECTED_SHA256" ] && [ -d "$ROOT/.git" ] && command -v git >/dev/null 2>&1; then
  say "[2/5] Git uzerinden son surum cekiliyor..."
  write_status true "download" 35 "Fetching latest version via Git..." false ""
  git -C "$ROOT" fetch --depth 1 origin -- "$BRANCH"
  write_status true "extract" 55 "Applying updated files..." false ""
  git -C "$ROOT" reset --hard "origin/$BRANCH" --
else
  say "[2/5] Son surum indiriliyor..."
  write_status true "download" 35 "Downloading latest package..." false ""
  if [ -n "${LANETTIRR_RELEASE_TAG:-}" ]; then
    if ! printf '%s' "$LANETTIRR_RELEASE_TAG" | grep -Eq '^[A-Za-z0-9._-]+$' || [ "${LANETTIRR_RELEASE_TAG#-}" != "$LANETTIRR_RELEASE_TAG" ] || printf '%s' "$LANETTIRR_RELEASE_TAG" | grep -Fq '..'; then
      echo "[ERROR] Invalid LANETTIRR_RELEASE_TAG format: $LANETTIRR_RELEASE_TAG" >&2
      exit 2
    fi
    TAR_URL="https://github.com/${REPO}/archive/refs/tags/${LANETTIRR_RELEASE_TAG}.tar.gz"
  else
    TAR_URL="https://github.com/${REPO}/archive/refs/heads/${BRANCH}.tar.gz"
  fi
  case "$TAR_URL" in
    https://*) ;;
    *)
      echo "[ERROR] Non-HTTPS download URL rejected: $TAR_URL" >&2
      exit 2
      ;;
  esac
  TAR_PATH="$TMP_WORK/repo.tar.gz"
  EXT_DIR="$TMP_WORK/extract"
  mkdir -p "$EXT_DIR"
  curl --proto '=https' --tlsv1.2 -fsSL --retry 3 --retry-delay 2 -o "$TAR_PATH" "$TAR_URL"
  if [ -z "$EXPECTED_SHA256" ]; then
    SHA_URL="${TAR_URL}.sha256"
    case "$SHA_URL" in
      https://*)
        COMP_SHA="$(curl --proto '=https' --tlsv1.2 -fsSL --max-time 5 "$SHA_URL" 2>/dev/null | awk 'NR==1 {print $1}' | tr 'A-F' 'a-f' | tr -d '\r\n ' || true)"
        if printf '%s' "$COMP_SHA" | grep -Eq '^[0-9a-f]{64}$'; then
          EXPECTED_SHA256="$COMP_SHA"
        fi
        ;;
    esac
  fi
  if [ -n "$EXPECTED_SHA256" ]; then
    ACTUAL_SHA256="$(sha256_file "$TAR_PATH" || true)"
    if ! printf '%s' "$ACTUAL_SHA256" | grep -Eq '^[0-9a-f]{64}$'; then
      ERR_WRITTEN=1
      write_status false "error" "$LAST_PCT" "SHA-256 verification unavailable" true "Neither sha256sum nor shasum is available to verify download checksum"
      echo "[HATA] SHA-256 dogrulamasi icin sha256sum veya shasum bulunamadi" >&2
      exit 1
    fi
    if [ "$ACTUAL_SHA256" != "$EXPECTED_SHA256" ]; then
      ERR_WRITTEN=1
      write_status false "error" "$LAST_PCT" "SHA-256 checksum mismatch" true "Downloaded archive SHA-256 mismatch (expected ${EXPECTED_SHA256}, got ${ACTUAL_SHA256})"
      echo "[HATA] Indirilen arsiv SHA-256 dogrulamasi basarisiz (beklenen: ${EXPECTED_SHA256}, bulunan: ${ACTUAL_SHA256})" >&2
      exit 1
    fi
  fi
  say "[3/5] Dosyalar cikariliyor ve uygulaniyor..."
  write_status true "extract" 55 "Extracting and applying files..." false ""
  if tar -tzf "$TAR_PATH" | grep -Eq '(^/|^\.\./|/\.\./|/\.\.$)'; then
    echo "[HATA] Guvensiz tar girisi engellendi (Tar-Slip)" >&2
    exit 1
  fi
  tar -xzf "$TAR_PATH" -C "$EXT_DIR"
  SRC_ROOT="$(find "$EXT_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  if [ -z "$SRC_ROOT" ]; then exit 1; fi
  copy_atomic() {
    local src="$1" dst="$2"
    mkdir -p "$(dirname "$dst")"
    cp -f "$src" "${dst}.upd.$$"
    mv -f "${dst}.upd.$$" "$dst"
  }
  if [ "$MB_DIR" = "$ROOT" ] && [ -d "$SRC_ROOT/mega-bridge" ]; then
    (cd "$SRC_ROOT/mega-bridge" && find . -type f) | while IFS= read -r rel; do
      clean="${rel#./}"
      case "$clean" in
        node_modules/*|.env|saved-config.json|saved-prefs.json|blacklist.json|custom-repos.json|custom-m3u.json|custom-mdblist.json|telemetry-state.json|telemetry-meta.json|.proxy-hmac-key|.admin-csrf-token) continue ;;
      esac
      copy_atomic "$SRC_ROOT/mega-bridge/$clean" "$ROOT/$clean"
    done
    if [ -f "$SRC_ROOT/update.sh" ]; then copy_atomic "$SRC_ROOT/update.sh" "$ROOT/update.sh" && chmod +x "$ROOT/update.sh"; fi
  else
    (cd "$SRC_ROOT" && find . -type f) | while IFS= read -r rel; do
      clean="${rel#./}"
      case "$clean" in
        .git/*|.runtime/*|node_modules/*|*/node_modules/*|.env|cloudflared.exe|mega-bridge/saved-config.json|mega-bridge/blacklist.json|mega-bridge/custom-repos.json|mega-bridge/custom-m3u.json|mega-bridge/custom-mdblist.json|mega-bridge/.proxy-hmac-key|mega-bridge/.admin-csrf-token|cs-host/unrestricted-repos.txt|saved-config.json|blacklist.json|.proxy-hmac-key|.admin-csrf-token|trhub/speed.json|trhub/provstat.json|trhub/tl/*|kraptor-bridge/cache/*|kraptor-bridge/tx/*|cs-host/cache/*|cs-host/lib/*|cs-host/tools/*) continue ;;
      esac
      mkdir -p "$ROOT/$(dirname "$clean")"
      copy_atomic "$SRC_ROOT/$clean" "$ROOT/$clean"
    done
    for sf in update.sh start.sh stop.sh termux-install.sh linux-install.sh cs-host/run-host.sh; do
      if [ -f "$ROOT/$sf" ]; then chmod +x "$ROOT/$sf"; fi
    done
  fi
fi

for rel in .env mega-bridge/saved-config.json mega-bridge/blacklist.json mega-bridge/custom-repos.json mega-bridge/custom-m3u.json mega-bridge/custom-mdblist.json mega-bridge/.proxy-hmac-key mega-bridge/.admin-csrf-token cs-host/unrestricted-repos.txt saved-config.json blacklist.json .proxy-hmac-key .admin-csrf-token; do
  if [ -f "$BAK_DIR/$rel" ] && [ ! -f "$ROOT/$rel" ]; then
    mkdir -p "$ROOT/$(dirname "$rel")"
    cp -f "$BAK_DIR/$rel" "$ROOT/$rel"
  fi
done

for sf in update.sh start.sh stop.sh termux-install.sh linux-install.sh cs-host/run-host.sh; do
  if [ -f "$ROOT/$sf" ]; then
    sed -i 's/\r$//' "$ROOT/$sf" 2>/dev/null || true
    chmod +x "$ROOT/$sf"
    if command -v termux-fix-shebang >/dev/null 2>&1; then termux-fix-shebang "$ROOT/$sf" >/dev/null 2>&1 || true; fi
  fi
done
for sf in "$ROOT/cs-host/tools/dex-tools-v2.4/"*.sh; do
  if [ -f "$sf" ]; then
    sed -i 's/\r$//' "$sf" 2>/dev/null || true
    chmod +x "$sf"
    if command -v termux-fix-shebang >/dev/null 2>&1; then termux-fix-shebang "$sf" >/dev/null 2>&1 || true; fi
  fi
done
if [ -n "${PREFIX:-}" ] && printf '%s' "$PREFIX" | grep -q "com.termux" && [ -d "$HOME/.shortcuts" ]; then
  if [ -f "$HOME/.shortcuts/Lanettirr-Config" ] || [ -f "$HOME/.shortcuts/Lanettirr-Start" ]; then
    {
      printf '#!/usr/bin/env bash\n'
      printf 'INSTALL_DIR=%q\n' "$ROOT"
      cat <<'EOF'
PORT_VAL=""
if [ -f "$INSTALL_DIR/.env" ]; then
  PORT_VAL="$(grep -E '^[[:space:]]*MEGA_PORT[[:space:]]*=' "$INSTALL_DIR/.env" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed 's/#.*//' | tr -d "\"'\r\t " || true)"
  if [ -z "$PORT_VAL" ]; then
    PORT_VAL="$(grep -E '^[[:space:]]*PORT[[:space:]]*=' "$INSTALL_DIR/.env" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed 's/#.*//' | tr -d "\"'\r\t " || true)"
  fi
fi
case "$PORT_VAL" in ''|*[!0-9]*) PORT_VAL="" ;; esac
URL="http://127.0.0.1:${PORT_VAL:-${MEGA_PORT:-${PORT:-17410}}}/configure"
if command -v termux-open-url >/dev/null 2>&1; then
  termux-open-url "$URL"
elif command -v am >/dev/null 2>&1; then
  am start -a android.intent.action.VIEW -d "$URL" >/dev/null 2>&1 || true
else
  echo "Open in browser: $URL"
fi
EOF
    } > "$HOME/.shortcuts/Lanettirr-Config"
    chmod +x "$HOME/.shortcuts/Lanettirr-"* 2>/dev/null || true
    if command -v termux-fix-shebang >/dev/null 2>&1; then termux-fix-shebang "$HOME/.shortcuts/Lanettirr-"* >/dev/null 2>&1 || true; fi
  fi
  if [ -f "$HOME/.shortcuts/Lanettirr-Update" ] && [ -f "$ROOT/update.sh" ]; then
    {
      printf '#!/usr/bin/env bash\n'
      printf 'INSTALL_DIR=%q\n' "$ROOT"
      cat <<'EOF'
exec "$INSTALL_DIR/update.sh" "$@"
EOF
    } > "$HOME/.shortcuts/Lanettirr-Update"
    chmod +x "$HOME/.shortcuts/Lanettirr-Update" 2>/dev/null || true
    if command -v termux-fix-shebang >/dev/null 2>&1; then termux-fix-shebang "$HOME/.shortcuts/Lanettirr-Update" >/dev/null 2>&1 || true; fi
  fi
fi

write_status true "install" 75 "Checking dependencies..." false ""
if [ "$SKIP_NPM" -eq 0 ] && command -v npm >/dev/null 2>&1; then
  if [ -f "$ROOT/trhub/package.json" ]; then
    if [ ! -d "$ROOT/trhub/node_modules" ] || [ "$TR_PKG_B" != "$(hash_file "$ROOT/trhub/package.json")" ] || [ "$TR_LCK_B" != "$(hash_file "$ROOT/trhub/package-lock.json")" ]; then
      say "[4/5] trhub paketleri guncelleniyor..."
      if [ -f "$ROOT/trhub/package-lock.json" ]; then
        (cd "$ROOT/trhub" && npm ci --no-audit --no-fund >/dev/null 2>&1)
      else
        (cd "$ROOT/trhub" && npm install --no-audit --no-fund >/dev/null 2>&1)
      fi
    fi
  fi
  if [ -f "$MB_DIR/package.json" ]; then
    if [ ! -d "$MB_DIR/node_modules" ] || [ "$MB_PKG_B" != "$(hash_file "$MB_DIR/package.json")" ] || [ "$MB_LCK_B" != "$(hash_file "$MB_DIR/package-lock.json")" ]; then
      say "[4/5] mega-bridge paketleri guncelleniyor..."
      if [ -f "$MB_DIR/package-lock.json" ]; then
        (cd "$MB_DIR" && npm ci --no-audit --no-fund >/dev/null 2>&1)
      else
        (cd "$MB_DIR" && npm install --no-audit --no-fund >/dev/null 2>&1)
      fi
    fi
  fi
fi

CUR_VER="$(read_local_ver)"
if [ "$CUR_VER" != "0.0.0" ]; then TARGET_VER="$CUR_VER"; fi

if [ "$NO_RESTART" -eq 0 ]; then
  say "[5/5] Servisler yeniden baslatiliyor..."
  write_status true "restart" 90 "Restarting services..." false ""
  if [ "$FROM_UI" -eq 1 ]; then
    sleep 0.5
    unset PORT MEGA_PORT NODE_OPTIONS
  fi
  if [ -x "$ROOT/stop.sh" ] && [ -x "$ROOT/start.sh" ]; then
    "$ROOT/stop.sh" >/dev/null 2>&1 || true
    sleep 1
    if ! "$ROOT/start.sh" >/dev/null 2>&1; then
      ERR_WRITTEN=1
      write_status false "error" 95 "Service restart failed" true "start.sh exited with non-zero status"
      say "[HATA] Servisler yeniden baslatilamadi (start.sh basarisiz)."
      return 1
    fi
  elif [ -x "$HOME/.shortcuts/lanettirr-stop" ] && [ -x "$HOME/.shortcuts/lanettirr-start" ]; then
    "$HOME/.shortcuts/lanettirr-stop" >/dev/null 2>&1 || true
    sleep 1
    if ! "$HOME/.shortcuts/lanettirr-start" >/dev/null 2>&1; then
      ERR_WRITTEN=1
      write_status false "error" 95 "Service restart failed" true "lanettirr-start exited with non-zero status"
      say "[HATA] Servisler yeniden baslatilamadi (lanettirr-start basarisiz)."
      return 1
    fi
  elif [ -x "$HOME/.shortcuts/Lanettirr-Stop" ] && [ -x "$HOME/.shortcuts/Lanettirr-Start" ]; then
    "$HOME/.shortcuts/Lanettirr-Stop" >/dev/null 2>&1 || true
    sleep 1
    if ! "$HOME/.shortcuts/Lanettirr-Start" >/dev/null 2>&1; then
      ERR_WRITTEN=1
      write_status false "error" 95 "Service restart failed" true "Lanettirr-Start exited with non-zero status"
      say "[HATA] Servisler yeniden baslatilamadi (Lanettirr-Start basarisiz)."
      return 1
    fi
  else
    pkill -f "$MB_DIR/index.js" >/dev/null 2>&1 || true
    sleep 1
    if command -v setsid >/dev/null 2>&1; then
      setsid nohup node "$MB_DIR/index.js" >"$RUNTIME_DIR/mega-bridge.out.log" 2>"$RUNTIME_DIR/mega-bridge.err.log" </dev/null &
    else
      nohup node "$MB_DIR/index.js" >"$RUNTIME_DIR/mega-bridge.out.log" 2>"$RUNTIME_DIR/mega-bridge.err.log" </dev/null &
    fi
  fi
  ENV_PORT=""
  if [ -f "$ROOT/.env" ]; then
    ENV_PORT="$(grep -E '^[[:space:]]*MEGA_PORT[[:space:]]*=' "$ROOT/.env" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed 's/#.*//' | tr -d "\"'\r\t " || true)"
    if [ -z "$ENV_PORT" ]; then
      ENV_PORT="$(grep -E '^[[:space:]]*PORT[[:space:]]*=' "$ROOT/.env" 2>/dev/null | tail -n 1 | cut -d= -f2- | sed 's/#.*//' | tr -d "\"'\r\t " || true)"
    fi
    case "$ENV_PORT" in ''|*[!0-9]*) ENV_PORT="" ;; esac
  fi
  MEGA_PORT="${ENV_PORT:-${MEGA_PORT:-${PORT:-17410}}}"
  HEALTHY=0
  for _ in $(seq 1 25); do
    if command -v curl >/dev/null 2>&1 && curl -fsS --max-time 2 "http://127.0.0.1:${MEGA_PORT}/health" >/dev/null 2>&1; then
      HEALTHY=1
      break
    fi
    sleep 0.5
  done
  if [ "$HEALTHY" -ne 1 ]; then
    ERR_WRITTEN=1
    write_status false "error" 95 "Health check timed out after restart" true "mega-bridge did not become healthy on port ${MEGA_PORT}"
    say "[HATA] Guncelleme sonrasi saglik kontrolu basarisiz (port ${MEGA_PORT})."
    return 1
  fi
fi

COMPLETED=1
write_status false "done" 100 "Updated to v${CUR_VER}" true ""
say "[OK] Guncelleme tamamlandi! Aktif surum: v${CUR_VER}"
}

run_update "$@"
exit $?
