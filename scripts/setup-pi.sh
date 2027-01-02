#!/usr/bin/env bash
set -euo pipefail

# Canopy — Turnkey Raspberry Pi 5 (8 GB) Setup Script
# Sets up: dependencies, Blood toolchain, Canopy build, git vault sync,
#          handwriting OCR (llama.cpp by default, or Ollama / none),
#          24/7 systemd user services (with linger), and Tailscale HTTPS.

CANOPY_REPO_URL="https://github.com/WeakProgrammer07/canopy.git"
CANOPY_DIR=""
VAULT_REPO_URL=""
OBSIDIAN_REPO_URL=""
PORT="8080"
OCR_BACKEND="llamacpp" # llamacpp | ollama | none
OCR_PORT="8081"
SKIP_WHISPER="false"
SKIP_TAILSCALE="false"
SKIP_BUILD="false"

HF_BASE="https://huggingface.co/ggml-org/Qwen2.5-VL-3B-Instruct-GGUF/resolve/main"
MODEL_NAME="Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf"
MODEL_SHA256="d02fe9b69ad8cadbbd228e387667af66612c44bed29ffc8eb1e7caf9ac486c12"
MMPROJ_NAME="mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf"
MMPROJ_SHA256="980c9b2f78c04e6cff93d277ada09e768394f112d75db3b4e9dea8a69f9fb904"

WHISPER_MODEL_URL="https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en.bin"
WHISPER_MODEL_NAME="ggml-base.en.bin"
WHISPER_MODEL_SHA256="a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002"

usage() {
  cat <<'EOF'
Usage: ./scripts/setup-pi.sh [options]

Options:
  --canopy-dir <path>      Directory for Canopy source (default: repo root or ~/canopy)
  --vault-repo <url>       Git URL to clone into <canopy-dir>/vault
  --obsidian-repo <url>    Git URL to clone into ~/Obsidian-Git (optional Daily Notes)
  --port <N>               Canopy HTTP port (default: 8080)
  --ocr <mode>             Handwriting OCR backend: llamacpp | ollama | none (default: llamacpp)
  --ocr-port <N>           llama-server port (default: 8081)
  --skip-whisper           Skip whisper.cpp dictation setup (whisper-cli + base.en)
  --skip-tailscale         Skip Tailscale install and `tailscale serve`
  --skip-build             Skip rebuilding ./canopy if it already exists
  --yes                    Non-interactive defaults (accepted for compatibility)
  -h, --help               Show this help
EOF
}

log()  { printf "\n==> %s\n" "$*"; }
warn() { printf "WARN: %s\n" "$*" >&2; }

while [ $# -gt 0 ]; do
  case "$1" in
    --canopy-dir)    CANOPY_DIR="$2"; shift 2 ;;
    --vault-repo)    VAULT_REPO_URL="$2"; shift 2 ;;
    --obsidian-repo) OBSIDIAN_REPO_URL="$2"; shift 2 ;;
    --port)          PORT="$2"; shift 2 ;;
    --ocr)           OCR_BACKEND="$2"; shift 2 ;;
    --ocr-port)      OCR_PORT="$2"; shift 2 ;;
    --skip-whisper)   SKIP_WHISPER="true"; shift ;;
    --skip-tailscale) SKIP_TAILSCALE="true"; shift ;;
    --skip-build)    SKIP_BUILD="true"; shift ;;
    --yes)           shift ;;
    -h|--help)       usage; exit 0 ;;
    *) warn "Unknown option: $1"; usage; exit 1 ;;
  esac
done

case "$OCR_BACKEND" in
  llamacpp|ollama|none) ;;
  *) warn "Invalid --ocr mode '$OCR_BACKEND' (expected llamacpp, ollama, or none)"; exit 1 ;;
esac

if [ "$(id -u)" -eq 0 ]; then
  warn "Run this script as your normal Pi user (not root). It will use sudo only where needed."
  exit 1
fi

# Determine Canopy directory
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -z "$CANOPY_DIR" ]; then
  if [ -f "$SCRIPT_DIR/../package.blood" ]; then
    CANOPY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
  else
    CANOPY_DIR="$HOME/canopy"
  fi
fi

# ---------------------------------------------------------------------------
# 1. System packages
# ---------------------------------------------------------------------------
log "Installing system dependencies"
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y \
    git curl ca-certificates jq pkg-config ffmpeg \
    build-essential cmake clang lld
else
  warn "apt-get not found; ensure git, curl, jq, ffmpeg, cmake, clang, and lld are installed."
