#!/usr/bin/env bash
#
# Mercury self-update script (§2bg; macOS restart + preflight hardening §2bj).
#
# Performs an in-place update of a Mercury checkout to a target release tag and then restarts the
# running server so Mercury keeps running on the new version. It is invoked in one of two ways (see
# packages/server/src/self-update.ts):
#   - pathunit mode (the hardened VM): started by the unsandboxed `mercury-update.service`, which is
#     fired by `mercury-update.path` when the server writes the trigger file. The tag comes from
#     $MERCURY_UPDATE_TAG or, failing that, from the trigger file's JSON.
#   - spawn mode (default, e.g. a Mac): the server spawns this script detached (own session, so it
#     survives the server exiting) with $MERCURY_UPDATE_TAG / $MERCURY_DATA_DIR / $MERCURY_REPO_DIR
#     plus the restart hints $MERCURY_NODE_BIN_DIR, $MERCURY_SERVER_PID, $MERCURY_SERVER_CWD,
#     $MERCURY_SERVER_ARGV_FILE (one argv entry per line) and $MERCURY_LAUNCHD_LABEL.
#
# Three kinds of install (§2bw, §2cn):
#   - git (default): git fetch, checkout of the release tag, npm install, npm run build.
#   - npm ($MERCURY_UPDATE_KIND=npm, e.g. `npm install -g mercury-agent-jev` via Homebrew on a Mac):
#     `npm install -g --prefix $MERCURY_NPM_PREFIX mercury-agent-jev@<tag>` (or a plain `npm install`
#     in $MERCURY_NPM_PROJECT for a project-local install). The server runs a COPY of this script from
#     the data dir, because npm replaces the package directory (and $MERCURY_REPO_DIR) while it runs.
#   - brew ($MERCURY_UPDATE_KIND=brew, `brew install ms1963/mercury/mercury-agent`): `brew update` and
#     `brew upgrade`, also from a copy of this script in the data dir.
#
# Restart strategy, first match wins (a restart is only reported when one was actually issued):
#   1. $MERCURY_RESTART_CMD, if set.
#   2. Linux + systemctl: `sudo -n systemctl restart <service>`, then `systemctl --user restart`,
#      only when that unit runs this server (or the server PID is unknown, as in pathunit mode).
#   3. macOS + launchd: `launchctl kickstart -k gui/<uid>/<label>` when that job runs this server.
#   4. Direct re-exec (an instance started by hand): SIGTERM the old PID, wait (bounded, then
#      SIGKILL), start the same command line again detached with nohup, output to $DATA_DIR/logs/.
#
# Progress is written as JSON to $MERCURY_DATA_DIR/update-status.json after every phase so the Web UI
# (GET /api/update/progress) can poll it; command output goes to $DATA_DIR/logs/self-update.log.
# Set MERCURY_UPDATE_DRYRUN=1 to walk the phases without touching git/npm/the service.
#
# Portability: must run under macOS /bin/bash 3.2 — no mapfile/readarray, no associative arrays, no
# ${var,,}. The whole body lives in main(), which bash parses completely before running, so the
# `git checkout` below can never change the script text while it executes. Never prints secrets.
set -uo pipefail

