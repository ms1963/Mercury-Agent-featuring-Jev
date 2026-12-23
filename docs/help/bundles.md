# Sharable agent bundles ("Mercury packs")

A bundle packages a Mercury configuration — a skill set, workflows, personality, policy-as-code and
MCP presets — into a single **versioned, signed** artifact you can hand to another instance and
install in one command. Bundles are **on by default** (`bundles.enabled: true`).

## What's in a bundle

A bundle is one JSON file with a `manifest`, the `contents` (only the sections you included) and a
`signature`. The sections are:

| Section       | Source config key    | Governed |
|---------------|----------------------|----------|
| `skills`      | `skills`             | no       |
| `workflows`   | `workflows`          | no       |
| `personality` | `agent.personality`  | no       |
| `policy`      | `security.policies`  | **yes**  |
| `mcp`         | `mcp.servers`        | **yes**  |
| `memory`      | `memory` (settings only, never stored facts or documents) | no |

## In the web UI, step by step

Open **Build → Agent Bundles** as an admin.

1. **Get a bundle file.** On the other instance fill in a name under *Export a bundle* and press **Export & download**. The
   browser saves `<name>-<version>.mercury.json`.
2. **Inspect it.** Under *Inspect / install a bundle* press **Choose file** and pick the file. It is inspected at once and
   nothing is changed. You can also paste the JSON into the text field and press **Inspect**. A file that is not a bundle
   gives a red message that says what is wrong.
3. **Install it.** Press **Install**. Skills, workflows, personality and memory settings are applied.
4. **Approve the rest.** Policy and MCP servers wait in the table *Installed*. Press **Approve** there to apply them. The MCP
   servers connect without a restart; their state is shown under **Build → Tools & MCP**.

**Each applied section replaces the current one of this instance.** A bundle with one MCP server leaves you with that one
server, not with yours plus one. Export your own configuration first if you want to be able to go back.

## Export

Export the current configuration (or a chosen subset of sections) into a bundle. The manifest
records the bundle's own version, the wire **format version**, and the **Mercury version** it was
exported from. The whole `{manifest, contents}` is signed with HMAC-SHA256.

## Inspect and install

**Inspect** shows the manifest, the content digest, whether the signature verifies and whether the
format/version are compatible — without changing anything.

**Install** is safe by construction:

- **Signature verification.** With `requireSignature: true` a bundle whose signature is missing or
  does not verify is rejected — tampering with any byte of the contents invalidates the signature.
- **Version/compatibility gating.** A bundle from a newer wire-format major is refused.
- **Idempotent.** Installs are keyed by content digest; re-installing the identical bundle is a
  no-op (`alreadyInstalled`, status `unchanged`).
- **Governed sections go through approval.** The ungoverned sections (skills, workflows,
  personality, memory) are applied directly; `policy` and `mcp` are **queued for approval** instead of being
  applied silently, unless `autoApprovePolicy` / `autoApproveMcp` are explicitly turned on.
  Approving applies what the installed bundle contained. For a bundle installed before 5.21.2 the contents were not stored:
  approving then says so, and installing the same bundle again fills them in.

## CLI

```
mercury bundle list                                               installed bundles (ledger)
mercury bundle export <name> [--version v] [--sections a,b,c] [--out file] [--desc ...] [--author ...]
mercury bundle inspect <file>                                     verify signature + compatibility
mercury bundle install <file>                                     verify → install (governed)
```

Add `--json` to any subcommand for machine-readable output.

## API

- `GET /api/bundles` — status, config and the install ledger.
- `POST /api/bundles/export {name, version?, sections?, description?, author?}` — export and sign.
- `POST /api/bundles/inspect` — inspect a posted bundle without installing.
- `POST /api/bundles/install {bundle, source?}` — verify and install.
- `POST /api/bundles/:id/approve` — apply the governed sections queued by an install; 409 when their contents
  are not stored (installed before 5.21.2: install the same bundle again).

Programmatically the same is exposed via the `mercury.bundles` facade: `export`, `exportToFile`,
`read`, `inspect`, `install`, `approvePending`, `list`.

## Config

```yaml
bundles:
  enabled: true                               # master switch (facade, CLI and endpoints)
  dir: ''                                      # bundle storage dir; empty → <dataDir>/bundles
  signingSecret: 'mercury-bundle-default-key'  # HMAC signing secret — override in production
  requireSignature: true                       # reject missing/invalid signatures (tamper guard)
  autoApprovePolicy: false                     # apply bundled policy immediately (else queue)
  autoApproveMcp: false                        # apply bundled MCP presets immediately (else queue)
```

The three switches *require signature*, *auto-approve policy* and *auto-approve MCP* in the panel take effect at once.

A signature verifies only when both instances use the same `bundles.signingSecret`. With *require signature* on, a bundle
from an instance with another secret is rejected.
