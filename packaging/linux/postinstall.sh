#!/bin/sh
# $1: deb "configure" and $2 the old version on an upgrade; rpm 1 on an install, 2 or more on an upgrade.
set -e
if { [ "$1" = configure ] && [ -n "$2" ]; } || { [ "$1" != configure ] && [ "${1:-1}" -gt 1 ] 2>/dev/null; }; then
  echo "Mercury Agent was updated. Restart it if it is running (as a service: systemctl --user restart mercury-agent)."
else
  echo "Mercury Agent is installed. Create your administrator and choose a model with: mercury setup"
fi
