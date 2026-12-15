#!/usr/bin/env bash
#
# Mercury self-update script (§2bg).
#
# Performs an in-place update of a Mercury checkout to a target release tag and then best-effort
# restarts the running service so Mercury keeps running on the new version. It is invoked in one of
# two ways (see packages/server/src/self-update.ts):
#   - pathunit mode (the hardened VM): started by the unsandboxed `mercury-update.service`, which is
#     fired by `mercury-update.path` when the server writes the trigger file. The tag comes from
#     $MERCURY_UPDATE_TAG or, failing that, from the trigger file's JSON.
#   - spawn mode (default, e.g. a Mac started directly): the server spawns this script detached with
#     $MERCURY_UPDATE_TAG / $MERCURY_DATA_DIR / $MERCURY_REPO_DIR set.
#
# Progress is written as JSON to $MERCURY_DATA_DIR/update-status.json after every phase so the Web UI
# (GET /api/update/progress) can poll it. Set MERCURY_UPDATE_DRYRUN=1 to walk the phases without
# touching git/npm/the service (used by the test harness / a safe manual smoke test).
#
# The script never prints secrets. It tolerates being started from either cgroup.
set -uo pipefail

REPO_DIR="${MERCURY_REPO_DIR:-/home/ubuntu/mercury}"
DATA_DIR="${MERCURY_DATA_DIR:-${HOME:-/home/ubuntu}/.mercury}"
TRIGGER_FILE="$DATA_DIR/.update-trigger"
STATUS_FILE="$DATA_DIR/update-status.json"
SERVICE_NAME="${MERCURY_SERVICE_NAME:-mercury}"
DRYRUN="${MERCURY_UPDATE_DRYRUN:-0}"

mkdir -p "$DATA_DIR" 2>/dev/null || true

# Resolve the target tag: explicit env wins, else read "tag" out of the trigger file's JSON.
TAG="${MERCURY_UPDATE_TAG:-}"
if [ -z "$TAG" ] && [ -f "$TRIGGER_FILE" ]; then
  TAG="$(sed -n 's/.*"tag"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$TRIGGER_FILE" | head -n1)"
fi

STARTED_AT="$(date +%s)000"

# progress <phase> <ok:true|false> <done:true|false> <message>
progress() {
  local phase="$1" ok="$2" done="$3" msg="${4:-}"
  local now
  now="$(date +%s)000"
  # msg is script-controlled; strip any stray double-quotes defensively for valid JSON.
  msg="${msg//\"/}"
  printf '{\n  "phase": "%s",\n  "tag": "%s",\n  "startedAt": %s,\n  "updatedAt": %s,\n  "ok": %s,\n  "done": %s,\n  "message": "%s"\n}\n' \
    "$phase" "$TAG" "$STARTED_AT" "$now" "$ok" "$done" "$msg" > "$STATUS_FILE" 2>/dev/null || true
}

fail() {
  progress "error" "false" "true" "${1:-update failed}"
  exit 1
}

# Layered, best-effort restart. Returns 0 if a restart was issued, non-zero if none was possible.
restart_service() {
  if [ -n "${MERCURY_RESTART_CMD:-}" ]; then
    eval "$MERCURY_RESTART_CMD" && return 0 || return 1
  fi
  if command -v systemctl >/dev/null 2>&1; then
    # Preferred on the VM: a transient job in systemd's own cgroup (survives this process exiting).
    if sudo -n systemctl restart "$SERVICE_NAME" >/dev/null 2>&1; then return 0; fi
    if systemctl --user restart "$SERVICE_NAME" >/dev/null 2>&1; then return 0; fi
  fi
  return 1
}

if [ "$DRYRUN" = "1" ]; then
  progress "fetching" "true" "false" "dry run"
  sleep 1
  progress "building" "true" "false" "dry run"
  sleep 1
  progress "done" "true" "true" "dry run complete (no changes applied)"
  exit 0
fi

cd "$REPO_DIR" 2>/dev/null || fail "repo directory not found: $REPO_DIR"

progress "fetching" "true" "false" "fetching latest release from GitHub"
git fetch --tags --force origin >/dev/null 2>&1 || fail "git fetch failed"

# Determine the checkout target: the requested tag (prefixed with v if that is how it is tagged), else
# the newest tag by version sort.
TARGET=""
if [ -n "$TAG" ]; then
  if git rev-parse -q --verify "refs/tags/v$TAG" >/dev/null 2>&1; then TARGET="v$TAG";
  elif git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then TARGET="$TAG"; fi
fi
if [ -z "$TARGET" ]; then
  TARGET="$(git tag -l 'v*' --sort=-v:refname | head -n1)"
fi
[ -n "$TARGET" ] || fail "no release tag found to update to"

progress "checkout" "true" "false" "checking out $TARGET"
git checkout -f "$TARGET" >/dev/null 2>&1 || fail "git checkout $TARGET failed"

progress "installing" "true" "false" "installing dependencies (npm install)"
npm install --no-audit --no-fund >/dev/null 2>&1 || fail "npm install failed"

progress "building" "true" "false" "building (npm run build)"
npm run build >/dev/null 2>&1 || fail "npm run build failed"

progress "restarting" "true" "false" "restarting Mercury to run $TARGET"
if restart_service; then
  # On the VM the restart replaces the server; this helper (separate cgroup) continues and records done.
  progress "done" "true" "true" "updated to $TARGET and restarted"
else
  progress "done" "true" "true" "updated to $TARGET; please restart Mercury to run the new version"
fi
exit 0
