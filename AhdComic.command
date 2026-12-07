#!/bin/bash
# AhdComic launcher: double-click it. Starts the server if it is not running, then opens it in the browser.
# Before opening the browser with the session token in the URL fragment, verifies via HMAC challenge that
# the server listening on PORT is actually this AhdComic instance (protecting against port hijacking).
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
PORT="${PORT:-4747}"
TOKEN_FILE="${AHD_DATA:-$(pwd)}/.session-token"

open_app() {
  if [ ! -f "$TOKEN_FILE" ] || [ -L "$TOKEN_FILE" ]; then
    echo "Session token file is missing or invalid: $TOKEN_FILE"
    return 1
  fi
  local tok
  tok="$(tr -d '\r\n' < "$TOKEN_FILE")"
  if [ -z "$tok" ]; then
    echo "Session token is empty."
    return 1
  fi
  open "http://localhost:$PORT/#token=$tok"
}

if ! command -v node >/dev/null; then
  echo "Node.js not found (https://nodejs.org)."
  read -r -p "Press Enter to close."
  exit 1
fi

PORT="$PORT" AHD_TOKEN_FILE="$TOKEN_FILE" node tools/verify-instance.mjs
rc=$?
if [ "$rc" -eq 0 ]; then
  echo "AhdComic is already running."
  open_app
  exit $?
elif [ "$rc" -ne 2 ]; then
  echo "Port $PORT is already in use by another application (or another AhdComic data folder)."
  echo "Stop that program or start with a different port: PORT=4748 ./AhdComic.command"
  exit 1
fi

echo "Starting AhdComic… (to stop it, close this window or press Ctrl+C)"
PORT="$PORT" node server.js &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' INT TERM EXIT

opened=0
for _ in $(seq 1 40); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "AhdComic exited unexpectedly during startup."
    wait "$SERVER_PID" 2>/dev/null || true
    exit 1
  fi
  if PORT="$PORT" AHD_TOKEN_FILE="$TOKEN_FILE" node tools/verify-instance.mjs; then
    if kill -0 "$SERVER_PID" 2>/dev/null; then
      open_app
      opened=1
      break
    fi
  fi
  sleep 0.25
done

if [ "$opened" -eq 0 ]; then
  echo "Timed out waiting for AhdComic to verify on port $PORT."
  exit 1
fi

wait "$SERVER_PID"
