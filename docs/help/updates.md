# Updating Mercury

Mercury can check whether a newer version has been released and, from the Settings panel, update
itself to that version.

## Checking the version

Open **Settings → Updates**. Two checks live there:

- **Check for updates** — asks for the newest released version right now and tells you whether you are
  up to date. Available to any signed-in user.
- **Self-update** (admins only) — shows `Current: X.Y.Z · Latest: A.B.C` and an **Update to vA.B.C**
  button. The button is enabled only when the running version is behind the newest release; when you
  are already current it is greyed out with *You are on the latest version.* When the newest version
  could not be looked up, the button says *Newest version not known* and the reason is shown.

Where the answer comes from depends on the installation: an npm installation asks the
npm registry, because that is where the update is downloaded from; a git checkout asks GitHub; a
package from Homebrew, winget, Scoop, apt, dnf or zypper asks what that package manager offers. The
status is fetched when the Settings panel opens and is kept for about five minutes. **Check for
updates** always asks again, so a release that came out a minute ago is found.

## Running an update

Press **Update to vA.B.C** and confirm. What Mercury does in the background depends on how it was
installed.

**Git checkout** (installed with `install.sh` or `git clone`):

1. Fetches the latest release tag from GitHub.
2. Moves your branch forward to that tag. A branch with commits of its own is never moved: the tag is
   checked out next to it instead, and your branch stays as it was.
3. Installs dependencies (`npm install`).
4. Builds (`npm run build`).
5. Restarts so the new version is the one running.

**Installed with npm** (`npm install -g mercury-agent-jev`, or as a dependency of a project):

1. Copies the update script from the package to `~/.mercury/self-update.sh` and runs that copy, because
   npm replaces the package directory during the update.
2. Installs the release into the same place the running copy lives in:
   `npm install -g --prefix <prefix> mercury-agent-jev@A.B.C` for a global install (on a Mac the prefix
   is usually `/opt/homebrew` or `/usr/local`), or `npm install mercury-agent-jev@A.B.C` in the project
   for a local install. No git and no build step are needed.
3. Checks that the installed package reports version A.B.C.
4. Restarts so the new version is the one running.

**Installed with Homebrew:** the button runs `brew update` and `brew upgrade ms1963/mercury/mercury-agent`, checks the
installed version and restarts Mercury.

**Installed with winget, Scoop, apt, dnf or zypper:** there is no button. These package managers replace Mercury's files
while it is stopped, or need an administrator, so the panel shows the command to run in a terminal.

The panel polls progress and shows each phase (*Fetching… → Switching… → Installing… → Building… →
Restarting… → Update complete*). **The service restarts during the update**, so the Web UI will
briefly disconnect and reconnect (*Mercury is restarting — waiting for it to come back…*); that is
expected. Once the new version answers, the page reloads itself so the browser runs the new UI too.
If you close or reload the page during the update, open Settings again: the running update is picked up
and its progress is shown again. The button cannot start a second update while one is running.

The result is always one of three, and the progress line is coloured to match:

- **Green — restarted.** Mercury is running the new version; the page reloads.
- **Amber — installed but not running yet.** The new version was downloaded and built, but Mercury
  could not be restarted automatically. The message ends with the exact step, for example *Restart
  it: stop the running Mercury (Ctrl+C in the Terminal running 'mercury serve') and start it again, or
  run: launchctl kickstart -k gui/501/com.mercury.agent.*
- **Red — failed.** The message says why and what to do (see Troubleshooting). Failures before the
  code is switched end with *Nothing was changed.*

Only an administrator can trigger an update, and only when a newer version actually exists.

## Updating from the command line — `mercury update`

`mercury update` works out how Mercury was installed and updates it the matching way. It never
restarts a running server — stop and start Mercury (or `systemctl restart mercury`, or
`launchctl kickstart -k gui/$(id -u)/com.mercury.agent`) afterwards to run the new version.

```bash
mercury update                 # newest release (npm) / newest commit on your branch (git checkout)
mercury update --check         # only report whether an update exists; changes nothing
mercury update --dry-run       # print the exact commands without running them
mercury update next            # npm installs: follow the "next" (pre-release) channel
mercury update <version>       # npm installs: install exactly this version (also to go back)
```

