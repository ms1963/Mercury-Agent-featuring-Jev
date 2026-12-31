# Contributing to Mercury

Thanks for your interest in improving Mercury! This guide covers how to build, test and submit
changes.

## Prerequisites

- **Node.js ≥ 22.5** (Mercury uses the built-in `node:sqlite`). Check with `node -v`.
- npm (ships with Node).

## Getting started

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury
cd mercury
npm install
npm run build      # tsc project references across all packages
npm test           # vitest, runs offline
```

Mercury is a monorepo of seven packages under `packages/` (`core`, `tools`, `mcp`, `gateway`,
`runtime`, `server`, `cli`). See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the layout and
[docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md) for extension points (tools, providers, patterns, adapters,
plugins).

## Development workflow

1. **Fork** the repository and create a topic branch from `main`:
   ```bash
   git checkout -b feat/short-description
   ```
2. Make your change with the **smallest diff** that does the job. Match the surrounding code style;
   don't reformat untouched code.
3. Keep the build and tests green:
   ```bash
   npm run build
   npm test            # the full offline suite; every test passes
   npx eslint .
   ```
4. **Add or update tests** for any behavior you change. The suite runs offline against a
   deterministic mock provider (enabled only under `MERCURY_ENABLE_MOCK=1`, which the test harness
   sets automatically). Production code must never enable the mock outside tests.
5. Update docs when you change user-facing behavior (`README.md`, the relevant file under `docs/`,
   and `STATUS.md` if a subsystem's tested status changes). Documents describe the **current** release:
   write what Mercury does, not since which version it does it. What changed when belongs in
   `CHANGELOG.md` and `docs/CHANGELOG_DETAILS.md`, the only two documents that may name older versions.
   `tests/docs-current-version.test.ts` enforces this.

## Commit messages

Use short, imperative, type-prefixed subjects — e.g. `feat: add X`, `fix: handle Y`, `docs: …`,
`test: …`, `refactor: …`, `chore: …`. Explain the *why* in the body when it isn't obvious.

## Pull requests

- Describe what changed and why; link any related issue.
- Confirm `npm run build`, `npm test` and `npx eslint .` all pass.
- Keep PRs focused — one logical change per PR.
- Note explicitly if anything was **not** tested against real external services (LLM APIs, chat
  platforms, STT/TTS). Mercury's docs are deliberately honest about tested-vs-untested status.

## Where to start

- Issues labelled [`good first issue`](https://github.com/ms1963/Mercury-Agent-featuring-Jev/labels/good%20first%20issue)
  are small and self-contained.
- Issues labelled [`help wanted`](https://github.com/ms1963/Mercury-Agent-featuring-Jev/labels/help%20wanted)
  include live tests of gateway adapters. Webhook, email, IRC, Matrix and Telegram are verified live;
  Discord, Slack and the rest are not. `scripts/gateway-livetest/` has local test
  servers (ngIRCd, Conduit, GreenMail) and a driver script; to test a hosted chat service, use the
  "Gateway live test" issue template and report what you saw.
- `npm run npm:stage` builds the npm package into `.npm-stage/` (dry run); add `-- --pack` to write
  the `.tgz` and test it with `npm install -g ./mercury-agent-jev-<version>.tgz`.

## Releases (maintainers)

1. Bump the version in the root and all seven `packages/*/package.json` (plus the internal `@mercury/*`
   ranges and the workspace entries in `package-lock.json`), the cache tokens in
   `packages/server/public/index.html`, and the version pointers checked by
   `tests/docs-version-pointers.test.ts`. `npx vitest run tests/docs-current-version.test.ts` then lists
   every document that still names the previous version. Add the entry in `CHANGELOG.md` and the details
   in `docs/CHANGELOG_DETAILS.md`, and rebuild the two cheat sheet PDFs from their HTML files.
2. Commit, then push an annotated tag `vX.Y.Z` that matches the version.
3. The tag starts the GitHub Actions workflow **Publish to npm** (`.github/workflows/npm-publish.yml`). It
   refuses a tag that does not match `package.json`, skips a version that is already on the registry,
   builds, lints, runs the release tests, stages the package with `scripts/npm-stage.mjs` and runs
   `npm publish --provenance` (dist-tag `latest`, or `next` for a pre-release such as `6.3.0-rc.1`). It
   needs the repository secret `NPM_TOKEN`: an npm automation or granular access token with publish
   rights (and 2FA bypass) for `mercury-agent-jev`. Update the secret whenever the token is rotated.
   A failed run can be repeated from the Actions tab (*Run workflow*, with the tag).
4. Create the GitHub release for the tag right away and attach the `.tgz` from `npm run npm:stage -- --pack`.
5. When npm has the version, the workflow **Packages** (`.github/workflows/packages.yml`) starts by itself. It builds the Windows zip and
   the deb and rpm packages from the npm package, installs them with the real package managers, attaches them to the GitHub release and
   publishes the apt and rpm repositories and the install page. It needs the secret `PACKAGE_SIGNING_KEY`. By hand: *Run workflow*,
   with the tag.
6. When it is green, run `node scripts/package-manifests.mjs X.Y.Z`, commit `Formula/`, `bucket/` and `packaging/winget/`, and push. This
   releases the version for Homebrew and Scoop. Then open the pull request for winget. The details are in
   [packaging/README.md](packaging/README.md).
7. Manual fallback when Actions is unavailable: `node scripts/npm-stage.mjs`, then
   `npm publish --access public` inside `.npm-stage/` with an npm token in a temporary `.npmrc`.

## Reporting bugs and requesting features

Use the issue templates: **Bug report**, **Feature request** or **Gateway live test**. Include the
expected vs actual behavior, steps to reproduce, and your environment (`mercury version`, `node -v`,
OS). For security issues, follow [SECURITY.md](SECURITY.md) instead of filing a public issue.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By participating you agree to
uphold it.

## License

By contributing, you agree that your contributions are licensed under the project's
[MIT License](LICENSE).
