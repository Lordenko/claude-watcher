#!/bin/sh
# Claude Watcher hook client (Linux, macOS): forwards the JSON that Claude Code gives a hook
# or the status line to the local server, and prints what the server answers.
# Usage: hook.sh [hook|hook/ask|statusline]
# It never fails a session: if the server is down or anything goes wrong, it prints nothing and exits 0.
dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 0
url=${CLAUDE_WATCHER_URL:-$(cat "$dir/url" 2>/dev/null)}
url=${url:-http://127.0.0.1:4317}
token=$(cat "$dir/token" 2>/dev/null) || exit 0
[ -n "$token" ] || exit 0
command -v curl >/dev/null 2>&1 || exit 0
curl -sS --fail --connect-timeout 1 --max-time 700 \
  -H "Content-Type: application/json" -H "X-Monitor-Token: $token" \
  --data-binary @- "$url/${1:-hook}" 2>/dev/null
exit 0
