#!/usr/bin/env bash
# =============================================================================
# Mercury Agent — WIPE ALL (nuke one or MULTIPLE prior installations)
# =============================================================================
# Purpose
#   Completely remove every trace of Mercury Agent from THIS machine, including
#   installations you forgot about, and — critically — defeat the process
#   SUPERVISORS that keep respawning it on port 3000.
#
#   Unlike mercury-teardown.sh (which targets one known install), this script:
#     * scans ALL launchd dirs for ANY plist matching *mercury* (not one label),
#     * handles pm2 (delete + save + unstartup), nodemon/forever, systemd,
#     * removes supervisors FIRST, then kills leftover processes (so nothing
#       respawns), then frees port 3000 with a verify-and-retry loop,
#     * scans for MULTIPLE install locations (npm global, PATH links, common
#       clone dirs, ~/.mercury*),
#     * is idempotent, dry-run by default, and never prints secret values.
#
# OS coverage: macOS (launchd) and Linux (systemd). Windows -> use the .ps1.
#
# Usage:
#   bash mercury-wipe-all.sh                 # DRY RUN: shows what it WOULD do
#   bash mercury-wipe-all.sh --run           # actually do it, asking before deletes
#   bash mercury-wipe-all.sh --run --yes     # actually do it, no prompts
#   bash mercury-wipe-all.sh --run --keep-data   # wipe code/services, keep ~/.mercury
#   bash mercury-wipe-all.sh --run --backup  # back up ~/.mercury first (if CLI works)
#   PORT=3000 bash mercury-wipe-all.sh --run # override the port to free (default 3000)
#
# Flags:
#   --run         Execute. WITHOUT this flag nothing is changed (dry run).
#   --yes, -y     Skip all confirmation prompts (implies --run is still required).
#   --keep-data   Do NOT delete ~/.mercury / ~/.mercury-profiles / ~/.config/mercury.
#   --keep-src    Do NOT delete source clones.
#   --backup      Run `mercury backup` before deleting data (best-effort).
#   -h, --help    Show this header.
#
# SAFETY: deletions are permanent. Run the dry run first and read the plan.
#         This script NEVER echoes API keys or secrets.
# =============================================================================
set -u

# ---------------------------------------------------------------- args --------
DO_RUN=0; ASSUME_YES=0; KEEP_DATA=0; KEEP_SRC=0; DO_BACKUP=0
for a in "$@"; do
  case "$a" in
    --run)        DO_RUN=1 ;;
    --yes|-y)     ASSUME_YES=1 ;;
    --keep-data)  KEEP_DATA=1 ;;
    --keep-src)   KEEP_SRC=1 ;;
    --backup)     DO_BACKUP=1 ;;
    -h|--help)    sed -n '2,52p' "$0"; exit 0 ;;
    *) echo "Unknown option: $a (use --help)" >&2; exit 2 ;;
  esac
done

OS="$(uname -s 2>/dev/null || echo unknown)"
PORT="${PORT:-3000}"
ME="$(id -un 2>/dev/null || echo "$USER")"

# ---------------------------------------------------------------- helpers -----
c_hdr() { printf '\n== %s ==\n' "$1"; }
act()   { # describe an action; run it only when DO_RUN=1
  if [ "$DO_RUN" = 1 ]; then printf '  [do]   %s\n' "$1"; eval "$2"
  else                       printf '  [plan] %s\n' "$1"; fi
}
confirm() {
  [ "$DO_RUN" = 1 ] || return 1          # dry run: never "confirm" a destructive step
  [ "$ASSUME_YES" = 1 ] && return 0
  printf '  %s [y/N] ' "$1"; read -r ans; [ "$ans" = y ] || [ "$ans" = Y ]
}

if [ "$DO_RUN" = 0 ]; then
  echo "########################################################################"
  echo "# DRY RUN — nothing will be changed. Re-run with --run to execute.      #"
  echo "########################################################################"