REPO_DIR="${MERCURY_REPO_DIR:-/home/ubuntu/mercury}"
DATA_DIR="${MERCURY_DATA_DIR:-${HOME:-/home/ubuntu}/.mercury}"
TRIGGER_FILE="$DATA_DIR/.update-trigger"
STATUS_FILE="$DATA_DIR/update-status.json"
LOG_DIR="$DATA_DIR/logs"
UPDATE_LOG="$LOG_DIR/self-update.log"
RESTART_LOG="$LOG_DIR/mercury-server.log"
SERVICE_NAME="${MERCURY_SERVICE_NAME:-mercury}"
DRYRUN="${MERCURY_UPDATE_DRYRUN:-0}"
PLATFORM="${MERCURY_UPDATE_PLATFORM:-$(uname -s 2>/dev/null || echo unknown)}"
LAUNCHD_LABEL="${MERCURY_LAUNCHD_LABEL:-com.mercury.agent}"
SERVER_PID="${MERCURY_SERVER_PID:-}"
SERVER_CWD="${MERCURY_SERVER_CWD:-}"
ARGV_FILE="${MERCURY_SERVER_ARGV_FILE:-}"
RESTART_TIMEOUT="${MERCURY_RESTART_TIMEOUT:-20}"
RESTART_SETTLE="${MERCURY_RESTART_SETTLE:-3}"
EXPECTED_REPO="${MERCURY_UPDATE_REPO:-ms1963/Mercury-Agent-featuring-Jev}"
# Extra PATH dirs (Homebrew on Apple Silicon / Intel). An explicitly empty value disables them.
EXTRA_PATH_DIRS="${MERCURY_UPDATE_EXTRA_PATH-/usr/local/bin:/opt/homebrew/bin}"
UPDATE_KIND="${MERCURY_UPDATE_KIND:-git}"
NPM_PACKAGE="${MERCURY_NPM_PACKAGE:-mercury-agent-jev}"
NPM_PREFIX="${MERCURY_NPM_PREFIX:-}"
NPM_PROJECT="${MERCURY_NPM_PROJECT:-}"
BREW_PREFIX="${MERCURY_BREW_PREFIX:-}"
BREW_FORMULA="${MERCURY_BREW_FORMULA:-ms1963/mercury/mercury-agent}"

STARTED_AT="$(date +%s)000"
TAG=""
TARGET=""
DONE_WORD="built"
RESTART_DETAIL=""
RESTART_HINT=""

# Prepend a directory to PATH if it exists and is not already on it.
add_path() {
  [ -n "$1" ] && [ -d "$1" ] || return 0
  case ":$PATH:" in *":$1:"*) ;; *) PATH="$1:$PATH" ;; esac
}

# Make sure git/node/npm are found even when Mercury was started by launchd with the bare system PATH.
fix_path() {
  local d oldifs="$IFS"
  IFS=:
  for d in $EXTRA_PATH_DIRS; do add_path "$d"; done
  IFS="$oldifs"
  add_path "${MERCURY_NODE_BIN_DIR:-}"
  export PATH
}

# JSON-escape a one-line message (backslashes, quotes; control whitespace becomes spaces).
json_escape() {
  printf '%s' "$1" | tr '\n\r\t' '   ' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

# progress <phase> <ok:true|false> <done:true|false> <message> [restarted:true|false]
progress() {
  local phase="$1" ok="$2" done="$3" msg now extra=""
  msg="$(json_escape "${4:-}")"
  now="$(date +%s)000"
  if [ -n "${5:-}" ]; then extra="$(printf ',\n  "restarted": %s' "$5")"; fi
  printf '{\n  "phase": "%s",\n  "tag": "%s",\n  "startedAt": %s,\n  "updatedAt": %s,\n  "ok": %s,\n  "done": %s,\n  "message": "%s"%s\n}\n' \
    "$phase" "$TAG" "$STARTED_AT" "$now" "$ok" "$done" "$msg" "$extra" > "$STATUS_FILE" 2>/dev/null || true
  printf '[%s] %s: %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$phase" "${4:-}" >> "$UPDATE_LOG" 2>/dev/null || true
}

fail() {
  progress "error" "false" "true" "${1:-update failed}"
  exit 1
}

# Strip a leading v and any -prerelease/+build suffix: "v5.11.1-rc1" -> "5.11.1".
ver_core() {
  local v="${1#v}"
  v="${v#V}"; v="${v%%-*}"; v="${v%%+*}"
  printf '%s' "$v"
}

# ver_lt A B — true when version A is strictly lower than B (numeric MAJOR.MINOR.PATCH).
ver_lt() {
  local a b i ai bi
  local -a A B
  a="$(ver_core "$1")"; b="$(ver_core "$2")"
  IFS=. read -r -a A <<< "$a"
  IFS=. read -r -a B <<< "$b"
  for i in 0 1 2; do
    ai="${A[$i]:-0}"; bi="${B[$i]:-0}"
    ai="${ai//[!0-9]/}"; bi="${bi//[!0-9]/}"
    [ -n "$ai" ] || ai=0
    [ -n "$bi" ] || bi=0
    if [ "$ai" -lt "$bi" ]; then return 0; fi
    if [ "$ai" -gt "$bi" ]; then return 1; fi
  done
  return 1
}

# A process counts as alive unless it is gone or a zombie (an exited child not yet reaped).
pid_alive() {
  local st
  [ -n "$1" ] || return 1
  kill -0 "$1" 2>/dev/null || return 1
  st="$(ps -o stat= -p "$1" 2>/dev/null | tr -d ' ')"
  case "$st" in Z*) return 1 ;; esac
  return 0
}