fi

# ---------------------------------------------------------------------------
# 2. Blood toolchain
# ---------------------------------------------------------------------------
export PATH="$HOME/.local/bin:$HOME/.blood/bin:$PATH"
if [ -d "$HOME/.local/blood" ]; then
  export PATH="$HOME/.local/blood:$PATH"
fi

if ! command -v blood >/dev/null 2>&1; then
  log "Installing Blood toolchain"
  curl -fsSL https://blood-lang.org/install.sh | sh
  export PATH="$HOME/.blood/bin:$PATH"
fi
log "Using $(blood --version)"

# Safe default for Linux ARM64 hosts (matches run.sh)
if [ "$(uname -sm)" = "Linux aarch64" ] && [ -z "${BLOOD_CPU:-}" ]; then
  export BLOOD_CPU=generic
fi

# ---------------------------------------------------------------------------
# 3. Canopy source & build
# ---------------------------------------------------------------------------
if [ ! -f "$CANOPY_DIR/package.blood" ]; then
  log "Cloning Canopy into $CANOPY_DIR"
  git clone "$CANOPY_REPO_URL" "$CANOPY_DIR"
fi

cd "$CANOPY_DIR"
if [ "$SKIP_BUILD" != "true" ] || [ ! -x "$CANOPY_DIR/canopy" ]; then
  log "Building Canopy"
  blood build -o "$CANOPY_DIR/canopy"
fi

# ---------------------------------------------------------------------------
# 4. Vault & Git sync setup
# ---------------------------------------------------------------------------
mkdir -p "$HOME/.config/canopy"

check_ssh_github() {
  local url="$1"
  case "$url" in
    git@github.com:*|ssh://git@github.com/*)
      local out
      out="$(ssh -o BatchMode=yes -o ConnectTimeout=5 -T git@github.com 2>&1 || true)"
      if ! printf '%s' "$out" | grep -qi "successfully authenticated"; then
        warn "GitHub SSH authentication is not configured yet for: $url"
        warn "Create/add an SSH key on the Pi first:"
        warn "  ssh-keygen -t ed25519 && cat ~/.ssh/id_ed25519.pub"
        warn "Then add it at https://github.com/settings/keys and re-run this script."
        exit 1
      fi
      ;;
  esac
}

if [ ! -d "$CANOPY_DIR/vault" ]; then
  if [ -n "$VAULT_REPO_URL" ]; then
    check_ssh_github "$VAULT_REPO_URL"
    log "Cloning vault repository into $CANOPY_DIR/vault"
    git clone "$VAULT_REPO_URL" "$CANOPY_DIR/vault"
  else
    log "Creating local vault directory at $CANOPY_DIR/vault"
    mkdir -p "$CANOPY_DIR/vault"
    git -C "$CANOPY_DIR/vault" init -b main >/dev/null 2>&1 || git -C "$CANOPY_DIR/vault" init >/dev/null 2>&1
    warn "No --vault-repo provided. Set your GitHub remote in Canopy Settings (or re-run with --vault-repo <url>)."
  fi
fi

OBSIDIAN_DIR="$HOME/Obsidian-Git"
if [ -n "$OBSIDIAN_REPO_URL" ] && [ ! -d "$OBSIDIAN_DIR" ]; then
  check_ssh_github "$OBSIDIAN_REPO_URL"
  log "Cloning Obsidian-Git repository into $OBSIDIAN_DIR"
  git clone "$OBSIDIAN_REPO_URL" "$OBSIDIAN_DIR"
fi

if ! git config --global user.name >/dev/null 2>&1; then
  warn "git user.name is not set. Run: git config --global user.name \"Your Name\""
fi
if ! git config --global user.email >/dev/null 2>&1; then
  warn "git user.email is not set. Run: git config --global user.email \"you@example.com\""
fi

# Update .canopy-config.json safely without clobbering existing values (e.g. Google Calendar)
CFG_FILE="$CANOPY_DIR/.canopy-config.json"
if [ ! -f "$CFG_FILE" ]; then
  cat >"$CFG_FILE" <<EOF
{
  "repo_path": "$CANOPY_DIR/vault",
  "subfolder": "",
  "auto_sync_minutes": 5,
  "commit_message_prefix": "vault backup",
  "pull_before_push": true,
  "daily_notes_folder": "Daily"
}
EOF
  chmod 600 "$CFG_FILE"
fi

