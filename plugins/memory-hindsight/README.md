# memory-hindsight

Hindsight memory provider for Mercury (provider name `hindsight`). Full guide: `mercury help memory-hindsight`.

- **Sends:** redacted Mercury facts (one Hindsight document per fact, and, only with
  `memory.external.syncTurns: true`, redacted turns) to a Hindsight server, one memory bank per user;
  recalls from that bank; deletes the document when the linked Mercury fact is forgotten.
- **Reads (from `~/.mercury/.env`):** `HINDSIGHT_BASE_URL` (default `http://localhost:8888`),
  `HINDSIGHT_API_KEY` (optional Bearer key), `HINDSIGHT_BANK_TEMPLATE` (default `mercury-{userId}`),
  `HINDSIGHT_BUDGET` (`low` | `mid` | `high`, default `mid`).
- **Tool:** `hindsight_reflect` (toolset `memory`, risk moderate) asks Hindsight to answer a question from
  the user's bank. It starts YELLOW, so every call needs approval until an admin changes its state.
- **No SDK:** plain HTTP through Mercury's guarded client.