fi
echo "OS=$OS  user=$ME  port-to-free=$PORT  keep-data=$KEEP_DATA  keep-src=$KEEP_SRC"

# =============================================================================
# 1. REMOVE SUPERVISORS FIRST  (so killing the process can't trigger a respawn)
# =============================================================================

# ---- 1a. launchd (macOS): scan ALL dirs for ANY *mercury* plist -------------
wipe_launchd() {
  command -v launchctl >/dev/null 2>&1 || { echo "  launchctl not present — skipping."; return 0; }
  local found=0 dir f label
  for dir in "$HOME/Library/LaunchAgents" "/Library/LaunchAgents" "/Library/LaunchDaemons"; do
    [ -d "$dir" ] || continue
    # shellcheck disable=SC2044
    for f in "$dir"/*mercury*.plist "$dir"/*Mercury*.plist; do
      [ -e "$f" ] || continue
      found=1
      label="$(basename "$f" .plist)"
      echo "  found launchd job: $f  (label: $label)"
      if confirm "Remove launchd job $label ?" || [ "$DO_RUN" = 0 ]; then
        if [[ "$dir" == /Library/* ]]; then
          act "sudo bootout system/$label" "sudo launchctl bootout system/'$label' 2>/dev/null || true"
          act "sudo unload $f"             "sudo launchctl unload -w '$f' 2>/dev/null || true"
          act "sudo rm $f"                 "sudo rm -f '$f'"
        else
          act "bootout gui/$(id -u)/$label" "launchctl bootout gui/$(id -u)/'$label' 2>/dev/null || true"
          act "unload $f"                   "launchctl unload -w '$f' 2>/dev/null || true"
          act "rm $f"                       "rm -f '$f'"
        fi
      fi
    done
  done
  # Also catch any loaded job whose label mentions mercury but whose plist is elsewhere.
  launchctl list 2>/dev/null | awk 'tolower($3) ~ /mercury/ {print $3}' | while read -r label; do
    [ -n "$label" ] || continue
    echo "  loaded launchd label (no plist in standard dirs): $label"
    act "bootout gui/$(id -u)/$label" "launchctl bootout gui/$(id -u)/'$label' 2>/dev/null || sudo launchctl bootout system/'$label' 2>/dev/null || true"
  done
  [ "$found" = 0 ] && echo "  no *mercury* plists in standard launchd dirs."
}

# ---- 1b. pm2 ----------------------------------------------------------------
wipe_pm2() {
  command -v pm2 >/dev/null 2>&1 || { echo "  pm2 not present — skipping."; return 0; }
  if pm2 jlist 2>/dev/null | grep -qi mercury; then
    echo "  pm2 is managing a mercury process."
    act "pm2 delete mercury" "pm2 delete mercury 2>/dev/null || true"
  else
    echo "  pm2 present but no 'mercury' app. (Listing names for review:)"
    pm2 ls 2>/dev/null | awk 'NR>2{print "    "$0}' | head -20 || true
    act "pm2 delete any mercury-ish ids" "pm2 jlist 2>/dev/null | python3 -c \"import sys,json;[print(a['name']) for a in json.load(sys.stdin) if 'mercury' in a['name'].lower()]\" 2>/dev/null | while read -r n; do pm2 delete \"\$n\" 2>/dev/null || true; done"
  fi
  # Make sure pm2 won't resurrect it on next boot/login.
  act "pm2 save (clear saved list)" "pm2 save --force 2>/dev/null || pm2 save 2>/dev/null || true"
  act "pm2 unstartup"               "pm2 unstartup 2>/dev/null | grep -E '^sudo ' | sh 2>/dev/null || pm2 unstartup 2>/dev/null || true"
}

# ---- 1c. systemd (Linux) ----------------------------------------------------
wipe_systemd() {
  command -v systemctl >/dev/null 2>&1 || { echo "  systemctl not present — skipping."; return 0; }
  local scope sc unit
  for scope in user system; do
    if [ "$scope" = user ]; then sc="systemctl --user"; unit="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/mercury.service"
    else                         sc="sudo systemctl";    unit="/etc/systemd/system/mercury.service"; fi
    if $sc list-unit-files 2>/dev/null | grep -q '^mercury.service' || [ -L "$unit" ] || [ -f "$unit" ]; then
      echo "  found $scope systemd unit (mercury.service)."
      if confirm "Remove $scope systemd mercury.service ?" || [ "$DO_RUN" = 0 ]; then
        act "$sc stop mercury"    "$sc stop mercury 2>/dev/null || true"
        act "$sc disable mercury" "$sc disable mercury 2>/dev/null || true"
        if [ "$scope" = user ]; then act "rm $unit" "rm -f '$unit'"; else act "sudo rm $unit" "sudo rm -f '$unit'"; fi
        act "$sc daemon-reload"   "$sc daemon-reload 2>/dev/null || true"
      fi
    else
      echo "  no $scope systemd mercury.service."
    fi
  done
}

c_hdr "1. Remove process supervisors (launchd / pm2 / systemd)"
case "$OS" in
  Darwin) wipe_launchd; echo; wipe_pm2 ;;
  Linux)  wipe_systemd; echo; wipe_pm2 ;;
  *)      echo "  unknown OS — attempting pm2 only."; wipe_pm2 ;;
esac

# =============================================================================
# 2. KILL LEFTOVER PROCESSES  (supervisors are gone, so these won't respawn)
# =============================================================================
c_hdr "2. Kill leftover Mercury processes"
PATTERNS='bin.js serve|mercury serve|mercury-agent|packages/cli/dist/bin.js|nodemon.*mercury|forever.*mercury'
echo "  matching: $PATTERNS"
pgrep -fil "$PATTERNS" 2>/dev/null | sed 's/^/    /' || echo "    (none found)"
act "pkill -f (TERM)" "pkill -f 'bin.js serve' 2>/dev/null; pkill -f 'mercury serve' 2>/dev/null; pkill -fi 'mercury-agent' 2>/dev/null; pkill -f 'packages/cli/dist/bin.js' 2>/dev/null; true"
sleep 1 2>/dev/null || true
act "pkill -9 -f (leftovers)" "pkill -9 -f 'bin.js serve' 2>/dev/null; pkill -9 -f 'mercury serve' 2>/dev/null; true"

# =============================================================================
# 3. FREE PORT 3000  (verify-and-retry so a respawn is caught)
# =============================================================================
c_hdr "3. Free port $PORT"
port_holders() {
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $2}' | sort -u
  elif command -v ss >/dev/null 2>&1; then
    ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o 'pid=[0-9]*' | cut -d= -f2 | sort -u
  fi
}
holders="$(port_holders)"
if [ -z "$holders" ]; then
  echo "  port $PORT is free."
else
  for pid in $holders; do
    cmd="$(ps -p "$pid" -o command= 2>/dev/null | head -c 120)"
    echo "  port $PORT held by PID $pid: $cmd"
  done
  for attempt in 1 2 3; do
    [ -z "$(port_holders)" ] && break
    for pid in $(port_holders); do
      act "kill PID $pid (attempt $attempt)" "kill '$pid' 2>/dev/null || true"
    done
    sleep 1 2>/dev/null || true
    [ -z "$(port_holders)" ] && break
    for pid in $(port_holders); do
      act "kill -9 PID $pid (attempt $attempt)" "kill -9 '$pid' 2>/dev/null || true"
    done
    sleep 1 2>/dev/null || true
  done
  if [ "$DO_RUN" = 1 ] && [ -n "$(port_holders)" ]; then
    echo "  WARNING: port $PORT STILL held by: $(port_holders)"
    echo "           A supervisor is likely still active. Re-run and check section 1,"
    echo "           or inspect manually: lsof -nP -iTCP:$PORT -sTCP:LISTEN ; ps -p <PID> -o ppid,command"
  fi
fi

# =============================================================================
# 4. REMOVE GLOBAL CLI  (npm package + any 'mercury' link on PATH)
# =============================================================================
c_hdr "4. Remove global CLI / PATH links"
if command -v npm >/dev/null 2>&1; then
  if npm ls -g --depth=0 2>/dev/null | grep -qi mercury; then
    pkg="$(npm ls -g --depth=0 2>/dev/null | grep -i mercury | sed -E 's/^[^A-Za-z@]*//; s/@[^@]*$//' | head -1)"
    echo "  global npm package found: ${pkg:-mercury-agent}"
    if confirm "npm rm -g ${pkg:-mercury-agent} ?" || [ "$DO_RUN" = 0 ]; then
      act "npm rm -g ${pkg:-mercury-agent}" "npm rm -g '${pkg:-mercury-agent}' 2>/dev/null || true"
    fi
  else
    echo "  no global npm mercury package."
  fi
else
  echo "  npm not present — skipping."
fi
# Any 'mercury' command still resolvable (e.g. a hand-made symlink)?
while command -v mercury >/dev/null 2>&1; do
  LINK="$(command -v mercury)"
  echo "  'mercury' still on PATH at: $LINK"
  if confirm "Remove $LINK ?" ; then
    act "rm $LINK" "rm -f '$LINK' 2>/dev/null || sudo rm -f '$LINK' 2>/dev/null || true"
  else
    break
  fi
  [ "$DO_RUN" = 0 ] && break
done

# =============================================================================
# 5. DELETE DATA / CONFIG / SOURCE CLONES  (scan for MULTIPLE locations)
# =============================================================================
c_hdr "5. Delete data, config and source clones"

# Data/config dirs (honor env overrides) — gated by --keep-data.
DATA_TARGETS=(
  "${MERCURY_HOME:-$HOME/.mercury}"
  "${MERCURY_PROFILES_HOME:-$HOME/.mercury-profiles}"
  "${MERCURY_PROFILES_DIR:-$HOME/.config/mercury}"
)
[ -n "${MERCURY_DATA_DIR:-}" ] && DATA_TARGETS+=("$MERCURY_DATA_DIR")

if [ "$DO_BACKUP" = 1 ] && [ "$KEEP_DATA" = 0 ] && command -v mercury >/dev/null 2>&1; then
  OUT="$HOME/mercury-final-$(date +%Y%m%d-%H%M%S).mbak"
  act "mercury backup -> $OUT" "mercury backup --out '$OUT' 2>/dev/null || mercury backup 2>/dev/null || true"
fi

if [ "$KEEP_DATA" = 1 ]; then
  echo "  --keep-data set: leaving data/config dirs in place:"
  for d in "${DATA_TARGETS[@]}"; do [ -e "$d" ] && echo "    keep: $d"; done
else
  for d in "${DATA_TARGETS[@]}"; do
    [ -e "$d" ] || continue
    if confirm "Delete data dir $d ?" || [ "$DO_RUN" = 0 ]; then
      act "rm -rf $d" "rm -rf '$d'"
    fi
  done
  # Catch stray ~/.mercury* variants from multiple installs.
  for d in "$HOME"/.mercury-*; do
    [ -e "$d" ] || continue
    case " ${DATA_TARGETS[*]} " in *" $d "*) continue;; esac
    if confirm "Delete stray data dir $d ?" || [ "$DO_RUN" = 0 ]; then
      act "rm -rf $d" "rm -rf '$d'"
    fi
  done
