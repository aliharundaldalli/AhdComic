#!/bin/bash
# AhdComic launcher: double-click it. Starts the server if it is not running, then opens it in the browser.
# The address it opens carries the session token (kept in a file only you can read) after the # sign.
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
PORT="${PORT:-4747}"
TOKEN_FILE="${AHD_DATA:-$(pwd)}/.session-token"
open_app() { open "http://localhost:$PORT/#token=$(tr -d '\n' < "$TOKEN_FILE")"; }
if ! command -v node >/dev/null; then echo "Node.js not found (https://nodejs.org)."; read -r -p "Press Enter to close."; exit 1; fi
if curl -s -o /dev/null "http://localhost:$PORT/"; then
  echo "AhdComic is already running."
  open_app
  exit 0
fi
echo "Starting AhdComic… (to stop it, close this window or press Ctrl+C)"
( for i in $(seq 1 40); do curl -s -o /dev/null "http://localhost:$PORT/" && { open_app; break; }; sleep 0.25; done ) &
PORT="$PORT" exec node server.js