**Installed from npm** (`npm install -g mercury-agent-jev`, or as a dependency of a project) —
`mercury update` asks the registry for the newest version (`npm view mercury-agent-jev`) and runs
`npm install -g --prefix <your npm prefix> mercury-agent-jev@<version>` (global install) or
`npm install mercury-agent-jev@<version>` in the project directory (local install). It prints the
command before running it and confirms with *Updated mercury-agent-jev X.Y.Z -> A.B.C*. Your data
directory (`~/.mercury`) is not touched; config migrations run on the next start.

- With no argument it moves to the `latest` channel and never downgrades. If you run something newer
  (for example a pre-release), it says so and does nothing. Name a version to pin or go back.
- A version that is not on the registry is refused with a list of recent versions; an unknown
  channel is refused with the list of channels.
- If npm cannot write to its global prefix (common when Node came from the official installer on a
  Mac), the error shows the same command with `sudo`, or move npm to a user-owned prefix once with
  `npm config set prefix ~/.npm-global` (and put `~/.npm-global/bin` on your `PATH`).
- Running from `npx`? There is nothing to update in place — `npx mercury-agent-jev@latest <command>`
  always runs the newest version; `npm install -g mercury-agent-jev@latest` installs it permanently.
- Windows: the updater calls `npm.cmd` through the shell. If `mercury update` fails on an old npm installation
  on Windows, run `npm install -g mercury-agent-jev@latest` once.
- Every push to `main` runs the install-smoke workflow on GitHub-hosted Linux, macOS and Windows runners:
  fresh `npm install -g` of the packed tarball, `mercury update --check` / `--dry-run`, and (after each npm
  publish) a real `mercury update` from an older release to the newest one.

**Installed with a package manager** — the package manager does the update:

| Installed with | Update | Remove |
|---|---|---|
| Homebrew | `mercury update` | `brew uninstall mercury-agent` |
| winget | `winget upgrade --id ms1963.MercuryAgent` | `winget uninstall --id ms1963.MercuryAgent` |
| Scoop | `scoop update mercury-agent` | `scoop uninstall mercury-agent` |
| apt | `sudo apt update && sudo apt install --only-upgrade mercury-agent` | `sudo apt remove mercury-agent` |
| dnf | `sudo dnf upgrade --refresh mercury-agent` | `sudo dnf remove mercury-agent` |
| zypper | `sudo zypper refresh && sudo zypper update mercury-agent` | `sudo zypper remove mercury-agent` |

With Homebrew `mercury update` runs `brew` for you. With the others it shows the command, because they need an administrator or
must replace files that are in use. `mercury update --check` tells you whether they offer something newer, and `mercury doctor`
shows in its first line how Mercury was installed. A certain version or the `next` channel is available only with npm. Your
settings, keys and memory in `~/.mercury` stay, also when you remove Mercury.

A new release reaches GitHub and npm first and the other package managers a little later. winget comes last, because Microsoft
checks every version.

**Git checkout** (installed with `install.sh` or `git clone`) — `mercury update` updates the code in
place:

1. `git pull --ff-only` in the install directory (fast-forward only — it refuses to proceed if the
   working tree has diverged or has local changes). If the checkout is not on a branch, as older
   versions of the Settings update left it, `mercury update` first switches back to the main branch.
2. `npm install`.
3. `npm run build`.

It prints each command as it runs and finishes with *Updated. Config migrations run automatically on
next start.* `--check` fetches and tells you how many commits your branch is behind. A checkout follows
its branch, so `mercury update <version>` is refused there; use the Settings panel (or
`git checkout v<version>`) to move between tagged releases.

The Settings panel self-update (above) works for git checkouts and for npm installs. If the button of an old
npm install fails with *Could not start the update. internal error; see server logs*, its package has no
update script yet. Update such an install once from a terminal, then restart Mercury:

```bash
mercury update                                  # or: npm install -g mercury-agent-jev@latest
# EACCES? run it once with sudo:  sudo npm install -g mercury-agent-jev@latest
launchctl kickstart -k gui/$(id -u)/com.mercury.agent   # LaunchAgent; or Ctrl+C and start 'mercury serve' again
```

From then on the panel button works. Running from `npx`, the panel says that the npx cache cannot be
updated in place (start `npx mercury-agent-jev@latest serve` instead). On Windows the panel update needs
bash, so it says to use `mercury update` and restart Mercury.

## How the restart works