fi

# Source clones — scan common parents for mercury checkouts.
if [ "$KEEP_SRC" = 1 ]; then
  echo "  --keep-src set: leaving source clones in place."
else
  SRC_CANDIDATES=(
    "${MERCURY_DIR:-$HOME/.mercury-src}"
    "$HOME/mercury" "$HOME/Mercury" "$HOME/mercury_agent"
    "$HOME/Developer/mercury" "$HOME/Projects/mercury" "$HOME/src/mercury"
    "$HOME/code/mercury" "$HOME/git/mercury" "$HOME/repos/mercury"
    "$HOME/Documents/mercury" "$HOME/Desktop/mercury"
  )
  for s in "${SRC_CANDIDATES[@]}"; do
    [ -d "$s" ] || continue
    # Only treat it as a Mercury clone if it looks like one.
    if [ -f "$s/package.json" ] && grep -qi mercury "$s/package.json" 2>/dev/null; then
      echo "  source clone: $s"
      if confirm "Delete source clone $s ? (this is your checkout)" || [ "$DO_RUN" = 0 ]; then
        act "rm -rf $s" "rm -rf '$s'"
      fi
    elif [ -d "$s/.git" ]; then
      echo "  NOTE: $s exists and is a git repo but package.json doesn't mention mercury — NOT touching it."
    fi
  done
  echo "  (If your clone is elsewhere, delete it manually: rm -rf /path/to/your/mercury)"