# Fail before touching the repo when the tools or the checkout are missing, so a failure can never
# leave a half-updated tree behind.
preflight() {
  command -v git >/dev/null 2>&1 || fail "git not found on PATH ($PATH). Install git (on macOS: xcode-select --install), then retry. Nothing was changed."
  command -v node >/dev/null 2>&1 || fail "node not found on PATH ($PATH). Mercury was probably started by launchd without PATH; re-run scripts/mercury-setup.sh or add PATH to the LaunchAgent plist. Nothing was changed."
  command -v npm >/dev/null 2>&1 || fail "npm not found on PATH ($PATH). Mercury was probably started by launchd without PATH; re-run scripts/mercury-setup.sh or add PATH to the LaunchAgent plist. Nothing was changed."
  [ -d "$REPO_DIR" ] || fail "repo directory not found: $REPO_DIR. Set MERCURY_REPO_DIR to your Mercury checkout. Nothing was changed."
  { [ -e "$REPO_DIR/.git" ] && git -C "$REPO_DIR" rev-parse --git-dir >/dev/null 2>&1; } \
    || fail "$REPO_DIR is not a git checkout, so it cannot be self-updated. Installed from npm? Run: mercury update. Otherwise reinstall from git (install.sh) or update manually. Nothing was changed."
}

# Print the "version" field of a package.json (empty when absent/unreadable).
pkg_version() {
  [ -f "$1" ] || return 0
  sed -n 's/^[[:space:]]*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$1" | head -n1
}

# Report a failed npm install with the exact command to run by hand ($1).
npm_fail() {
  if grep -Eq 'EACCES|EPERM|permission denied' "$UPDATE_LOG" 2>/dev/null; then
    fail "npm install failed: no write permission for the npm install location (EACCES). Run it once in a Terminal: sudo $1 , then restart Mercury. Or give npm a global prefix you own: https://docs.npmjs.com/resolving-eacces-permissions-errors-when-installing-packages-globally"
  fi
  fail "npm install failed (see $UPDATE_LOG; offline, or the registry is unreachable). Run it by hand in a Terminal: $1 , then restart Mercury."
}

