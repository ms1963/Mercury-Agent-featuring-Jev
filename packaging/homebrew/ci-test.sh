#!/usr/bin/env bash
# Real Homebrew commands on macOS and Linux, used by the workflow "Packages":
#   packaging/homebrew/ci-test.sh <npm package .tgz of this build>
#
# 1. taps a copy of Formula/ whose formula points at the local package and installs it,
# 2. brew test, brew style, brew audit --strict,
# 3. a second build of the same package with a higher version: mercury update runs the Homebrew upgrade,
# 4. brew uninstall: the command is gone, the data in ~/.mercury stays.
set -euo pipefail
TGZ="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1 HOMEBREW_NO_ENV_HINTS=1 HOMEBREW_NO_ANALYTICS=1
FORMULA=ms1963/mercury/mercury-agent
step() { echo; echo "==> $*"; }
fail() { echo "FAILED: $*" >&2; exit 1; }
commit() { git -C "$1" -c user.name=ci -c user.email=ci@example.invalid commit -qam "$2"; }
WORK="$(mktemp -d)"
VERSION="$(tar -xzOf "$TGZ" package/package.json | sed -n 's/^  "version": "\(.*\)",$/\1/p')"

step "$(brew --version | head -1), prefix $(brew --prefix), Mercury $VERSION"
SRC="$WORK/tap"
mkdir -p "$SRC"
cp -R "$REPO/Formula" "$SRC/"
git -C "$SRC" init -q
git -C "$SRC" add Formula
git -C "$SRC" -c user.name=ci -c user.email=ci@example.invalid commit -qm "committed formula"
brew untap ms1963/mercury >/dev/null 2>&1 || true
brew tap ms1963/mercury "$SRC"

step "brew install (local package)"
brew install node
export PATH="$(brew --prefix)/bin:$PATH"
node "$REPO/scripts/package-manifests.mjs" "$VERSION" --only formula --tgz "$TGZ" --tgz-url "file://$TGZ" --formula "$SRC/Formula/mercury-agent.rb"
commit "$SRC" "mercury-agent $VERSION"
git -C "$(brew --repository ms1963/mercury)" pull -q
brew install "$FORMULA"
test "$(mercury --version)" = "mercury $VERSION" || fail "wrong version: $(mercury --version)"

step "brew test, style, audit"
brew test "$FORMULA"
brew style "$FORMULA"
brew audit --strict "$FORMULA"

step "mercury update runs Homebrew"
export MERCURY_HOME="$WORK/home"
NEXT="${VERSION%.*}.$(( ${VERSION##*.} + 1 ))"
mkdir "$WORK/next"
tar -xzf "$TGZ" -C "$WORK/next"
(cd "$WORK/next/package" && find . -name package.json -not -path '*/dist/*' -exec sed -i.bak "s/\"version\": \"$VERSION\"/\"version\": \"$NEXT\"/" {} + && find . -name '*.bak' -delete)
tar -czf "$WORK/mercury-agent-jev-$NEXT.tgz" -C "$WORK/next" package
node "$REPO/scripts/package-manifests.mjs" "$NEXT" --only formula --tgz "$WORK/mercury-agent-jev-$NEXT.tgz" --tgz-url "file://$WORK/mercury-agent-jev-$NEXT.tgz" --formula "$SRC/Formula/mercury-agent.rb"
commit "$SRC" "mercury-agent $NEXT"
mercury update --check || true
env -u HOMEBREW_NO_AUTO_UPDATE mercury update
test "$(mercury --version)" = "mercury $NEXT" || fail "still $(mercury --version) after mercury update"

step "brew uninstall keeps the data"
mkdir -p "$HOME/.mercury"
touch "$HOME/.mercury/ci-keep"
brew uninstall --force mercury-agent # both versions, because this test switches the automatic cleanup off
brew untap ms1963/mercury
hash -r
if command -v mercury >/dev/null; then fail "mercury is still on the PATH"; fi
test -f "$HOME/.mercury/ci-keep" || fail "the data folder is gone"
rm "$HOME/.mercury/ci-keep"
rm -rf "$WORK"
echo; echo "HOMEBREW TEST PASSED"
