# Mercury on a build server

`mercury code --ci "<task>"` does one task without a person, for GitHub Actions, GitLab or a script. It never asks: a step
that would need your answer is refused, and Mercury goes on without it. It works like auto mode; with `--plan` it only reads.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done. Changed code passed its checks, or nothing changed. |
| 1 | An error, for example a missing key or a wrong option. |
| 2 | A check failed, or changed code was not checked. `--allow-unchecked` accepts the second. |
| 3 | A limit was reached. The answer says what is missing. |
| 130, 143 | Stopped from outside. |

## Options

- The task: words, `--task-file <file>`, `--stdin`, or several of them, for example `git diff | mercury code --ci --plan --stdin "Review this change"`.
- Limits: `--max-steps`, `--max-minutes`, `--max-tokens`, `--max-cost` (dollars, only for models with a known price). Subagents count.
- `--json` writes one JSON object per line: `start`, `text`, `step`, `step.end`, `refused`, and at the end `result` with the answer, the files, the checks and the exit code.
- Without `--json` the answer alone goes to the standard output, and the steps go to the error output.
- `--model`, `--folder` and `--session` work as usual.

## Example for GitHub Actions

```yaml
name: Mercury
on: workflow_dispatch
jobs:
  fix:
    runs-on: ubuntu-latest
    permissions: { contents: write, pull-requests: write }
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with: { node-version: 22 }
      - run: npm ci
      - run: npm install -g mercury-agent-featuring-jev
      - run: mercury code --ci --max-minutes 20 "The tests fail. Find out why and repair it." > report.md
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
          MERCURY_MODEL: anthropic/claude-sonnet-4-5
          MERCURY__tools__terminal__backend: local
          MERCURY__tools__executeCode__backend: host
```

A build machine is thrown away after the run, so the last two lines let commands run on it directly. On your own computer leave them out.
