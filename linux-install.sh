#!/usr/bin/env bash
set -euo pipefail

# Lanettirr Linux / Raspberry Pi Installer
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/0mamiis/lanettirr/main/linux-install.sh | bash
# Options:
#   --no-cs3     Skip Java + CloudStream 3 host (auto-enabled for <= 768 MB RAM such as Pi Zero 2 W)
#   --with-cs3   Force installing Java + CloudStream 3 host even on low-RAM boards
#   --dir <path> Target install directory (default: $HOME/Lanettirr)

REPO_URL="${LANETTIRR_REPO_URL:-https://github.com/0mamiis/lanettirr.git}"
DEPS_URL="${LANETTIRR_DEPS_URL:-https://github.com/0mamiis/lanettirr/releases/latest/download/cs-host-deps.zip}"
INSTALL_DIR="${LANETTIRR_DIR:-$HOME/Lanettirr}"
CS3_MODE="auto"
AUTO_START="${AUTO_START:-1}"
DIR_EXPLICIT=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --no-cs3)   CS3_MODE="off"; shift ;;
    --with-cs3) CS3_MODE="on"; shift ;;
    --no-auto-start) AUTO_START=0; shift ;;
    --dir)      INSTALL_DIR="${2:?missing --dir value}"; DIR_EXPLICIT=1; shift 2 ;;
    --dir=*)    INSTALL_DIR="${1#--dir=}"; DIR_EXPLICIT=1; shift ;;
    *)          echo "[WARN] Unknown option: $1"; shift ;;
  esac
done

# If executed from inside an already-cloned repo, install in place
if [ "$DIR_EXPLICIT" -eq 0 ]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" 2>/dev/null && pwd || true)"
  if [ -n "$SCRIPT_DIR" ] && [ -f "$SCRIPT_DIR/mega-bridge/index.js" ] && [ -f "$SCRIPT_DIR/start.sh" ]; then
    INSTALL_DIR="$SCRIPT_DIR"
  fi
fi

ARCH="$(uname -m 2>/dev/null || echo unknown)"
MEM_MB=0
if [ -r /proc/meminfo ]; then
  MEM_KB="$(awk '/^MemTotal:/ {print $2; exit}' /proc/meminfo 2>/dev/null || echo 0)"
  case "$MEM_KB" in ''|*[!0-9]*) MEM_MB=0 ;; *) MEM_MB=$((MEM_KB / 1024)) ;; esac
fi

echo "=== Lanettirr Linux Installer ==="
echo "  Arch: $ARCH | RAM: ${MEM_MB} MB | Dir: $INSTALL_DIR"

if [ "$ARCH" = "armv6l" ]; then
  echo "[WARN] 32-bit ARMv6 (Raspberry Pi Zero 1) detected. Official Node.js 20+ does not provide ARMv6 builds."
fi

if [ "$CS3_MODE" = "auto" ]; then
  if [ "$MEM_MB" -gt 0 ] && [ "$MEM_MB" -le 768 ]; then
    CS3_MODE="off"
    echo "[INFO] Low RAM (${MEM_MB} MB) detected: skipping Java/CS3 host (Nuvio EN+TR hubs will run). Use --with-cs3 to override."
  else
    CS3_MODE="on"
  fi
fi

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

node_major() {
  if ! command -v node >/dev/null 2>&1; then echo 0; return; fi
  node -p 'parseInt(process.versions.node.split(".")[0], 10) || 0' 2>/dev/null || echo 0
}

install_packages() {
  if command -v apt-get >/dev/null 2>&1; then
    $SUDO apt-get update -qq
    $SUDO apt-get install -y -qq git curl unzip ffmpeg ca-certificates
    if [ "$(node_major)" -lt 20 ]; then
      echo "[INFO] Installing Node.js 22.x (NodeSource)..."
      curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
      $SUDO apt-get install -y -qq nodejs
    fi
    if [ "$CS3_MODE" = "on" ] && ! command -v java >/dev/null 2>&1; then
      $SUDO apt-get install -y -qq openjdk-21-jre-headless || $SUDO apt-get install -y -qq openjdk-17-jre-headless || $SUDO apt-get install -y -qq default-jre-headless
    fi
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y git curl unzip ffmpeg nodejs npm
    if [ "$CS3_MODE" = "on" ] && ! command -v java >/dev/null 2>&1; then
      $SUDO dnf install -y java-21-openjdk-headless || $SUDO dnf install -y java-17-openjdk-headless
    fi
  elif command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm --needed git curl unzip ffmpeg nodejs npm
    if [ "$CS3_MODE" = "on" ] && ! command -v java >/dev/null 2>&1; then
      $SUDO pacman -S --noconfirm --needed jre21-openjdk-headless || $SUDO pacman -S --noconfirm --needed jre17-openjdk-headless
    fi
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache bash git curl unzip ffmpeg nodejs npm
    if [ "$CS3_MODE" = "on" ] && ! command -v java >/dev/null 2>&1; then
      $SUDO apk add --no-cache openjdk21-jre-headless || $SUDO apk add --no-cache openjdk17-jre-headless
    fi
  else
    echo "[WARN] Unsupported package manager. Make sure git, curl, unzip, ffmpeg, and Node.js 20+ are installed."
  fi
}