if [ -d "$OBSIDIAN_DIR" ]; then
  tmp="$(mktemp)"
  jq --arg obs "$OBSIDIAN_DIR" '.obsidian_repo_path //= $obs' "$CFG_FILE" >"$tmp" && mv "$tmp" "$CFG_FILE"
fi

# ---------------------------------------------------------------------------
# 5. Handwriting OCR backend
# ---------------------------------------------------------------------------
verify_sha256() {
  local file="$1" expected="$2"
  local actual
  actual="$(sha256sum "$file" | awk '{print $1}')"
  if [ "$actual" != "$expected" ]; then
    warn "SHA-256 mismatch for $file (expected $expected, got $actual)"
    return 1
  fi
}

download_resumable() {
  local url="$1" dest="$2" expected="$3"
  if [ -f "$dest" ] && verify_sha256 "$dest" "$expected" 2>/dev/null; then
    log "$(basename "$dest") already downloaded and verified"
    return 0
  fi
  log "Downloading $(basename "$dest")"
  curl --http1.1 -fL -C - --retry 5 --retry-delay 2 -o "$dest" "$url"
  verify_sha256 "$dest" "$expected"
}

UNIT_DIR="$HOME/.config/systemd/user"
mkdir -p "$UNIT_DIR"

if [ "$OCR_BACKEND" = "llamacpp" ]; then
  LLAMA_BIN="$(command -v llama-server || true)"
  if [ -z "$LLAMA_BIN" ]; then
    log "Building llama-server (CPU/NEON) from ggml-org/llama.cpp"
    LLAMA_SRC="$HOME/.local/src/llama.cpp"
    mkdir -p "$HOME/.local/src" "$HOME/.local/bin"
    if [ ! -d "$LLAMA_SRC/.git" ]; then
      git clone --depth 1 https://github.com/ggml-org/llama.cpp.git "$LLAMA_SRC"
    else
      git -C "$LLAMA_SRC" pull --ff-only || true
    fi
    cmake -S "$LLAMA_SRC" -B "$LLAMA_SRC/build" \
      -DCMAKE_BUILD_TYPE=Release \
      -DLLAMA_CURL=OFF \
      -DLLAMA_BUILD_TESTS=OFF \
      -DLLAMA_BUILD_EXAMPLES=OFF \
      -DLLAMA_BUILD_SERVER=ON
    cmake --build "$LLAMA_SRC/build" --target llama-server -j "$(nproc)"
    cp "$LLAMA_SRC/build/bin/llama-server" "$HOME/.local/bin/llama-server"
    LLAMA_BIN="$HOME/.local/bin/llama-server"
  fi

  MODEL_DIR="$HOME/.config/canopy/models"
  mkdir -p "$MODEL_DIR"
  download_resumable "$HF_BASE/$MODEL_NAME" "$MODEL_DIR/$MODEL_NAME" "$MODEL_SHA256"
  download_resumable "$HF_BASE/$MMPROJ_NAME" "$MODEL_DIR/$MMPROJ_NAME" "$MMPROJ_SHA256"

  THREADS="$(nproc)"
  if [ "$THREADS" -gt 4 ]; then THREADS=4; fi

  log "Writing $UNIT_DIR/canopy-llamacpp.service"
  cat >"$UNIT_DIR/canopy-llamacpp.service" <<EOF
[Unit]
Description=Canopy llama.cpp Vision OCR Server (Qwen2.5-VL-3B)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
Environment="TMPDIR=/dev/shm"
ExecStart=$LLAMA_BIN -m $MODEL_DIR/$MODEL_NAME --mmproj $MODEL_DIR/$MMPROJ_NAME --host 127.0.0.1 --port $OCR_PORT -c 4096 -np 1 -fa on -t $THREADS --temp 0.0
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF

  tmp="$(mktemp)"
  jq --arg ep "http://127.0.0.1:$OCR_PORT" \
    '.ocr_provider = "openai" | .ocr_endpoint = $ep | .ocr_model = "Qwen2.5-VL-3B-Instruct-Q4_K_M"' \
    "$CFG_FILE" >"$tmp" && mv "$tmp" "$CFG_FILE"

elif [ "$OCR_BACKEND" = "ollama" ]; then
  if ! command -v ollama >/dev/null 2>&1; then
    log "Installing Ollama"
    curl -fsSL https://ollama.com/install.sh | sh
  fi
  log "Pulling qwen2.5vl:3b in Ollama"
  ollama pull qwen2.5vl:3b

  tmp="$(mktemp)"
  jq '.ocr_provider = "ollama" | .ocr_endpoint = "http://127.0.0.1:11434" | .ocr_model = "qwen2.5vl:3b"' \
    "$CFG_FILE" >"$tmp" && mv "$tmp" "$CFG_FILE"