# npm install: replace the installed package with the release version, in the same place (§2bw).
npm_update() {
  local current installed spec manual
  command -v node >/dev/null 2>&1 || fail "node not found on PATH ($PATH). Nothing was changed."
  command -v npm >/dev/null 2>&1 || fail "npm not found on PATH ($PATH). Mercury was probably started by launchd without PATH; add PATH to the LaunchAgent plist, or update from a Terminal with: mercury update. Nothing was changed."
  case "$NPM_PACKAGE" in ''|*[!0-9A-Za-z@/._-]*) fail "invalid npm package name: $NPM_PACKAGE. Nothing was changed." ;; esac
  [ -n "$TAG" ] || fail "no release version was given for the npm update. Nothing was changed."
  current="${MERCURY_CURRENT_VERSION:-}"
  [ -n "$current" ] || current="$(pkg_version "$REPO_DIR/package.json")"
  TARGET="v$TAG"
  if [ -n "$current" ] && ver_lt "$TAG" "$current"; then
    fail "refusing to downgrade: $TARGET is older than the installed $current. Nothing was changed."
  fi
  spec="$NPM_PACKAGE@$TAG"
  if [ -n "$NPM_PREFIX" ]; then
    [ -d "$NPM_PREFIX" ] || fail "npm prefix not found: $NPM_PREFIX. Nothing was changed."
    manual="npm install -g --prefix $NPM_PREFIX $spec"
    progress "installing" "true" "false" "installing $spec with npm into $NPM_PREFIX"
    npm install -g --prefix "$NPM_PREFIX" "$spec" --no-audit --no-fund >> "$UPDATE_LOG" 2>&1 || npm_fail "$manual"
  elif [ -n "$NPM_PROJECT" ]; then
    [ -d "$NPM_PROJECT" ] || fail "npm project not found: $NPM_PROJECT. Nothing was changed."
    manual="cd $NPM_PROJECT && npm install $spec"
    progress "installing" "true" "false" "installing $spec with npm in $NPM_PROJECT"
    ( cd "$NPM_PROJECT" && npm install "$spec" --no-audit --no-fund ) >> "$UPDATE_LOG" 2>&1 || npm_fail "$manual"
  else
    fail "npm update without MERCURY_NPM_PREFIX or MERCURY_NPM_PROJECT. Update from a Terminal with: mercury update. Nothing was changed."
  fi
  DONE_WORD="installed"
  installed="$(pkg_version "$REPO_DIR/package.json")"
  [ "$installed" = "$TAG" ] \
    || fail "npm finished, but $REPO_DIR/package.json reports version ${installed:-unknown}, not $TAG (see $UPDATE_LOG). Run by hand: $manual , then restart Mercury."
}

# Homebrew: let brew replace the package, then check which version it installed (§2cn).
brew_update() {
  local brew current installed
  brew="$BREW_PREFIX/bin/brew"
  [ -x "$brew" ] || brew="$(command -v brew 2>/dev/null || true)"
  [ -n "$brew" ] || fail "Homebrew (brew) was not found. Update from a Terminal with: brew upgrade $BREW_FORMULA . Nothing was changed."
  current="${MERCURY_CURRENT_VERSION:-}"
  TARGET="v$TAG"
  progress "fetching" "true" "false" "asking Homebrew for the newest version (brew update)"
  "$brew" update >> "$UPDATE_LOG" 2>&1 || fail "brew update failed (see $UPDATE_LOG; offline?). Nothing was changed."
  progress "installing" "true" "false" "brew upgrade $BREW_FORMULA"
  HOMEBREW_NO_AUTO_UPDATE=1 "$brew" upgrade "$BREW_FORMULA" >> "$UPDATE_LOG" 2>&1 \
    || fail "brew upgrade failed (see $UPDATE_LOG). Run it by hand in a Terminal: brew upgrade $BREW_FORMULA , then restart Mercury."
  installed="$(pkg_version "${BREW_PREFIX:-$("$brew" --prefix)}/opt/mercury-agent/libexec/lib/node_modules/$NPM_PACKAGE/package.json")"
  [ -n "$installed" ] || fail "brew finished, but the installed Mercury was not found (see $UPDATE_LOG). Run by hand: brew reinstall $BREW_FORMULA"
  if [ -n "$current" ] && ! ver_lt "$current" "$installed"; then
    fail "Homebrew does not offer a newer version than $installed yet. A new release reaches Homebrew a little later; try again then. Nothing was changed."
  fi
  TARGET="v$installed"
  TAG="$installed"
  DONE_WORD="installed"
}

