#!/bin/sh
# Tests the Blood simulation and rebuilds game.wasm. Needs Blood 0.0.26, Clang 16+ and wasm-ld.
set -eu
cd "$(dirname "$0")/sim"
blood check
blood test
blood lint
blood build sim --target wasm32-unknown-unknown --emit cdylib -o ../game.wasm
chmod 644 ../game.wasm