else
  log "Skipping local OCR install (--ocr none)"
fi

# ---------------------------------------------------------------------------
# 5b. Local Whisper dictation (whisper.cpp + ggml-base.en.bin)
# ---------------------------------------------------------------------------
MODEL_DIR="$HOME/.config/canopy/models"
mkdir -p "$MODEL_DIR"
if [ "$SKIP_WHISPER" != "true" ]; then
  WHISPER_BIN="$(command -v whisper-cli || true)"
  if [ -z "$WHISPER_BIN" ] || ! command -v whisper-server >/dev/null 2>&1; then
    log "Building whisper-cli and whisper-server (CPU/NEON) from ggml-org/whisper.cpp"
    WHISPER_SRC="$HOME/.local/src/whisper.cpp"
    mkdir -p "$HOME/.local/src" "$HOME/.local/bin"
    if [ ! -d "$WHISPER_SRC/.git" ]; then
      git clone --depth 1 https://github.com/ggml-org/whisper.cpp.git "$WHISPER_SRC"
    else
      git -C "$WHISPER_SRC" pull --ff-only || true
    fi
    cmake -S "$WHISPER_SRC" -B "$WHISPER_SRC/build" \
      -DCMAKE_BUILD_TYPE=Release \
      -DBUILD_SHARED_LIBS=OFF \
      -DWHISPER_BUILD_TESTS=OFF \
      -DWHISPER_BUILD_EXAMPLES=ON
    cmake --build "$WHISPER_SRC/build" --target whisper-cli whisper-server -j "$(nproc)"
    cp "$WHISPER_SRC/build/bin/whisper-cli" "$HOME/.local/bin/whisper-cli"
    cp "$WHISPER_SRC/build/bin/whisper-server" "$HOME/.local/bin/whisper-server"
    WHISPER_BIN="$HOME/.local/bin/whisper-cli"
  fi
  download_resumable "$WHISPER_MODEL_URL" "$MODEL_DIR/$WHISPER_MODEL_NAME" "$WHISPER_MODEL_SHA256"

  WHISPER_SRV_BIN="$(command -v whisper-server || echo "$HOME/.local/bin/whisper-server")"
  WHISPER_THREADS="$(nproc)"
  if [ "$WHISPER_THREADS" -gt 4 ]; then WHISPER_THREADS=4; fi
  log "Writing $UNIT_DIR/canopy-whisper.service"
  cat >"$UNIT_DIR/canopy-whisper.service" <<EOF
[Unit]
Description=Canopy whisper.cpp Dictation Server (base.en)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
Environment="TMPDIR=/dev/shm"
ExecStart=$WHISPER_SRV_BIN -m $MODEL_DIR/$WHISPER_MODEL_NAME --host 127.0.0.1 --port 8082 -l en -nt -t $WHISPER_THREADS
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF
else
  log "Skipping Whisper dictation setup (--skip-whisper)"
fi

# ---------------------------------------------------------------------------
# 6. Canopy systemd --user service + lingering (24/7 after reboot)
# ---------------------------------------------------------------------------
log "Writing $UNIT_DIR/canopy.service"
cat >"$UNIT_DIR/canopy.service" <<EOF
[Unit]
Description=Canopy Task & Calendar Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$CANOPY_DIR
Environment="HOME=$HOME"
Environment="TMPDIR=/dev/shm"
Environment="PATH=$HOME/.local/bin:$HOME/.blood/bin:/usr/local/bin:/usr/bin:/bin"
ExecStart=$CANOPY_DIR/canopy --port $PORT
Restart=on-failure
RestartSec=5

[Install]
WantedBy=default.target
EOF

if command -v loginctl >/dev/null 2>&1; then
  log "Enabling systemd user linger for $USER (keeps services alive 24/7)"
  sudo loginctl enable-linger "$USER" || warn "Could not enable linger automatically."
fi

log "Enabling and starting systemd services"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
systemctl --user daemon-reload
if [ "$OCR_BACKEND" = "llamacpp" ]; then
  systemctl --user enable --now canopy-llamacpp.service
fi
if [ "$SKIP_WHISPER" != "true" ] && [ -f "$UNIT_DIR/canopy-whisper.service" ]; then
  systemctl --user enable --now canopy-whisper.service
