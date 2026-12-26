# Security

- Passwords are hashed with scrypt; sessions use signed JWTs; API tokens (`mrc_…`) are stored hashed and carry scopes.
- Role-based access control (`admin`, `user`) plus per-user policy overrides.
- Dangerous tools need approval; shell commands are checked against a deny list; file tools are confined to the workspace.
- Tool output from the web/files is marked untrusted; guardrails detect prompt-injection patterns and block risky follow-up actions. The decision layer checks the whole output, error texts included; content rated as an attack, or that could not be checked, is withheld (`/help decisions`).
- Secrets are redacted from logs and the settings API; the audit log is hash-chained.

## Isolated execution (default)

The `terminal`/`process_start` tools and `execute_code` run in a Docker container by default, not on the host:

- Both `tools.terminal.backend` and `tools.executeCode.backend` default to `auto`: Docker when a daemon is reachable
  (probed with a 3-second timeout, result cached). **Without Docker the call is refused** with an error that says how
  to start Docker or how to opt into host execution. Mercury never falls back to the host on its own.
- Shell container: only your per-user workspace is mounted (read-write, at `/workspace`); non-root user, all Linux
  capabilities dropped, `no-new-privileges`, 1 GB memory, 1 CPU, 512 processes. The default bridge network stays on
  so package installs work; the shell deny list and approvals still apply.
- `execute_code` container: no network, read-only root, code mounted read-only, 512 MB memory.
- Images (`tools.terminal.dockerImage`, `tools.executeCode.pythonImage`/`nodeImage`) are pulled once on first use;
  a failed pull returns a clear error.
- `mercury doctor` shows the effective backends and Docker reachability and warns when commands run on the host.
- `mercury setup --execution isolated|host` writes the choice explicitly. To restore the pre-5.14 behaviour (host
  execution): `mercury setup --execution host`, or set `tools.terminal.backend: local` and
  `tools.executeCode.backend: host`.
- Not covered by this default: the opt-in `exec` toolset (`run_python`, `run_shell_script`, `run_application`;
  off by default, every call approval-gated) runs on the host by design, and polyglot tools keep their own
  `tools.polyglotBackend` setting (see the `tools` topic).

## Supply-chain audit — `mercury security audit`

Scans your dependencies for known vulnerabilities via the free [OSV.dev](https://osv.dev) API (no API key):

- `mercury security audit` — human-readable report grouped by source (npm / mcp / plugin).
- `mercury security audit --json` — full machine-readable report.
- Narrowing flags (default = all sources): `--npm`, `--mcp`, `--plugins`.
- `--lockfile <path>` — override the npm lockfile location (default: repo `package-lock.json`).
- Exit codes (CI-usable): `0` clean, `1` vulnerabilities found, `2` could not complete (e.g. OSV unreachable).

Sources audited: npm packages from `package-lock.json`, npm packages behind configured MCP servers, and
installed plugins plus their npm dependencies. Each finding shows the CVE/advisory id, severity and
fixed-in version when OSV provides them, a short summary, and the source it came from.

See docs/SECURITY.md in the repository for the full model.