install_packages

if [ "$(node_major)" -lt 18 ]; then
  echo "[ERROR] Node.js 18+ (20+ recommended) is required. Found: $(node -v 2>/dev/null || echo none)" >&2
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "[INFO] Updating existing repository in $INSTALL_DIR..."
  git -C "$INSTALL_DIR" pull --ff-only || true
elif [ ! -f "$INSTALL_DIR/mega-bridge/index.js" ]; then
  echo "[INFO] Cloning Lanettirr into $INSTALL_DIR..."
  git clone --depth 1 "$REPO_URL" "$INSTALL_DIR"
fi

chmod +x "$INSTALL_DIR/start.sh" "$INSTALL_DIR/stop.sh" "$INSTALL_DIR/update.sh" "$INSTALL_DIR/linux-install.sh" "$INSTALL_DIR/cs-host/run-host.sh" 2>/dev/null || true

echo "[INFO] Installing mega-bridge dependencies..."
(cd "$INSTALL_DIR/mega-bridge" && (npm ci --omit=dev --no-audit --no-fund || npm install --omit=dev --no-audit --no-fund))

sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print tolower($1)}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print tolower($1)}'
  else
    return 1
  fi
}

if [ "$CS3_MODE" = "on" ]; then
  if [ -f "$INSTALL_DIR/.env" ] && grep -q '^SKIP_CS_HOST=1' "$INSTALL_DIR/.env" 2>/dev/null; then
    sed -i 's/^SKIP_CS_HOST=1/SKIP_CS_HOST=0/' "$INSTALL_DIR/.env" 2>/dev/null || true
  fi
  if [ ! -f "$INSTALL_DIR/cs-host/lib/cs-app.jar" ] || [ ! -f "$INSTALL_DIR/cs-host/lib/android.jar" ]; then
    echo "[INFO] Downloading CloudStream 3 runtime bundle (cs-host-deps.zip)..."
    TMP_ZIP="$(mktemp /tmp/cs-host-deps.XXXXXX.zip)"
    TMP_SHA="$(mktemp /tmp/cs-host-deps.XXXXXX.sha256)"
    SHA_URL="${DEPS_URL%.zip}.sha256"
    if curl -fsSL "$DEPS_URL" -o "$TMP_ZIP" && curl -fsSL "$SHA_URL" -o "$TMP_SHA"; then
      EXPECTED_SHA="$(awk '{print tolower($1); exit}' "$TMP_SHA" | tr -d '\r\n')"
      ACTUAL_SHA="$(sha256_file "$TMP_ZIP" || true)"
      if printf '%s' "$EXPECTED_SHA" | grep -Eq '^[a-f0-9]{64}$' && [ "$ACTUAL_SHA" = "$EXPECTED_SHA" ]; then
        if unzip -Z1 "$TMP_ZIP" 2>/dev/null | grep -Eq '(^/|^\.\./|/\.\./|/\.\.$)'; then
          echo "[WARN] Unsafe zip entry detected in cs-host-deps.zip (Zip-Slip blocked); continuing without CS3 host." >&2
        else
          unzip -qo "$TMP_ZIP" -d "$INSTALL_DIR"
        fi
      else
        echo "[WARN] cs-host-deps.zip SHA-256 verification failed; continuing without CS3 host." >&2
      fi
    else
      echo "[WARN] Could not download cs-host-deps.zip; continuing without CS3 host."
    fi
    rm -f "$TMP_ZIP" "$TMP_SHA"
  fi
  for f in "$INSTALL_DIR/cs-host/tools/dex-tools-v2.4/"*.sh; do
    if [ -f "$f" ]; then chmod +x "$f" 2>/dev/null || true; fi
  done
else
  touch "$INSTALL_DIR/.env"
  if ! grep -q '^SKIP_CS_HOST=' "$INSTALL_DIR/.env" 2>/dev/null; then
    printf '\nSKIP_CS_HOST=1\n' >> "$INSTALL_DIR/.env"
  fi