# git checkout: fetch the release tag, check it out, install and build (§2bg).
git_update() {
  local origin current shallow branch
  preflight
  cd "$REPO_DIR" || fail "cannot enter $REPO_DIR. Nothing was changed."

  current="${MERCURY_CURRENT_VERSION:-}"
  [ -n "$current" ] || current="$(pkg_version package.json)"
  origin="$(git remote get-url origin 2>/dev/null || echo 'no origin remote')"

  progress "fetching" "true" "false" "fetching release tags from $origin"
  git fetch --tags --force origin >> "$UPDATE_LOG" 2>&1 \
    || fail "git fetch from $origin failed (offline, or no access to the repository). Nothing was changed."

  TARGET=""
  if [ -n "$TAG" ]; then
    TARGET="$(find_tag "$TAG")" || TARGET=""
    shallow="$(git rev-parse --is-shallow-repository 2>/dev/null || echo false)"
    if [ -z "$TARGET" ] && [ "$shallow" = "true" ]; then
      # A shallow clone can lack a tag's commit; fetch exactly that tag.
      git fetch --depth=1 origin "+refs/tags/v$TAG:refs/tags/v$TAG" >> "$UPDATE_LOG" 2>&1 \
        || git fetch --depth=1 origin "+refs/tags/$TAG:refs/tags/$TAG" >> "$UPDATE_LOG" 2>&1 || true
      TARGET="$(find_tag "$TAG")" || TARGET=""
    fi
    [ -n "$TARGET" ] || fail "release tag v$TAG was not found in this checkout's origin ($origin); the releases are published at https://github.com/$EXPECTED_REPO. Point origin there: git -C $REPO_DIR remote set-url origin https://github.com/$EXPECTED_REPO.git and retry. Nothing was changed."
  else
    TARGET="$(git tag -l 'v*' --sort=-v:refname | head -n1)"
    [ -n "$TARGET" ] || fail "no release tag found in origin ($origin). Nothing was changed."
  fi

  if [ -n "$current" ] && ver_lt "$TARGET" "$current"; then
    fail "refusing to downgrade: $TARGET is older than the installed $current. Nothing was changed."
  fi

  progress "checkout" "true" "false" "checking out $TARGET"
  branch="$(git symbolic-ref -q --short HEAD 2>/dev/null || true)"
  if [ -n "$branch" ] && git merge-base --is-ancestor HEAD "$TARGET" 2>/dev/null; then
    # The release is ahead of the current branch: move the branch forward instead of leaving it, so
    # `mercury update` (git pull) keeps working afterwards.
    git reset --hard "$TARGET" >> "$UPDATE_LOG" 2>&1 \
      || fail "moving $branch to $TARGET failed (see $UPDATE_LOG). Nothing was changed."
  else
    git checkout -f "$TARGET" >> "$UPDATE_LOG" 2>&1 \
      || fail "git checkout $TARGET failed (see $UPDATE_LOG). Nothing was changed."
  fi

  progress "installing" "true" "false" "installing dependencies (npm install)"
  npm install --no-audit --no-fund >> "$UPDATE_LOG" 2>&1 \
    || fail "npm install failed (see $UPDATE_LOG). The code is at $TARGET but not built; fix the cause, then run: cd $REPO_DIR && npm install && npm run build, and restart Mercury."

  progress "building" "true" "false" "building (npm run build)"
  npm run build >> "$UPDATE_LOG" 2>&1 \
    || fail "npm run build failed (see $UPDATE_LOG). The code is at $TARGET but not built; fix the cause, then run: cd $REPO_DIR && npm run build, and restart Mercury."
}

# Print the tag ref name for a version ("5.11.1" -> "v5.11.1" or "5.11.1") if it exists locally.
find_tag() {
  if git rev-parse -q --verify "refs/tags/v$1^{commit}" >/dev/null 2>&1; then printf 'v%s' "$1"; return 0; fi
  if git rev-parse -q --verify "refs/tags/$1^{commit}" >/dev/null 2>&1; then printf '%s' "$1"; return 0; fi
  return 1
}

