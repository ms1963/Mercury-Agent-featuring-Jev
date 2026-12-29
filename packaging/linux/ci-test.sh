#!/usr/bin/env bash
# Install Mercury from the finished package repositories in fresh containers, with the documented commands:
#   packaging/linux/ci-test.sh <site folder of build-repo.sh> [image ...]
# The site must be built with SITE_URL=http://172.17.0.1:8899 (this script serves it there), or set
# SITE_URL to the address of a published site and pass "-" as the folder.
set -euo pipefail
SITE="$1"
shift
HERE="$(cd "$(dirname "$0")" && pwd)"
URL="${SITE_URL:-http://172.17.0.1:8899}"
[ $# -gt 0 ] || set -- debian:12 debian:13 ubuntu:22.04 ubuntu:24.04 fedora:latest rockylinux/rockylinux:9 opensuse/leap:15.6
if [ "$SITE" != - ]; then
  python3 -m http.server 8899 --bind 172.17.0.1 --directory "$SITE" >/dev/null 2>&1 &
  server=$!
  trap 'kill $server' EXIT
  sleep 1
fi
VERSION="$(curl -fsS "$URL/latest.json" | sed 's/.*"version":"\([^"]*\)".*/\1/')"
for image in "$@"; do
  echo
  echo "==================== $image"
  docker run --rm -e URL="$URL" -e VERSION="$VERSION" -v "$HERE/ci-container.sh:/ci-container.sh:ro" "$image" bash /ci-container.sh
done
echo
echo "LINUX PACKAGE TEST PASSED: $*"