fi
systemctl --user enable --now canopy.service

# ---------------------------------------------------------------------------
# 7. Tailscale HTTPS Serve
# ---------------------------------------------------------------------------
TAILSCALE_URL=""
if [ "$SKIP_TAILSCALE" != "true" ]; then
  if ! command -v tailscale >/dev/null 2>&1; then
    log "Installing Tailscale"
    curl -fsSL https://tailscale.com/install.sh | sh
  fi

  if tailscale status >/dev/null 2>&1; then
    log "Configuring Tailscale Serve -> http://127.0.0.1:$PORT"
    if sudo tailscale serve --bg "http://127.0.0.1:$PORT"; then
      TAILSCALE_URL="$(tailscale status --json 2>/dev/null | jq -r '.Self.DNSName // empty' | sed 's/\.$//')"
    else
      warn "tailscale serve failed. Make sure MagicDNS and HTTPS Certificates are enabled in your Tailscale admin console, then run:"
      warn "  sudo tailscale serve --bg http://127.0.0.1:$PORT"
    fi
  else
    warn "Tailscale is installed but not signed in."
    warn "Run: sudo tailscale up && sudo tailscale serve --bg http://127.0.0.1:$PORT"
  fi
fi

# ---------------------------------------------------------------------------
# 8. Health checks & summary
# ---------------------------------------------------------------------------
sleep 2
log "Verifying services"
if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
  echo "  Canopy:    OK (http://127.0.0.1:$PORT/api/health)"
else
  warn "Canopy not responding yet — check: journalctl --user -u canopy -n 40"
fi

if [ "$OCR_BACKEND" = "llamacpp" ]; then
  if curl -fsS "http://127.0.0.1:$OCR_PORT/health" >/dev/null 2>&1; then
    echo "  OCR:       OK (llama-server at http://127.0.0.1:$OCR_PORT)"
  else
    warn "llama-server still loading or failed — check: journalctl --user -u canopy-llamacpp -n 40"
  fi
elif [ "$OCR_BACKEND" = "ollama" ]; then
  echo "  OCR:       Ollama (qwen2.5vl:3b)"
else
  echo "  OCR:       Skipped"
fi

if [ "$SKIP_WHISPER" != "true" ]; then
  if curl -fsS "http://127.0.0.1:8082/" >/dev/null 2>&1; then
    echo "  Whisper:   OK (whisper-server at http://127.0.0.1:8082 + $WHISPER_MODEL_NAME)"
  elif command -v whisper-cli >/dev/null 2>&1 && [ -f "$MODEL_DIR/$WHISPER_MODEL_NAME" ]; then
    echo "  Whisper:   OK (whisper-cli fallback ready + $WHISPER_MODEL_NAME)"
  else
    warn "Whisper binary or model missing — check ~/.local/bin/whisper-server and $MODEL_DIR/$WHISPER_MODEL_NAME"
  fi
else
  echo "  Whisper:   Skipped"
fi

if [ -n "$TAILSCALE_URL" ]; then
  echo "  Tailscale: https://$TAILSCALE_URL/"
fi

cat <<EOF

Next steps (optional):
  - If migrating Google Calendar sync from your Mac, copy the key, ledger,
    and gcal_* settings so events are not duplicated:
      scp ~/.config/canopy/gcal-service-account.json <pi>:~/.config/canopy/
      scp <mac-canopy>/.canopy-gcal-ledger.json <pi>:"$CANOPY_DIR/"
      ssh <pi> 'chmod 600 ~/.config/canopy/gcal-service-account.json "$CANOPY_DIR/.canopy-gcal-ledger.json"'
    (Then copy your gcal_* fields into "$CFG_FILE" and run: systemctl --user restart canopy)
  - When moving off your Mac for 24/7 hosting, stop the Mac services so both
    machines don't sync the same vault or Google Calendar at once:
      launchctl bootout "gui/\$(id -u)/com.canopy.server"
      launchctl bootout "gui/\$(id -u)/com.canopy.llamacpp"
  - Copy/create an SSH key on the Pi for passwordless GitHub vault pushes:
      ssh-keygen -t ed25519 && cat ~/.ssh/id_ed25519.pub
  - View logs anytime:
      journalctl --user -u canopy -f
      journalctl --user -u canopy-llamacpp -f
  - Update Canopy later:
      cd "$CANOPY_DIR" && git pull && BLOOD_CPU=generic blood build -o canopy && systemctl --user restart canopy
EOF
