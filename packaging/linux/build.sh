#!/usr/bin/env bash
# Build the deb and rpm packages of Mercury Agent:
#   packaging/linux/build.sh <npm package .tgz> <output folder> [amd64|arm64 ...]     (default: both)
#
# The packages contain the npm package with its dependencies (JavaScript only, the same for every processor) and
# the official Node.js for the processor. Needs Node.js 22.5 or newer and network access.
# RPM_SIGNING_KEY=<file with the private OpenPGP key> signs the rpm packages.
set -euo pipefail
NODE_VERSION=26.15.1
NFPM_VERSION=2.49.2
NFPM_SHA256_x86_64=494554fc9105c0bcea5c5e8e6cb9b4ac155ff5b22f27501c9e9e8d8803ca1c15
NFPM_SHA256_aarch64=c8fbda66464c76d0dff238ac6edbca5d818c14b333a10611f7dd9a492b7cefde

TGZ="$(realpath "$1")"
mkdir -p "$2"
OUT="$(realpath "$2")"
shift 2
[ $# -gt 0 ] || set -- amd64 arm64
cd "$(dirname "$0")/../.."
umask 022
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

# download <address> <file> <sha256>
download() {
  curl -fsSL --retry 3 -o "$2" "$1"
  echo "$3  $2" | sha256sum -c --quiet
}

machine="$(uname -m)"
case "$machine" in x86_64) nfpm_arch=x86_64 ;; aarch64) nfpm_arch=arm64 ;; *) echo "cannot build on $machine" >&2; exit 1 ;; esac
sum="NFPM_SHA256_$machine"
download "https://github.com/goreleaser/nfpm/releases/download/v$NFPM_VERSION/nfpm_${NFPM_VERSION}_Linux_$nfpm_arch.tar.gz" "$WORK/nfpm.tar.gz" "${!sum}"
tar -xzf "$WORK/nfpm.tar.gz" -C "$WORK" nfpm

echo "==> Mercury with its dependencies"
tar -xzf "$TGZ" -C "$WORK"
mv "$WORK/package" "$WORK/app"
(cd "$WORK/app" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock --loglevel=error)
if find "$WORK/app" -name '*.node' | grep .; then echo "a dependency contains compiled code; the packages need one build for each processor" >&2; exit 1; fi
MERCURY_VERSION="$(node -p "require('$WORK/app/package.json').version")"

mkdir -p "$WORK/completions"
export MERCURY_HOME="$WORK/home"
node "$WORK/app/bin/mercury.js" completion bash > "$WORK/completions/mercury.bash"
node "$WORK/app/bin/mercury.js" completion zsh > "$WORK/completions/_mercury"
node "$WORK/app/bin/mercury.js" completion fish > "$WORK/completions/mercury.fish"
{ echo "Mercury Agent, https://github.com/ms1963/Mercury-Agent-featuring-Jev"; echo; cat LICENSE
  echo; echo "The package also contains Node.js (/usr/lib/mercury-agent/node/LICENSE) and JavaScript packages,"
  echo "whose licences are in their folders below /usr/lib/mercury-agent/app/node_modules."; } > "$WORK/copyright"

curl -fsSL --retry 3 -o "$WORK/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
for arch in "$@"; do
  case "$arch" in amd64) node_arch=x64 ;; arm64) node_arch=arm64 ;; *) echo "unknown processor: $arch" >&2; exit 1 ;; esac
  dist="node-v$NODE_VERSION-linux-$node_arch"
  echo "==> $arch with Node.js $NODE_VERSION"
  download "https://nodejs.org/dist/v$NODE_VERSION/$dist.tar.xz" "$WORK/$dist.tar.xz" "$(awk -v f="$dist.tar.xz" '$2 == f { print $1 }' "$WORK/SHASUMS256.txt")"
  rm -rf "$WORK/stage"
  mkdir -p "$WORK/stage/lib/node"
  tar -xJf "$WORK/$dist.tar.xz" -C "$WORK/stage/lib/node" --strip-components=1 --no-same-owner \
    "$dist/bin" "$dist/lib" "$dist/LICENSE"
  cp -R "$WORK/completions" "$WORK/copyright" "$WORK/stage/"
  for format in deb rpm; do
    rm -rf "$WORK/stage/lib/app"
    cp -R "$WORK/app" "$WORK/stage/lib/app"
    echo "{\"channel\":\"$format\"}" > "$WORK/stage/lib/app/install-channel.json"
    chmod -R u+rwX,go+rX,go-w "$WORK/stage"
    zsh=/usr/share/zsh/vendor-completions
    [ "$format" = deb ] || zsh=/usr/share/zsh/site-functions
    cp packaging/linux/nfpm.yaml "$WORK/nfpm.yaml"
    if [ "$format" = rpm ] && [ -n "${RPM_SIGNING_KEY:-}" ]; then printf '  signature:\n    key_file: %s\n' "$RPM_SIGNING_KEY" >> "$WORK/nfpm.yaml"; fi
    NFPM_ARCH="$arch" MERCURY_VERSION="$MERCURY_VERSION" STAGE="$WORK/stage" ZSH_COMPLETIONS="$zsh" \
      "$WORK/nfpm" package --config "$WORK/nfpm.yaml" --packager "$format" --target "$OUT/"
  done
done
ls -l "$OUT"
