#!/bin/sh
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$SCRIPT_DIR"

export PATH="$HOME/.blood/bin:$PATH"

if [ "$(uname -s)" = "Darwin" ] && [ -z "${SDKROOT:-}" ]; then
  if [ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk" ]; then
    export SDKROOT="/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk"
  fi
fi

if [ ! -x "./canopy" ] || [ "${1:-}" = "--rebuild" ]; then
  if [ "${1:-}" = "--rebuild" ]; then
    shift
  fi
  echo "Building Canopy with Blood $(blood --version)..."
  blood build -o ./canopy
fi

exec ./canopy "$@"
