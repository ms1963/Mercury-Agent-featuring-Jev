# Model Context Protocol

Mercury is both an MCP **client** and **server**.

- Client: add servers under `mcp.servers` in config, in `~/.mercury/mcp.json` or in the Tools & MCP panel (stdio command or HTTP URL). A running Mercury connects within a few seconds, without a restart. Their tools appear as `mcp_<server>_<tool>`.
- Server: `mercury serve` exposes Mercury's tools at `/mcp` (streamable HTTP). Create a token with the `mcp` scope: `mercury token create claude --scopes mcp`, then send `Authorization: Bearer mrc_…`.
- Stdio: `mercury mcp serve` for desktop clients.

## Curated presets

Mercury ships curated connector presets so you don't have to remember command lines. The core
presets are `filesystem`, `fetch`, `github`, `git`, `sqlite`, and there are **14 optional
integrations** — see the dedicated `integrations` help topic. Manage them with:

- `mercury mcp presets` — list every preset with its provenance, required env vars and on/off state.
- `mercury mcp status` — start every server that is on, show its tools or the reason why it does not connect.
- `mercury mcp enable <preset> [--name myname] [--connect]` — write a preset into `mcp.servers`
  and mark it **enabled**. `--connect` also tests the connection.
- `mercury mcp disable <server>` — set `enabled: false`; a running Mercury disconnects it (the config is retained).

Every preset is **disabled by default** — enabling is always an explicit action, and `connectAll`
skips any server whose `enabled` is false. Presets never embed secrets. They reference placeholders
like `${GITHUB_TOKEN}`, `${SLACK_BOT_TOKEN}` or `${POSTGRES_URL}`, which are resolved from the
environment at connect time; put them in `~/.mercury/.env`. `mercury mcp enable` reports any required
variables that are unset; Mercury connects as soon as they are there. All preset servers are registered as `untrusted` — their tool output is
treated as untrusted and stays subject to policy/approval.

## Connecting ppt-mcp (macOS)

`ppt-mcp` is a PowerPoint automation MCP server that drives the PowerPoint desktop app on macOS.
Because it is not one of Mercury's curated presets, add it as a custom server (`mercury mcp enable`
only works for curated presets):

1. Install the `uv` toolchain (provides `uvx`), which runs the server without a manual install:

   ```bash
   brew install uv
   ```

2. Register the server in Mercury's config. The JSON value is parsed by Mercury's config loader
   (`coerceValue`), so pass it as a single JSON object:

   ```bash
   mercury config set mcp.servers.powerpoint '{"command":"uvx","args":["ppt-mcp"],"enabled":true}'
   ```

3. Verify it is configured and connected:

   ```bash
   mercury mcp status
   ```

4. On first run, macOS shows an **Automation** permission prompt asking Mercury (or your terminal) to
   control "Microsoft PowerPoint". Approve it — PowerPoint automation fails silently until this is
   granted (re-check under System Settings -> Privacy & Security -> Automation).

PowerPoint itself must be installed and running on the Mac. The server's tools then appear as
`mcp_powerpoint_<tool>` and, like every MCP server, are registered `untrusted` and remain subject to
Mercury's policy/approval rules.

## Saving, editing and deleting servers

- `POST /api/mcp` with `persist: true` saves a custom server to `config.yaml`. A server that stands in `mcp.json` is changed there.
- `PUT /api/mcp/:name` (Web UI **Edit**) changes the config and reconnects. Credentials are returned
  masked, and a masked value keeps the stored secret.
- `DELETE /api/mcp/:name` removes a saved custom server from config; a curated preset is disabled
  instead.
- CLI: `mercury mcp edit <server> --set key=value[,key=value]` and `mercury mcp remove <server>`.
- Changes are audited (`mcp.add`, `mcp.edit`, `mcp.delete`).
