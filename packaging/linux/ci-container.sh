#!/usr/bin/env bash
# Runs as root in a fresh container (ci-test.sh): install, use, update hint, remove.
set -euo pipefail
fail() { echo "FAILED: $*" >&2; exit 1; }
sudo() { "$@"; } # the documented commands, without sudo in the container

if command -v apt-get >/dev/null; then
  manager=apt
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get install -yqq curl ca-certificates >/dev/null
  sudo install -d -m 0755 /etc/apt/keyrings
  sudo curl -fsSL -o /etc/apt/keyrings/mercury-agent.asc "$URL/mercury-agent.asc"
  echo "deb [signed-by=/etc/apt/keyrings/mercury-agent.asc] $URL/apt stable main" | sudo tee /etc/apt/sources.list.d/mercury-agent.list
  sudo apt-get update
  sudo apt-get install -y mercury-agent
elif command -v zypper >/dev/null; then
  manager=zypper
  sudo zypper addrepo "$URL/rpm/mercury-agent.repo"
  sudo zypper --non-interactive --gpg-auto-import-keys refresh mercury-agent
  sudo zypper --non-interactive install mercury-agent
else
  manager=dnf
  sudo curl -fsSL -o /etc/yum.repos.d/mercury-agent.repo "$URL/rpm/mercury-agent.repo"
  sudo dnf install -y mercury-agent
fi

# A minimal image may lack these two; they are for the test, not for Mercury.
for need in useradd:shadow su:util-linux; do
  command -v "${need%:*}" >/dev/null && continue
  package="${need#*:}"
  if [ "$manager" = dnf ]; then dnf install -y "${package/shadow/shadow-utils}" >/dev/null; else zypper --non-interactive install "$package" >/dev/null; fi
done
useradd -m tester
as_user() { su tester -c "cd; $1"; }

[ "$(as_user 'mercury --version')" = "mercury $VERSION" ] || fail "wrong version: $(as_user 'mercury --version')"
as_user 'mercury setup --username tester --password ci-test-123 --provider ollama --model ollama/llama3.1 --execution isolated' >/dev/null
as_user 'mercury doctor' > /tmp/doctor || true
grep "installed with: $manager" /tmp/doctor || fail "doctor does not name $manager: $(head -3 /tmp/doctor)"
as_user 'mercury update' > /tmp/update
grep "mercury-agent" /tmp/update || fail "mercury update shows no command"
as_user 'PATH=$PATH:/usr/lib/mercury-agent/node/bin npx --version' >/dev/null || fail "npx does not start"

as_user 'mercury serve --host 127.0.0.1 --port 3999 > serve.log 2>&1 & echo $! > pid'
for _ in $(seq 40); do curl -fsS http://127.0.0.1:3999/health > /tmp/health 2>/dev/null && break; sleep 0.5; done
grep "\"version\":\"$VERSION\"" /tmp/health || fail "the server does not answer: $(cat ~tester/serve.log)"
curl -fsS http://127.0.0.1:3999/ | grep -q '<title>' || fail "no web interface"
kill "$(cat ~tester/pid)"

test -f /usr/lib/systemd/user/mercury-agent.service || fail "no service file"
test -f /usr/share/bash-completion/completions/mercury || fail "no completions"
case "$manager" in
  apt) apt-get remove -y mercury-agent >/dev/null ;;
  zypper) zypper --non-interactive remove mercury-agent >/dev/null ;;
  dnf) dnf remove -y mercury-agent >/dev/null ;;
esac
! test -e /usr/lib/mercury-agent || fail "files are left after removal: $(find /usr/lib/mercury-agent | head)"
test -d ~tester/.mercury || fail "the user's data is gone"
echo "OK: $manager, Mercury $VERSION"
