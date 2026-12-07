#!/bin/bash
# Double-click to start the mock interview and open it in your browser.
cd "$(dirname "$0")"
export PATH="$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
URL="http://localhost:4317"
if curl -s -o /dev/null "$URL"; then
  open "$URL"; exit 0          # already running
fi
if ! command -v claude >/dev/null; then echo "Claude Code (the 'claude' command) isn't installed."; read -n 1; exit 1; fi
if ! command -v node >/dev/null; then echo "Node.js isn't installed (https://nodejs.org)."; read -n 1; exit 1; fi
(sleep 1; open "$URL") &
echo "Mock interview running at $URL. Close this window to stop it."
exec node server.js
