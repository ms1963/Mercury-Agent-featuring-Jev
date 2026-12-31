# Accounts & tokens

Mercury has per-user accounts with roles, plus API tokens for programmatic and MCP access.

## Users & roles

- The **first** registered user becomes **admin**. Further self-registration can be disabled with
  `auth.allowRegistration: false` (admins can still add users).
- Roles: **admin** (full access, including the admin-only panels) and **user** (workspace features).
  Access to each web panel is role-gated; admin-only routes are hidden for regular users.
- CLI (admin): `mercury user list | add <name> | passwd <name> | role <name> admin|user | delete <name>`.
- Web UI → **Account** to change your own password; Web UI → **Users** (admin) to manage everyone.

## API tokens

- `mercury token create <name> --scopes chat,mcp` prints a bearer token **once** — store it safely.
- **Scopes** limit what a token may do `chat`, `agent`, `workflow`, `memory`,
  `skills`, `tools`, `schedule`, `mcp`, `admin`, `read`, or `*` for all. A token never has more power than its scopes
  or than the role of its owner.
- Tokens are listed, created and revoked under Web UI → **Account & tokens**; revoke a leaked token
  immediately there.

## Tips

- Use a narrowly-scoped token per integration (one for an MCP client, one for a script) so you can
  revoke one without disrupting the others.
- Passwords are stored hashed; a lost admin password can be reset from the CLI on the host.
