#!/usr/bin/env bash
set -euo pipefail
unset ELECTRON_RUN_AS_NODE
cd "$(dirname "$0")"
exec electron43 . --cli "$@"
