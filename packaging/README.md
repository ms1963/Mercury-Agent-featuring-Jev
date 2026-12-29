# Packages for Homebrew, winget, Scoop, apt, dnf and zypper

How people install Mercury is on the [install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/). This file is for
maintainers: what each package is, how it is built, and what to do for a release.

## The packages

| Package manager | System | What it installs | Where it comes from |
|---|---|---|---|
| Homebrew | macOS, Linux | the npm package, with Homebrew's Node.js | `Formula/mercury-agent.rb` in this repository |
| winget | Windows x64 | the zip of the GitHub release | `microsoft/winget-pkgs`, copied from `packaging/winget/` |
| Scoop | Windows x64 | the same zip | `bucket/mercury-agent.json` in this repository |
| apt | Debian 12, Ubuntu 22.04 and newer | the deb package | `apt/` on GitHub Pages |
| dnf, zypper | Fedora, RHEL 9 family, openSUSE | the rpm package | `rpm/` on GitHub Pages |

Everything is made from the published npm package `mercury-agent-jev`, so all packages contain the same Mercury. The Windows zip and
the Linux packages also contain Node.js; `NODE_VERSION` in `linux/build.sh` and `$NodeVersion` in `windows/build.ps1` must name the
same version. The package is called `mercury-agent`, the command `mercury`.

Each package writes which one it is into `install-channel.json` next to the program. `packages/core/src/install-channel.ts` reads it, so
that `mercury update`, `mercury doctor` and Settings, Updates name the right command. Homebrew is recognised by its folder.

## Files

| Path | Purpose |
|---|---|
| `homebrew/ci-test.sh` | installs, tests, updates and removes the formula with a real Homebrew |
| `windows/build.ps1` | builds the zip; `MercuryLauncher.cs` becomes `mercury.exe`, which starts the Node.js in the zip |
| `windows/ci-test.ps1` | installs, upgrades and removes the zip with the real winget and Scoop |
| `linux/build.sh` | builds and signs the deb and rpm packages for x86-64 and ARM64 with nfpm |
| `linux/build-repo.sh` | makes the signed apt and rpm repositories together with the install page |
| `linux/ci-test.sh` | installs from those repositories in Debian, Ubuntu, Fedora, Rocky Linux and openSUSE containers |
| `site/` | the install page |
| `winget/` | the winget manifests of the current release |

`.github/workflows/packages.yml` runs all of this. A push to `main` only builds and tests. After **Publish to npm** of a release tag it also
attaches the zip, deb and rpm files with their checksums to the GitHub release and puts the repositories and the install page on GitHub
Pages. `.github/workflows/packages-public.yml` then installs from the public addresses.

## For a release

1. Tag, GitHub release and npm as described in [CONTRIBUTING.md](../CONTRIBUTING.md). The GitHub release must exist before the
   workflow **Packages** reaches its job "attach to the GitHub release"; if it was missing, run that job again.
2. When **Packages** is green: `node scripts/package-manifests.mjs X.Y.Z`. It checks the published files against the checksums of npm and
   GitHub and writes the formula, the Scoop manifest and the winget manifests. Commit the three and push. **Packages (public check)** starts
   by itself.
3. Copy `packaging/winget/*.yaml` to `manifests/m/ms1963/MercuryAgent/X.Y.Z/` in a fork of
   [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) and open a pull request. Microsoft checks it, which can take days for a
   new package.

Between steps 1 and 2 Homebrew and Scoop still offer the release before. That is intended: they never point at a file that is not there.

## Signing key

The apt and rpm repositories are signed with the OpenPGP key `6900 1F03 AE82 243D 5526 3D05 80F3 2C64 52C3 CB62`. Its public part is
`site/mercury-agent.asc`. The private part is the repository secret `PACKAGE_SIGNING_KEY` and a copy that the maintainer keeps outside the
repository. Without it no update can reach people who installed with apt, dnf or zypper, because their system trusts only this key.

The Windows files are not signed. Windows may therefore ask once whether to trust them.

## Try it locally

```bash
npm run build && node scripts/npm-stage.mjs --pack
packaging/linux/build.sh mercury-agent-jev-X.Y.Z.tgz out          # about three minutes; unsigned without RPM_SIGNING_KEY
```

`build-repo.sh` and `ci-test.sh` need Docker and a signing key in `PACKAGE_SIGNING_KEY`; any key made for the test will do together with its
public part in the site folder.
