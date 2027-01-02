# Launch kit for Mercury

Ready-to-post texts for announcing Mercury. The numbers describe the current release. Repository: https://github.com/ms1963/Mercury-Agent-featuring-Jev

**The one claim to lead with: Mercury is the self-hosted agent you can actually govern.**

Four controls back that claim, and few agent frameworks have all of them:

1. **Tool approvals.** Every tool is green (runs), yellow (asks a human every call) or red (never runs).
2. **Rules written as config.** Policy-as-code in `config.yaml`, with argument checks (URLs, amounts) and taint rules.
3. **Budgets.** Caps per user, model and period, plus a per-task cap that halts or escalates.
4. **Step-by-step run replay.** Every model call, tool call and decision is stored and replayable, with a hash-chained audit log.

Facts you can quote:

| Fact | Value |
|---|---|
| Version | v6.10.0 |
| License | MIT |
| Built-in tools | 127 (in 25 toolsets) |
| Gateway adapters | 20 |
| Adapters verified live | 5: webhook, email, IRC, Matrix, Telegram |
| Voice verified live | Mercury's own offline voice (browser, Linux, macOS, Windows), Piper, Whisper, OpenRouter |
| Shell and code execution | Isolated in a Docker container by default; refuses without Docker unless host execution is chosen |
| UI languages | English, German |
| LLM | Bring your own: OpenRouter, Ollama, LM Studio, OpenAI-compatible, Anthropic |

Be honest about the rest: Slack, WhatsApp, Signal and the other adapters are implemented and covered
by offline tests, but have not been tested against the live services yet. Discord accepted the
registration of the `/ask` command; a complete round trip is still open. Say "20 gateway adapters, 5
verified live", never just "20 gateways". The dates of the live checks are in `STATUS.md` §0.

Install lines to paste:

```bash
# macOS, and Linux with Homebrew
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent

# Windows (Scoop; winget install --id ms1963.MercuryAgent once Microsoft has accepted the package)
scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent

# Debian, Ubuntu, Fedora, Red Hat, openSUSE: the commands are on the install page
# https://ms1963.github.io/Mercury-Agent-featuring-Jev/

# One line (clones, builds and links the `mercury` command; needs Node 22 and git)
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Agent-featuring-Jev/main/install.sh | bash

# Or the npm package (https://www.npmjs.com/package/mercury-agent-jev)
npm install -g mercury-agent-jev

mercury setup && mercury serve
```

To try it without installing: `npx mercury-agent-jev version`. The same package is attached to
each GitHub release as `mercury-agent-jev-<version>.tgz`.

---

## 1. GitHub "About" and topics

- **Description:** The self-hosted AI agent you can actually govern: tool approvals, policy-as-code, budgets and step-by-step run replay.
- **Website:** https://github.com/ms1963/Mercury-Agent-featuring-Jev#readme
- **Topics:** `ai-agent`, `self-hosted`, `llm`, `agent-governance`, `policy-as-code`, `human-in-the-loop`, `typescript`, `mcp`, `ollama`, `openrouter`

## 2. Show HN

**Title:** Show HN: Mercury - a self-hosted AI agent you can actually govern

**Text:**

> Mercury is an MIT-licensed, self-hosted agent runtime (TypeScript, Node 22). I built it because
> most agents I tried either ask nothing or ask everything, and none let me write down the rules.
>
> What it does differently:
>
> - Each of its 127 tools is green, yellow or red. Yellow means the agent stops and shows you the
>   exact call before it runs.
> - Rules live in config: "no code execution once untrusted web content is in context",
>   "HTTP only to these hosts", "block refunds over 50 EUR".
> - Budgets per user, model and period, plus a per-task cap that halts the run.
> - Every run is stored step by step. `mercury replay <runId>` shows each model call, tool call and
>   decision; `mercury audit verify` checks the hash-chained audit log.
>
> It has a web UI (English/German), a CLI, MCP support and 20 gateway adapters. Five of them
> (webhook, email, IRC, Matrix, Telegram) are verified live; the others, including Discord, Slack
> and WhatsApp, are not yet, and I would love help testing them.
>
> You bring the model: OpenRouter, Ollama, LM Studio, any OpenAI-compatible API, or Anthropic.
>
> https://github.com/ms1963/Mercury-Agent-featuring-Jev

