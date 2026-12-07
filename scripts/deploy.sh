#!/usr/bin/env bash
# Deploys EVMception and two demo Solidity contracts under your own address.
#   scripts/deploy.sh <key-name>
# Defaults to the Onyx testnet. Override with REMOTE, CHAIN_ID, GNOKEY, GNOKEY_HOME.
# Set PASSWORD_FILE to read the key password from a file instead of prompting.
set -euo pipefail
KEY="${1:?usage: scripts/deploy.sh <key-name>}"
REMOTE="${REMOTE:-https://rpc.onyx.testnets.gno.land:443}"
CHAIN_ID="${CHAIN_ID:-onyx-1}"
GNOKEY="${GNOKEY:-gnokey}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
HOME_ARGS=()
[ -n "${GNOKEY_HOME:-}" ] && HOME_ARGS=(-home "$GNOKEY_HOME")

ADDR="$("$GNOKEY" list ${HOME_ARGS[@]+"${HOME_ARGS[@]}"} | grep -F " $KEY (" | grep -oE 'g1[a-z0-9]{38}' | head -1)"
[ -n "$ADDR" ] || { echo "key $KEY not found" >&2; exit 1; }
LIB="gno.land/p/$ADDR/evm"
REALM="gno.land/r/$ADDR/evmception"

tx() { # tx <kind> <gas-wanted> <max-deposit> <args...>
  local kind="$1" gas="$2" deposit="$3"; shift 3
  local cmd=("$GNOKEY" maketx "$kind" ${HOME_ARGS[@]+"${HOME_ARGS[@]}"} "$@" -gas-wanted "$gas" -gas-fee "${GAS_FEE:-$((gas / 1000 + 1))ugnot}"
    -max-deposit "$deposit" -broadcast -chainid "$CHAIN_ID" -remote "$REMOTE")
  local try ok
  for try in 1 2 3; do
    ok=0
    if [ -n "${PASSWORD_FILE:-}" ]; then
      "${cmd[@]}" -insecure-password-stdin -quiet "$KEY" < "$PASSWORD_FILE" 2>&1 | tee "$TMP/log" || ok=1
    else
      "${cmd[@]}" "$KEY" 2>&1 | tee "$TMP/log" || ok=1
    fi
    sleep "${TX_DELAY:-3}" # let the node catch up with our account sequence
    [ "$ok" = 0 ] && return 0
    # A stale sequence is rejected before execution, so sending again is safe.
    grep -q "signature verification failed" "$TMP/log" || return 1
    echo "stale account sequence, retrying"
  done
  return 1
}
exists() { "$GNOKEY" query vm/qfile -data "$1" -remote "$REMOTE" 2>/dev/null | grep -q gnomod.toml; }

# Copy the sources without tests, and move them to this address's namespace.
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
for dir in p/evm r/evmception; do
  mkdir -p "$TMP/$dir"
  for f in "$ROOT/gno/$dir"/*; do
    case "$f" in *_test.gno) continue ;; esac
    sed -e "s#gno.land/p/evmception/evm#$LIB#g" -e "s#gno.land/r/evmception/evmception#$REALM#g" "$f" > "$TMP/$dir/$(basename "$f")"
  done
done

publish() { # publish <pkgpath> <dir>
  if exists "$1"; then echo "== $1 already active"; return; fi
  echo "== $1"
  if "$GNOKEY" query vm/qinertpaths -data "$1" -remote "$REMOTE" 2>/dev/null | grep -qF "$1"; then
    echo "already submitted"
  else
    tx addpkg 100000000 20000000ugnot -pkgpath "$1" -pkgdir "$2"
  fi
  # Onyx stores new packages inactive until an approver enables them.
  for _ in $(seq 1 "${APPROVAL_TRIES:-60}"); do
    if exists "$1"; then echo "active"; return; fi
    echo "waiting for approval..."; sleep 10
  done
  echo "Not approved yet. Run this script again later; it continues from here." >&2
  exit 1
}
demo() { # demo <name> <ctor types> <ctor args>
  if "$GNOKEY" query vm/qrender -data "$REALM:" -remote "$REMOTE" 2>/dev/null | grep -qF "| [$1]("; then echo "== $1.sol already deployed"; return; fi
  echo "== $1.sol"
  tx call 200000000 10000000ugnot -pkgpath "$REALM" -func Deploy -args "$1" -args "$(cat "$ROOT/contracts/$1.hex")" -args "$2" -args "$3"
}

echo "Deploying as $ADDR to $CHAIN_ID"
publish "$LIB" "$TMP/p/evm"
publish "$REALM" "$TMP/r/evmception"
demo Counter "" ""
demo Token uint256 1000000
echo "Realm: $REALM"
