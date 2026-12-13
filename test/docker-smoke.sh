#!/usr/bin/env bash
# End-to-end check of the Docker setup on a Linux host, with a throwaway ~/.claude.
# It builds the image, starts it with compose, installs the hooks from the container,
# then plays Claude Code: hook events from the host through hook.sh, a permission decided via the API,
# and a running "session" process that must show as live (pid: host).
# Usage: test/docker-smoke.sh            (needs docker with compose, curl)
set -euo pipefail
cd "$(dirname "$0")/.."

PORT=${SMOKE_PORT:-4399}
FAKE_HOME=$(mktemp -d)
CLAUDE="$FAKE_HOME/.claude"
mkdir -p "$CLAUDE/projects/-smoke" "$CLAUDE/sessions"
ENV_FILE=$(mktemp)
cleanup() {
  HOME="$FAKE_HOME" docker compose --env-file "$ENV_FILE" -p cwsmoke down -t 1 >/dev/null 2>&1 || true
  kill "${SLEEPER:-0}" 2>/dev/null || true
  rm -rf "$FAKE_HOME" "$ENV_FILE"
}
trap cleanup EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
ok() { echo "ok: $*"; }

# a running process that stands in for a Claude Code session
sleep 600 & SLEEPER=$!
SID=11111111-2222-3333-4444-555555555555
printf '{"pid":%s,"sessionId":"%s","cwd":"/tmp/smoke","name":"Smoke session","status":"busy","kind":"interactive","entrypoint":"cli"}\n' "$SLEEPER" "$SID" > "$CLAUDE/sessions/$SLEEPER.json"
printf '{"type":"assistant","timestamp":"%s","cwd":"/tmp/smoke","message":{"id":"m1","model":"claude-opus-5-5","usage":{"output_tokens":5},"content":[{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test"}}]}}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$CLAUDE/projects/-smoke/$SID.jsonl"

printf 'ENABLE=web\nPORT=%s\nUID=%s\nGID=%s\n' "$PORT" "$(id -u)" "$(id -g)" > "$ENV_FILE"
cp "$ENV_FILE" .env.smoke
export HOME="$FAKE_HOME"
# the real compose.yaml, with the smoke settings instead of .env
sed 's#env_file: .env#env_file: .env.smoke#' compose.yaml > compose.smoke.yaml
dc() { docker compose -f compose.smoke.yaml --env-file "$ENV_FILE" -p cwsmoke "$@"; }
trap 'cleanup; rm -f compose.smoke.yaml .env.smoke' EXIT

dc up -d --build >/dev/null 2>&1 || { dc logs; fail "compose up"; }
for i in $(seq 1 40); do curl -sf -H "Host: 127.0.0.1:$PORT" "http://127.0.0.1:$PORT/healthz" >/dev/null && break; sleep 0.5; done
curl -sf -H "Host: 127.0.0.1:$PORT" "http://127.0.0.1:$PORT/healthz" >/dev/null || { dc logs; fail "server did not start"; }
ok "container is up on the host network"

dc run --rm watcher node dist/src/cli/setup.js install --runtime sh >/dev/null
grep -qF "$CLAUDE/monitor/hook.sh\\\" hook" "$CLAUDE/settings.json" || fail "settings.json does not point at the host path of hook.sh"
[ "$(stat -c %u "$CLAUDE/monitor/token")" = "$(id -u)" ] || fail "token is not owned by the host user"
ok "hooks installed from the container with host paths, files owned by the host user"

H="Host: 127.0.0.1:$PORT"
TOKEN=$(cat "$CLAUDE/monitor/token")
api() { curl -sf -H "$H" -H "Content-Type: application/json" -H "X-Monitor-Token: $TOKEN" -d "$1" "http://127.0.0.1:$PORT/api/action"; }

sessions=$(curl -sf -H "$H" "http://127.0.0.1:$PORT/api/sessions")
echo "$sessions" | grep -q '"name":"Smoke session"' || fail "session from ~/.claude not listed"
echo "$sessions" | grep -q '"live":true' || fail "running session not seen as live (pid: host)"
echo "$sessions" | grep -q '"model":"claude-opus-5-5"' || fail "transcript not read"
ok "session read from the mounted ~/.claude and seen as live"

api "{\"sid\":\"$SID\",\"action\":\"control\",\"on\":true}" >/dev/null
OUT=$(mktemp)
echo "{\"session_id\":\"$SID\",\"hook_event_name\":\"PermissionRequest\",\"tool_name\":\"Bash\",\"tool_input\":{\"command\":\"rm -rf build\"}}" | "$CLAUDE/monitor/hook.sh" hook > "$OUT" &
HOOK=$!
PERM=""
for i in $(seq 1 40); do
  PERM=$(curl -sf -H "$H" "http://127.0.0.1:$PORT/api/sessions" | grep -o '"perm":{"id":[0-9]*' | grep -o '[0-9]*$' || true)
  [ -n "$PERM" ] && break; sleep 0.25
done
[ -n "$PERM" ] || fail "permission request did not reach the server"
api "{\"sid\":\"$SID\",\"action\":\"permission\",\"id\":$PERM,\"decision\":\"allow\"}" >/dev/null
wait "$HOOK"
grep -q '"behavior":"allow"' "$OUT" || fail "hook.sh did not print the decision: $(cat "$OUT")"
ok "permission: host hook.sh -> container -> decision back to the hook"

echo '{"model":{"display_name":"Opus"},"rate_limits":{"five_hour":{"used_percentage":12}}}' | "$CLAUDE/monitor/hook.sh" statusline | grep -q "5 год: 12%" || fail "status line"
ok "status line"

dc run --rm watcher node dist/src/cli/setup.js uninstall >/dev/null
grep -q "monitor/hook.sh" "$CLAUDE/settings.json" && fail "uninstall left hooks behind"
ok "hooks uninstalled"
echo "ALL OK"
