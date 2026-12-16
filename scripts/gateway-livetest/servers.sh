#!/usr/bin/env bash
# Start / stop the local protocol servers used by the gateway live-test harness.
#   ./servers.sh up     ngircd (apt) + Conduit (Matrix) + GreenMail (SMTP/IMAP)
#   ./servers.sh down   remove the containers and stop ngircd
# Mailbox passwords come from GW_MAIL_BOT_PASS / GW_MAIL_USER_PASS (never hard-coded).
set -euo pipefail
DATA="${GW_DATA:-$HOME/gwtest-data}"

up() {
  : "${GW_MAIL_BOT_PASS:?set GW_MAIL_BOT_PASS}" "${GW_MAIL_USER_PASS:?set GW_MAIL_USER_PASS}"
  mkdir -p "$DATA/conduit"
  if ! command -v ngircd >/dev/null; then sudo apt-get install -y ngircd; fi
  sudo systemctl enable --now ngircd
  docker run -d --name gw-conduit -p 127.0.0.1:6167:6167 \
    -e CONDUIT_SERVER_NAME=localhost -e CONDUIT_DATABASE_PATH=/var/lib/matrix-conduit/ \
    -e CONDUIT_DATABASE_BACKEND=rocksdb -e CONDUIT_PORT=6167 -e CONDUIT_ADDRESS=0.0.0.0 \
    -e CONDUIT_ALLOW_REGISTRATION=true -e CONDUIT_ALLOW_FEDERATION=false \
    -e CONDUIT_MAX_REQUEST_SIZE=20000000 -e CONDUIT_TRUSTED_SERVERS='[]' -e CONDUIT_CONFIG='' \
    -e CONDUIT_YES_I_AM_VERY_VERY_SURE_I_WANT_AN_OPEN_REGISTRATION_SERVER_PRONE_TO_ABUSE=true \
    -v "$DATA/conduit":/var/lib/matrix-conduit/ matrixconduit/matrix-conduit:latest
  docker run -d --name gw-greenmail -p 127.0.0.1:3025:3025 -p 127.0.0.1:3143:3143 \
    -e GREENMAIL_OPTS="-Dgreenmail.setup.test.smtp -Dgreenmail.setup.test.imap -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=mercury:${GW_MAIL_BOT_PASS}@local.test,alice:${GW_MAIL_USER_PASS}@local.test -Dgreenmail.auth.disabled=false" \
    greenmail/standalone:2.1.2
  echo "servers up: IRC 6667, Matrix 127.0.0.1:6167, SMTP 127.0.0.1:3025, IMAP 127.0.0.1:3143"
}

down() {
  docker rm -f gw-conduit gw-greenmail >/dev/null 2>&1 || true
  sudo systemctl disable --now ngircd >/dev/null 2>&1 || true
  echo "servers removed (Matrix data kept in $DATA/conduit)"
}

case "${1:-}" in
  up) up ;;
  down) down ;;
  *) echo "usage: $0 up|down" >&2; exit 2 ;;
esac
