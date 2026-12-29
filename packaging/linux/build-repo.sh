#!/usr/bin/env bash
# Build the signed package repositories for apt, dnf and zypper:
#   PACKAGE_SIGNING_KEY="$(cat signing-key.asc)" packaging/linux/build-repo.sh <folder with .deb and .rpm files> <site folder>
#
# Writes <site>/apt, <site>/rpm and <site>/latest.json, and copies the install page and the public key
# (packaging/site) next to them. The rpm files must already be signed (build.sh, RPM_SIGNING_KEY).
# SITE_URL=<address> changes the address written into mercury-agent.repo (default: the GitHub Pages address).
# Needs apt-utils, createrepo-c, gnupg and dpkg.
set -euo pipefail
PACKAGES="$(realpath "$1")"
mkdir -p "$2"
SITE="$(realpath "$2")"
HERE="$(cd "$(dirname "$0")" && pwd)"
URL="${SITE_URL:-https://ms1963.github.io/Mercury-Agent-featuring-Jev}"
umask 022
: "${PACKAGE_SIGNING_KEY:?PACKAGE_SIGNING_KEY is not set}"

GNUPGHOME="$(mktemp -d)"
export GNUPGHOME
trap 'gpgconf --kill all; rm -rf "$GNUPGHOME"' EXIT
gpg --batch --quiet --import <<< "$PACKAGE_SIGNING_KEY"
unset PACKAGE_SIGNING_KEY
fingerprint() { awk -F: '$1 == "fpr" { print $10; exit }'; }
KEY="$(gpg --batch --with-colons --list-secret-keys | fingerprint)"
if [ "$KEY" != "$(gpg --batch --with-colons --show-keys "$HERE/../site/mercury-agent.asc" | fingerprint)" ]; then
  echo "the signing key does not belong to packaging/site/mercury-agent.asc" >&2
  exit 1
fi
sign() { gpg --batch --yes --local-user "$KEY" --digest-algo SHA512 "$@"; }

rm -rf "$SITE/apt" "$SITE/rpm"
cp -R "$HERE/../site/." "$SITE/"

echo "==> apt repository"
mkdir -p "$SITE/apt/pool/main"
cp "$PACKAGES"/*.deb "$SITE/apt/pool/main/"
cd "$SITE/apt"
for arch in amd64 arm64; do
  dir="dists/stable/main/binary-$arch"
  mkdir -p "$dir"
  dpkg-scanpackages --arch "$arch" pool/main > "$dir/Packages"
  gzip -9nk "$dir/Packages"
done
apt-ftparchive \
  -o APT::FTPArchive::Release::Origin="Mercury Agent" -o APT::FTPArchive::Release::Label="Mercury Agent" \
  -o APT::FTPArchive::Release::Suite=stable -o APT::FTPArchive::Release::Codename=stable \
  -o APT::FTPArchive::Release::Architectures="amd64 arm64" -o APT::FTPArchive::Release::Components=main \
  release dists/stable > "$GNUPGHOME/Release"
mv "$GNUPGHOME/Release" dists/stable/Release
sign --clearsign --output dists/stable/InRelease dists/stable/Release
sign --armor --detach-sign --output dists/stable/Release.gpg dists/stable/Release

echo "==> rpm repository"
mkdir -p "$SITE/rpm"
cp "$PACKAGES"/*.rpm "$SITE/rpm/"
createrepo_c --quiet --general-compress-type=gz "$SITE/rpm"
sign --armor --detach-sign --output "$SITE/rpm/repodata/repomd.xml.asc" "$SITE/rpm/repodata/repomd.xml"
cp "$HERE/../site/mercury-agent.asc" "$SITE/rpm/repodata/repomd.xml.key" # zypper offers this key by itself
cat > "$SITE/rpm/mercury-agent.repo" <<REPO
[mercury-agent]
name=Mercury Agent
baseurl=$URL/rpm
enabled=1
type=rpm-md
gpgcheck=1
repo_gpgcheck=1
gpgkey=$URL/mercury-agent.asc
REPO

version="$(dpkg-deb -f "$(find "$PACKAGES" -name '*.deb' | sort | head -1)" Version)"
printf '{"version":"%s"}\n' "${version%-*}" > "$SITE/latest.json"
echo "Mercury Agent ${version%-*} for apt, dnf and zypper is in $SITE"
