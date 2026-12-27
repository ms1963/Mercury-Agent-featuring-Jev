# Distilling skills

Distilling turns Mercury's own successful runs into reusable **skills**. After a run that used two
or more tools and went well, the model writes down how it was done: when the procedure fits and when not,
what to take from the request (with an example), the steps with their arguments and reasons, what to
avoid, and how to check the result. Mercury compares the text with the calls of the run. Tools or arguments
that were not used are rejected, and values that belong to the one request become inputs such as `{path}`.

Approved skills are then matched against new tasks and given to the model as a "Proven skill", so a path that
worked once is reused instead of rediscovered. Distilling costs one model call per eligible run.

Distilling is **on by default** (`skills.distill.enabled: true`), but a distilled skill is only used after
you approved it. New skills wait as **pending**, so nothing distilled reaches the planner without your
consent. You can turn distilling off at any time.

## Switching distilling on or off

Pick any one of these — they all set the same switch, `skills.distill.enabled`:

- **Config file** — add to `~/.mercury/config.yaml` (see keys below) and restart:

  ```yaml
  skills:
    distill:
      enabled: false          # true = on (the default)
  ```

- **CLI** — `mercury skills distill off` or `mercury skills distill on` (saves the config file; a running
  `mercury serve` picks it up after a restart). Check it with `mercury skills distill status`.

- **Web UI** — open the **Distilled Skills** panel (admin) and click **Disable** or **Enable**. This saves
  the config and stops or starts the distiller at once, with no restart.

While distilling is on, **just use Mercury normally**. The distiller works in the background of the running
server (`mercury serve`) when a run ends: an eligible winning run (at least `minToolCalls` tool calls)
produces or versions a skill. Runs from `mercury chat` in the terminal are examined by the server later.
Old skills that only list tool names are rewritten from their runs, a few at a time, or retired.
Giving a run a 👍 (positive
feedback) also marks it for distillation.

New skills start **pending** and are only matched once approved (in the Distilled Skills panel, or
automatically when `autoApprove: true`).

## Config keys

```yaml
skills:
  distill:
    enabled: true             # master switch (false turns distilling off)
    autoApprove: false        # approve newly distilled skills automatically (else they stay pending)
    minToolCalls: 2           # a run needs at least this many tool calls to be eligible
    matchMinSimilarity: 0.3   # how close a task must be to reuse a skill as a planner hint
    dedupMinSimilarity: 0.6   # similar runs version an existing skill instead of adding a new one
    minRunsBeforeRetire: 5    # uses before auto-retire can kick in
    retireBelowSuccessRate: 0.5  # retire a skill whose success rate falls below this
    maxSkills: 500            # cap on stored distilled skills
```

## CLI

- `mercury skills distill status` — show whether distilling is on and the key thresholds (`--json`).
- `mercury skills distill on` — enable distilling (saved to the config file).
- `mercury skills distill off` — disable distilling.

The web **Distilled Skills** panel shows status, lets you toggle distilling and auto-approve, and
lists distilled skills with their approve/retire controls. **Show the procedure** opens the full text of a skill.

## Editing and deleting distilled skills

Admins can rename a distilled skill or change its trigger (`PATCH /api/distilled-skills/:id`, Web UI
**Edit**, `mercury skills distilled edit <id> --name n --trigger t`), and can delete it
(`DELETE /api/distilled-skills/:id`, `mercury skills distilled delete <id>`). Both actions are audited.
