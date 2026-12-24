#!/bin/zsh
set -eu
cd "${0:A:h}"
path=("$HOME"/.covs/node/node-v24*/bin(N) /usr/local/bin /opt/homebrew/bin $path)
export PATH
python3 scripts/local.py standalone
open "http://127.0.0.1:${STUDIO_PORT:-39850}/"
