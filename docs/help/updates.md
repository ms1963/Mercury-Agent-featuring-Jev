# Updating Mercury

Mercury can check whether a newer version has been released and, from the Settings panel, update
itself to that version.

## Checking the version

Open **Settings → Updates**. Two checks live there:

- **Check for updates** — asks GitHub for the latest released version and tells you whether you are
  up to date. Available to any signed-in user.
- **Self-update** (admins only) — shows `Current: X.Y.Z · Latest: A.B.C` and an **Update to vA.B.C**
  button. The button is enabled only when the running version is behind the latest GitHub release;
  when you are already current it is greyed out with *You are on the latest version.*

The version status is fetched automatically when the Settings panel opens and is cached for about
five minutes, so repeated opens do not hammer the GitHub API.

## Running an update

Press **Update to vA.B.C** and confirm. Mercury then, in the background:

1. Fetches the latest release tag from GitHub.
2. Checks out that tag.
3. Installs dependencies (`npm install`).
4. Builds (`npm run build`).
5. Restarts so the new version is the one running.

The panel polls progress and shows each phase (*Fetching… → Switching… → Installing… → Building… →
Restarting… → Update complete*). **The service restarts during the update**, so the Web UI will
briefly disconnect and reconnect (*Mercury is restarting — waiting for it to come back…*); that is
expected. Once the new version answers, the page reloads itself so the browser runs the new UI too.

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

If you run Mercury from a git checkout and prefer the terminal, `mercury update` updates the code in
place:

1. `git pull --ff-only` in the install directory (fast-forward only — it refuses to proceed if the
   working tree has diverged or has local changes).
2. `npm install`.
3. `npm run build`.

```bash
mercury update
```

It prints each command as it runs and finishes with *Updated. Config migrations run automatically on
next start.* Unlike the Settings panel self-update, **`mercury update` does not restart a running
server** — stop and start Mercury (or `systemctl restart mercury`) afterwards to run the new version.
It also pulls the latest commit on your current branch rather than checking out a specific release tag,
so use it when you track `main`; use the Settings panel to move between tagged releases.

## How the restart works

- **On the VM / Linux under systemd** — Mercury runs under a hardened `mercury` service that cannot
  restart itself directly. Instead the server writes a trigger file that a separate, unsandboxed
  `mercury-update` service watches; that service does the git/npm/build work and runs
  `systemctl restart mercury`. Because it runs outside Mercury's own process group it survives the
  restart, so Mercury comes back automatically on the new version.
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
  `/opt/homebrew/bin` and `/usr/local/bin` itself, and `scripts/mercury-setup.sh` now writes a `PATH`
  into the LaunchAgent. If you installed the LaunchAgent with an older version, re-run
  `scripts/mercury-setup.sh` once to refresh it.

## Troubleshooting

- *Button stays greyed out* — you are already on the latest version, or the GitHub check could not
  run (offline / rate-limited). Try **Check for updates** again later.
- *Update failed* — the progress line shows the error. The most common causes are a dirty working
  tree, no network, or missing build tooling. Fix the cause and retry; your data in
  `~/.mercury` is untouched by an update. The full command output is in `~/.mercury/logs/self-update.log`.
- *"npm not found on PATH" / "node not found on PATH"* — Mercury was started by launchd without a
  usable PATH. Re-run `scripts/mercury-setup.sh` (it writes PATH into the LaunchAgent), or update once
  by hand (below). Nothing was changed.
- *"release tag vA.B.C was not found in this checkout's origin"* — your checkout points at a
  repository that does not carry the release tags. Point it at the release repository and retry:
  `git -C <checkout> remote set-url origin https://github.com/ms1963/Mercury-Agent-featuring-Jev.git`.
  The panel also warns when `origin` is not the release repository. Mercury never falls back to an
  older tag.
- *"self-update script not found"* — the server could not locate its checkout. Set `MERCURY_REPO_DIR`
  to the checkout and restart Mercury.
- *Updating by hand* (always works):
  `cd <checkout> && git fetch --tags --force origin && git checkout -f vA.B.C && npm install && npm run build`,
  then restart Mercury.
- *Private repo / rate limits* — the version check works unauthenticated, but you can set a GitHub
  token via `MERCURY_GITHUB_TOKEN` (or `GITHUB_TOKEN` / `GH_TOKEN`) to raise the rate limit.