# Read the server's command line (one arg per line), stop the old process and start it again.
# Returns 0 when the relaunched process is up, 1 when no relaunch was possible, 2 when it died.
reexec_server() {
  local n=0 line waited=0 newpid cwd
  local -a args
  [ -n "$SERVER_PID" ] && [ -n "$ARGV_FILE" ] && [ -s "$ARGV_FILE" ] || return 1
  while IFS= read -r line || [ -n "$line" ]; do
    args[n]="$line"
    n=$((n + 1))
  done < "$ARGV_FILE"
  [ "$n" -gt 0 ] || return 1
  if [ ! -x "${args[0]}" ]; then
    # `brew upgrade node` (or a version manager) deletes the versioned directory the running node came
    # from while Mercury still runs; the node on PATH is its replacement.
    line="$(command -v node 2>/dev/null || true)"
    if [ -z "$line" ] || [ ! -x "$line" ]; then
      RESTART_HINT="the recorded node binary (${args[0]}) is no longer executable and there is no node on PATH"
      return 1
    fi
    args[0]="$line"
  fi
  cwd="$SERVER_CWD"
  [ -n "$cwd" ] && [ -d "$cwd" ] || cwd="$REPO_DIR"

  if pid_alive "$SERVER_PID"; then
    kill -TERM "$SERVER_PID" 2>/dev/null || true
    while pid_alive "$SERVER_PID" && [ "$waited" -lt "$RESTART_TIMEOUT" ]; do
      sleep 1
      waited=$((waited + 1))
    done
    if pid_alive "$SERVER_PID"; then
      kill -KILL "$SERVER_PID" 2>/dev/null || true
      sleep 1
    fi
    if pid_alive "$SERVER_PID"; then
      RESTART_HINT="the old Mercury process (PID $SERVER_PID) could not be stopped"
      return 1
    fi
  fi

  (
    cd "$cwd" || exit 1
    unset MERCURY_UPDATE_TAG MERCURY_SERVER_PID MERCURY_SERVER_CWD MERCURY_SERVER_ARGV_FILE \
      MERCURY_UPDATE_DRYRUN MERCURY_CURRENT_VERSION MERCURY_UPDATE_PLATFORM \
      MERCURY_UPDATE_KIND MERCURY_NPM_PACKAGE MERCURY_NPM_PREFIX MERCURY_NPM_PROJECT \
      MERCURY_BREW_PREFIX MERCURY_BREW_FORMULA
    # An npm or Homebrew install was started without MERCURY_REPO_DIR (that variable means "git checkout").
    if [ "$UPDATE_KIND" != "git" ]; then unset MERCURY_REPO_DIR; fi
    exec nohup "${args[@]}" >> "$RESTART_LOG" 2>&1 < /dev/null
  ) &
  newpid=$!
  sleep "$RESTART_SETTLE"
  if ! pid_alive "$newpid"; then
    RESTART_HINT="the relaunched Mercury exited right away (see $RESTART_LOG)"
    return 2
  fi
  RESTART_DETAIL="in the background as PID $newpid; output now goes to $RESTART_LOG"
  return 0
}

# Does the systemd unit $SERVICE_NAME run this server? Unknown server PID (pathunit mode) = yes.
# Otherwise only when the server is in the unit's cgroup or is its main PID, so an update of a
# hand-started (e.g. npm) install never restarts an unrelated service of the same name (§2bw).
systemd_runs_server() {
  local mainpid
  [ -n "$SERVER_PID" ] || return 0
  if [ -r "/proc/$SERVER_PID/cgroup" ] && grep -qF "/$SERVICE_NAME.service" "/proc/$SERVER_PID/cgroup" 2>/dev/null; then return 0; fi
  mainpid="$(systemctl show -p MainPID --value "$SERVICE_NAME" 2>/dev/null)"
  if [ -n "$mainpid" ] && [ "$mainpid" = "$SERVER_PID" ]; then return 0; fi
  mainpid="$(systemctl --user show -p MainPID --value "$SERVICE_NAME" 2>/dev/null)"
  [ -n "$mainpid" ] && [ "$mainpid" = "$SERVER_PID" ]
}