fi

mkdir -p "$HOME/.local/bin"
write_wrapper() {
  local bin_path="$1" target="$2"
  rm -f "$bin_path"
  {
    echo '#!/usr/bin/env bash'
    printf 'exec %q "$@"\n' "$target"
  } > "$bin_path"
  chmod +x "$bin_path"
}
write_wrapper "$HOME/.local/bin/lanettirr-start"  "$INSTALL_DIR/start.sh"
write_wrapper "$HOME/.local/bin/lanettirr-stop"   "$INSTALL_DIR/stop.sh"
write_wrapper "$HOME/.local/bin/lanettirr-update" "$INSTALL_DIR/update.sh"
rm -f "$HOME/.local/bin/lanettirr-config"
cat > "$HOME/.local/bin/lanettirr-config" <<'EOF'
#!/usr/bin/env bash
URL="http://127.0.0.1:${MEGA_PORT:-17410}/configure"
if command -v xdg-open >/dev/null 2>&1; then xdg-open "$URL" >/dev/null 2>&1 & fi
echo "Configure UI: $URL"
EOF
chmod +x "$HOME/.local/bin/lanettirr-config"

if [ "${AUTO_START:-1}" != "0" ]; then
  AUTOSTART_DONE=0
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    if mkdir -p "$HOME/.config/systemd/user" 2>/dev/null; then
      cat > "$HOME/.config/systemd/user/lanettirr.service" <<EOF
[Unit]
Description=Lanettirr Nuvio Hub
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
KillMode=process
WorkingDirectory="$INSTALL_DIR"
ExecStart=/bin/bash "$INSTALL_DIR/start.sh"
ExecStop=/bin/bash "$INSTALL_DIR/stop.sh"

[Install]
WantedBy=default.target
EOF
      if systemctl --user daemon-reload >/dev/null 2>&1 && systemctl --user enable lanettirr.service >/dev/null 2>&1; then
        rm -f "$HOME/.config/autostart/lanettirr.desktop" 2>/dev/null || true
        echo "[OK] Auto-start enabled via systemd user service (lanettirr.service)."
        AUTOSTART_DONE=1
      else
        rm -f "$HOME/.config/systemd/user/lanettirr.service" 2>/dev/null || true
        systemctl --user daemon-reload >/dev/null 2>&1 || true
      fi
    fi
  fi
  if [ "$AUTOSTART_DONE" -eq 0 ]; then
    if mkdir -p "$HOME/.config/autostart" 2>/dev/null; then
      cat > "$HOME/.config/autostart/lanettirr.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Lanettirr
Comment=Lanettirr Nuvio Hub
Exec=/bin/bash "$INSTALL_DIR/start.sh"
Terminal=false
X-GNOME-Autostart-enabled=true
EOF
      echo "[OK] Auto-start configured via ~/.config/autostart/lanettirr.desktop."
    else
      echo "[WARN] Could not configure auto-start (systemd user and ~/.config/autostart unavailable)."
    fi
  fi
else
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    systemctl --user disable lanettirr.service >/dev/null 2>&1 || true
  fi
  rm -f "$HOME/.config/systemd/user/lanettirr.service" "$HOME/.config/autostart/lanettirr.desktop" 2>/dev/null || true
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
  if command -v node >/dev/null 2>&1; then
    CFG_PATH="$INSTALL_DIR/mega-bridge/saved-config.json" node -e '
      const fs = require("fs"), path = require("path");
      const p = process.env.CFG_PATH;
      fs.mkdirSync(path.dirname(p), { recursive: true });
      let cfg = {};
      try { const raw = fs.readFileSync(p, "utf8").trim(); if (raw) cfg = JSON.parse(raw); } catch {}
      if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) cfg = {};
      cfg.autoStart = false;
      cfg.autoStartUpdatedAt = Date.now();
      fs.writeFileSync(p, JSON.stringify(cfg, null, 2) + "\n", "utf8");
    ' 2>/dev/null || true
  fi
  echo "[INFO] Auto-start disabled (saved in mega-bridge/saved-config.json)."
fi

echo ""
echo "[OK] Lanettirr installed in $INSTALL_DIR"
case ":${PATH:-}:" in
  *":$HOME/.local/bin:"*) ;;
  *) echo "     Add ~/.local/bin to PATH (or run ./start.sh / ./stop.sh directly)." ;;
esac
echo "     Starting services..."
bash "$INSTALL_DIR/start.sh"