fi

# Backup archives in $HOME.
if ls "$HOME"/mercury-*.mbak >/dev/null 2>&1; then
  if confirm "Delete Mercury backup archives (~/mercury-*.mbak) ?" || [ "$DO_RUN" = 0 ]; then
    act "rm ~/mercury-*.mbak" "rm -f \"$HOME\"/mercury-*.mbak 2>/dev/null || true"
  fi
fi

# =============================================================================
# 6. SHELL ENV CHECK  (a lingering export shadows the next install)
# =============================================================================
c_hdr "6. Shell environment check"
_envf=0
if [ -n "${OPENROUTER_API_KEY:-}" ]; then
  echo "  WARNING: OPENROUTER_API_KEY is set in THIS shell. Run: unset OPENROUTER_API_KEY"; _envf=1
fi
for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile" "$HOME/.zprofile"; do
  [ -f "$rc" ] || continue
  if grep -Eq '^[[:space:]]*export[[:space:]]+(OPENROUTER_API_KEY|MERCURY_)' "$rc" 2>/dev/null; then
    echo "  WARNING: $rc exports OPENROUTER_API_KEY or MERCURY_* — remove those lines, then re-source it."; _envf=1
  fi
done
[ "$_envf" = 0 ] && echo "  no lingering OPENROUTER_API_KEY / MERCURY_* exports detected."