# Layered restart. Returns 0 only if a restart was actually issued.
restart_service() {
  local domain info jobpid rc
  if [ -n "${MERCURY_RESTART_CMD:-}" ]; then
    if eval "$MERCURY_RESTART_CMD" >> "$UPDATE_LOG" 2>&1; then RESTART_DETAIL="via MERCURY_RESTART_CMD"; return 0; fi
    RESTART_HINT="MERCURY_RESTART_CMD failed"
    return 1
  fi
  if [ "$PLATFORM" = "Linux" ] && command -v systemctl >/dev/null 2>&1 && systemd_runs_server; then
    # Preferred on the VM: a transient job in systemd's own cgroup (survives this process exiting).
    if sudo -n systemctl restart "$SERVICE_NAME" >/dev/null 2>&1; then RESTART_DETAIL="via systemd"; return 0; fi
    if systemctl --user restart "$SERVICE_NAME" >/dev/null 2>&1; then RESTART_DETAIL="via systemd (user)"; return 0; fi
  fi
  if [ "$PLATFORM" = "Darwin" ] && command -v launchctl >/dev/null 2>&1; then
    domain="gui/$(id -u)"
    if info="$(launchctl print "$domain/$LAUNCHD_LABEL" 2>/dev/null)"; then
      jobpid="$(printf '%s\n' "$info" | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\).*/\1/p' | head -n1)"
      if [ -z "$SERVER_PID" ] || [ "$jobpid" = "$SERVER_PID" ]; then
        if launchctl kickstart -k "$domain/$LAUNCHD_LABEL" >> "$UPDATE_LOG" 2>&1; then
          RESTART_DETAIL="via launchd ($LAUNCHD_LABEL)"
          return 0
        fi
        # launchd owns this server: a manual re-exec would race its KeepAlive, so stop here.
        RESTART_HINT="launchctl kickstart failed. Restart it with: launchctl kickstart -k $domain/$LAUNCHD_LABEL"
        return 1
      fi
    fi
  fi
  reexec_server
  rc=$?
  return "$rc"
}

# The exact next step shown in the UI when no automatic restart happened.
manual_restart_hint() {
  local h="Restart it: stop the running Mercury (Ctrl+C in the Terminal running 'mercury serve') and start it again"
  if [ "$PLATFORM" = "Darwin" ] && [ -f "${HOME:-}/Library/LaunchAgents/$LAUNCHD_LABEL.plist" ]; then
    h="$h, or run: launchctl kickstart -k gui/$(id -u)/$LAUNCHD_LABEL"
  elif [ "$PLATFORM" = "Linux" ]; then
    h="$h, or run: sudo systemctl restart $SERVICE_NAME"
  fi
  printf '%s.' "$h"
}

main() {
  local rc

  mkdir -p "$DATA_DIR" "$LOG_DIR" 2>/dev/null || true
  : > "$UPDATE_LOG" 2>/dev/null || true

  # Resolve the target tag: explicit env wins, else read "tag" out of the trigger file's JSON.
  TAG="${MERCURY_UPDATE_TAG:-}"
  if [ -z "$TAG" ] && [ -f "$TRIGGER_FILE" ]; then
    TAG="$(sed -n 's/.*"tag"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$TRIGGER_FILE" | head -n1)"
  fi
  case "$TAG" in
    *[!0-9A-Za-z._+-]*) local bad="$TAG"; TAG=""; fail "invalid release tag requested: $bad" ;;
  esac
  TAG="${TAG#v}"

  if [ "$DRYRUN" = "1" ]; then
    progress "fetching" "true" "false" "dry run"
    sleep 1
    progress "building" "true" "false" "dry run"
    sleep 1
    progress "done" "true" "true" "dry run complete (no changes applied)"
    exit 0
  fi

  fix_path
  if [ "$UPDATE_KIND" = "npm" ]; then
    npm_update
  elif [ "$UPDATE_KIND" = "brew" ]; then
    brew_update
  else
    git_update
  fi

  progress "restarting" "true" "false" "restarting Mercury to run $TARGET"
  restart_service
  rc=$?
  if [ "$rc" -eq 0 ]; then
    progress "done" "true" "true" "updated to $TARGET and restarted $RESTART_DETAIL" "true"
  elif [ "$rc" -eq 2 ]; then
    progress "done" "false" "true" "updated to $TARGET, but $RESTART_HINT. $(manual_restart_hint)" "false"
  elif [ -n "$RESTART_HINT" ]; then
    progress "done" "true" "true" "updated to $TARGET and $DONE_WORD, but not restarted: $RESTART_HINT. $(manual_restart_hint)" "false"
  else
    progress "done" "true" "true" "updated to $TARGET and $DONE_WORD, but Mercury could not be restarted automatically. $(manual_restart_hint)" "false"
  fi
  exit 0
}

main "$@"
