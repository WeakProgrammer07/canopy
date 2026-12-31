#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR"

# Support both default Blood installer (~/.blood/bin) and manual archive (~/.local/blood)
if [ -d "$HOME/.blood/bin" ]; then
  export PATH="$HOME/.blood/bin:$PATH"
elif [ -d "$HOME/.local/blood" ]; then
  export PATH="$HOME/.local/blood:$PATH"
fi

# On macOS hosts where CommandLineTools defaults to MacOSX27.0.sdk (whose TBD
# contains arm64e.x1-macos rejected by older /usr/bin/ld), fall back to MacOSX.sdk.
if [ "$(uname -s)" = "Darwin" ] && [ -z "${SDKROOT:-}" ]; then
  if [ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk" ]; then
    export SDKROOT="/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk"
  fi
fi

# On Linux arm64 hosts without dotprod, drop dotprod safely if needed
if [ "$(uname -sm)" = "Linux aarch64" ] && [ -z "${BLOOD_CPU:-}" ]; then
  export BLOOD_CPU=generic
fi

if [ ! -x "./canopy" ] || [ "${1:-}" = "--rebuild" ]; then
  if [ "${1:-}" = "--rebuild" ]; then
    shift
  fi
  echo "Building Canopy with $(blood --version)..."
  blood build -o ./canopy
fi

exec ./canopy "$@"