- **On the VM / Linux under systemd** — Mercury runs under a hardened `mercury` service that cannot
  restart itself directly. Instead the server writes a trigger file that a separate, unsandboxed
  `mercury-update` service watches; that service does the git/npm/build work and runs
  `systemctl restart mercury`. Because it runs outside Mercury's own process group it survives the
  restart, so Mercury comes back automatically on the new version.
- **Not systemd unless systemd runs this server.** On Linux the script restarts the `mercury` systemd unit
  only when that unit is the one running the server being updated (the server's PID is in the unit's
  cgroup, or is its main PID). Any other Mercury, for example an npm install started in a terminal, is
  re-executed directly.
- **On a Mac installed with `scripts/mercury-setup.sh` (LaunchAgent `com.mercury.agent`)** — Mercury
  spawns the update script itself. After building, the script checks that the launchd job is the
  process that asked for the update and runs `launchctl kickstart -k gui/<uid>/com.mercury.agent`;
  launchd starts the new version straight away.
- **On a Mac (or any machine) where you started `mercury serve` in a Terminal** — there is no service
  manager, so the script restarts Mercury itself: it stops the old process (SIGTERM, up to 20 seconds,
  then SIGKILL) and starts the *same command line* again in the background from the same directory.
  Your Terminal returns to the prompt; the new server's output goes to `~/.mercury/logs/mercury-server.log`.
  Stop it later with `pkill -f "bin.js serve"` (or restart it in a Terminal yourself).
- **If no restart is possible** the panel says so in amber with the exact command to run. A restart is
  only reported when one was actually issued.
- **PATH note (macOS).** launchd starts jobs with a bare PATH (`/usr/bin:/bin:/usr/sbin:/sbin`), which
  does not contain Homebrew's `node`/`npm`. The update adds the directory of the running `node` plus
  `/opt/homebrew/bin` and `/usr/local/bin` itself, and `scripts/mercury-setup.sh` writes a `PATH`
  into the LaunchAgent. If you installed the LaunchAgent with an older version, re-run
  `scripts/mercury-setup.sh` once to refresh it.

## Troubleshooting

- *Button stays greyed out* — you are already on the latest version, or the newest version could not be
  looked up. In that case the line next to it names the reason, for example that `registry.npmjs.org`
  or `api.github.com` could not be reached, or that GitHub's hourly limit is used up. Press **Check for
  updates** to try again.
- *Update failed* — the progress line shows the error. The most common causes are a dirty working
  tree, no network, or missing build tooling. Fix the cause and retry; your data in
  `~/.mercury` is untouched by an update. The full command output is in `~/.mercury/logs/self-update.log`,
  the last progress record in `~/.mercury/update-status.json`.
- *"npm not found on PATH" / "node not found on PATH"* — Mercury was started by launchd without a
  usable PATH. Re-run `scripts/mercury-setup.sh` (it writes PATH into the LaunchAgent), or update once
  by hand (below). Nothing was changed.
- *"release tag vA.B.C was not found in this checkout's origin"* — your checkout points at a
  repository that does not carry the release tags. Point it at the release repository and retry:
  `git -C <checkout> remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git`.
  The panel also warns when `origin` is not the release repository. Mercury never falls back to an
  older tag.
- *"Could not start the update. internal error; see server logs"* — an old npm install
  without an update script in its package. Update once from a terminal with `mercury update` and restart
  Mercury (see above). The current version names the real reason when an update cannot be started.
- *"self-update script not found"* — the server could not locate its checkout. Set `MERCURY_REPO_DIR`
  to the checkout and restart Mercury. On an npm install the message reads *this npm install has no
  update script*: update once with `mercury update`.
- *"npm install failed: no write permission for the npm install location (EACCES)"* — the global npm
  prefix belongs to root (common when Node came from the official installer). Run the `sudo npm install
  -g ...` command from the message once in a Terminal and restart Mercury, or move npm to a user-owned
  prefix with `npm config set prefix ~/.npm-global` (and put `~/.npm-global/bin` on your `PATH`).
- *"npm finished, but ... reports version X, not A.B.C"* — npm installed somewhere else than the running
  copy. Run the command from the message by hand and restart Mercury.
- *Updating by hand* (always works):
  `cd <checkout> && git fetch --tags --force origin && git checkout -f vA.B.C && npm install && npm run build`,
  then restart Mercury.
- *Private repo / rate limits* — the version check works unauthenticated, but you can set a GitHub
  token via `MERCURY_GITHUB_TOKEN` (or `GITHUB_TOKEN` / `GH_TOKEN`) to raise the rate limit.