# =============================================================================
# 7. VERIFY
# =============================================================================
c_hdr "7. Verification"
if [ "$DO_RUN" = 0 ]; then
  echo "  (dry run — nothing was changed; re-run with --run to apply)"
else
  command -v mercury >/dev/null 2>&1 && echo "  WARNING: 'mercury' still on PATH at $(command -v mercury)" || echo "  OK: mercury command gone."
  if [ -z "$(port_holders)" ]; then echo "  OK: port $PORT free."; else echo "  WARNING: port $PORT still held by $(port_holders)"; fi
  if [ "$KEEP_DATA" = 0 ]; then
    [ -e "${MERCURY_HOME:-$HOME/.mercury}" ] && echo "  WARNING: ${MERCURY_HOME:-$HOME/.mercury} still present" || echo "  OK: ~/.mercury gone."
  fi
  case "$OS" in
    Darwin) ls "$HOME/Library/LaunchAgents"/*mercury*.plist >/dev/null 2>&1 && echo "  WARNING: a launchd plist remains" || echo "  OK: no user launchd plist." ;;
    Linux)  (command -v systemctl >/dev/null 2>&1 && systemctl list-unit-files 2>/dev/null | grep -q '^mercury.service') && echo "  WARNING: systemd unit remains" || echo "  OK: no systemd unit." ;;
  esac
fi
echo
echo "Done."
