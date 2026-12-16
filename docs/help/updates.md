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
briefly disconnect and reconnect; that is expected. After it completes, the version line refreshes to
the new version.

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
- **On a Mac (or anywhere Mercury was started directly, not via a service manager)** — Mercury spawns
  the update script itself. It downloads and builds the new version, then tries a best-effort restart.
  If it cannot restart the process automatically, **the new version is installed but you must restart
  Mercury manually** (stop it and start it again) to run it. The UI notes this.

## Troubleshooting

- *Button stays greyed out* — you are already on the latest version, or the GitHub check could not
  run (offline / rate-limited). Try **Check for updates** again later.
- *Update failed* — the progress line shows the error. The most common causes are a dirty working
  tree, no network, or missing build tooling. Fix the cause and retry; your data in
  `~/.mercury` is untouched by an update.
- *Private repo / rate limits* — the version check works unauthenticated, but you can set a GitHub
  token via `MERCURY_GITHUB_TOKEN` (or `GITHUB_TOKEN` / `GH_TOKEN`) to raise the rate limit.