## 3. Reddit (r/selfhosted, r/LocalLLaMA)

**Title:** Mercury: a self-hosted agent with tool approvals, policy-as-code, budgets and run replay (MIT)

**Body:**

> I have been building Mercury, a self-hosted AI agent that you can govern instead of just hoping
> it behaves.
>
> - Green / yellow / red per tool: yellow tools wait for your approval in the chat, with the exact
>   arguments shown.
> - Policy rules in `config.yaml` (allowlists, amount caps, taint rules).
> - Budgets per user and model, and a per-task cost cap.
> - Step-by-step replay of every run, plus a tamper-evident audit log.
>
> Works with Ollama and LM Studio for fully local setups, or OpenRouter / OpenAI-compatible APIs /
> Anthropic. Web UI, CLI, MCP, offline voice (nothing to install, or Piper/Whisper) and 20 gateway
> adapters, of which webhook, email, IRC, Matrix and Telegram are verified live. Discord and Slack
> still need live testers; there are issues open for that.
>
> Install with Homebrew, winget, Scoop, apt, dnf, zypper or npm: https://ms1963.github.io/Mercury-Agent-featuring-Jev/
>
> Repo: https://github.com/ms1963/Mercury-Agent-featuring-Jev

## 4. X / Mastodon thread

1. Mercury: the self-hosted AI agent you can actually govern. MIT, TypeScript, bring your own model. https://github.com/ms1963/Mercury-Agent-featuring-Jev
2. Tool approvals: every one of the 127 tools is green, yellow or red. Yellow = the agent stops and shows you the exact call first.
3. Rules as config: "no code execution after reading untrusted web pages", "HTTP only to these hosts", "block refunds over 50 EUR".
4. Budgets per user, model and period, plus a per-task cap that halts the run instead of quietly spending.
5. Replay any run step by step: model calls, tool calls, decisions. The audit log is hash-chained, so you can prove it was not edited.
6. 20 gateway adapters, 5 verified live (webhook, email, IRC, Matrix, Telegram). Want to help test Discord or Slack? Issues are open, labelled "help wanted".

## 5. LinkedIn

> Most AI agents give you two settings: trust everything or approve everything. Mercury, the
> open-source agent I maintain, gives you four controls instead: per-tool approvals, rules written as
> config, budgets, and step-by-step replay of every run with a tamper-evident audit log.
>
> It is MIT-licensed, self-hosted and works with local models via Ollama or LM Studio.
> It runs in a web UI, the CLI, or through gateways; webhook, email, IRC, Matrix and Telegram are
> verified live.
>
> https://github.com/ms1963/Mercury-Agent-featuring-Jev

## 6. Awesome lists

One-line entry, adapted to each list's format:

> **[Mercury](https://github.com/ms1963/Mercury-Agent-featuring-Jev)** - Self-hosted AI agent you can govern: per-tool approvals, policy-as-code, budgets and step-by-step run replay. MIT, TypeScript.

Candidate lists: awesome-selfhosted (Automation / AI section), awesome-ai-agents, awesome-mcp-clients, awesome-local-llm.

## 7. Rollout checklist

1. GitHub: About, topics and website set; issue templates and the `good first issue` and `help wanted` labels in place; starter issues open.
2. The current release published with its `mercury-agent-jev-<version>.tgz` asset, and the same version on the npm registry.
3. Check the install lines above on a clean machine.
4. Post Show HN on a weekday morning (US Eastern); stay around for questions for the first hours.
5. Reddit posts a day later, one subreddit at a time.
6. Thread and LinkedIn the same day as Show HN.
7. Awesome-list pull requests after the first feedback round.
