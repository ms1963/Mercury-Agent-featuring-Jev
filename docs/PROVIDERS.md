![Mercury Agent](../assets/mercury_agent.png)

# LLM Providers

Mercury has **no built-in model**. You must point it at one real LLM backend before it can
answer. Any of the following work, local or remote — pick one (or configure several and let the
model router choose).

Model ids are always `"<provider>/<model>"`. Set the active one with `mercury model <id>`, the
`llm.defaultModel` config key, or `/model` in chat / the web UI. Leaving `llm.defaultModel: auto`
lets the router pick among every configured provider.

API keys go in `~/.mercury/.env` (see [`.env.example`](../.env.example)) or the process
environment — never in the config file. Provider wiring goes in `~/.mercury/config.yaml` (see
[`mercury.example.yaml`](../mercury.example.yaml)).

---

## Abacus.AI ChatLLM / RouteLLM (remote, OpenAI-compatible)

Uses the Abacus.AI ChatLLM / RouteLLM OpenAI-compatible endpoint. Get an API key from your
ChatLLM account, then:

```bash
echo 'CHATLLM_API_KEY=s2-...' >> ~/.mercury/.env   # ABACUS_API_KEY also works
mercury model chatllm/route-llm                     # RouteLLM auto-picks the best model per request
# …or pin a specific model, e.g. chatllm/gpt-4o-mini, chatllm/claude-sonnet-4-5
```

ChatLLM is auto-enabled whenever `CHATLLM_API_KEY` (or `ABACUS_API_KEY`) is present — no config
entry required. Default base URL `https://routellm.abacus.ai/v1`; override with the `baseUrl`
field if you use a different ChatLLM gateway:

```bash
mercury config set llm.providers.chatllm '{"type":"chatllm","baseUrl":"https://routellm.abacus.ai/v1","enabled":true}'
```

Any model your ChatLLM account exposes can be used as `chatllm/<model>`.

## OpenRouter (remote, hundreds of models)

```bash
echo 'OPENROUTER_API_KEY=sk-or-...' >> ~/.mercury/.env
mercury model openrouter/openai/gpt-4o-mini      # or openrouter/anthropic/claude-3.5-sonnet, etc.
```

Setting `OPENROUTER_API_KEY` also enables the **optional** Jev decision model; a key
stored with an OpenRouter provider in the LLM panel does the same. OpenRouter is
auto-enabled whenever the key is present — no config entry required.

## Ollama (local, no API key)

Install and run [Ollama](https://ollama.com), pull a model, then:

```bash
ollama pull llama3.1
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1
```

Default base URL `http://localhost:11434/v1`; override with the `baseUrl` field if remote.

The context size a model really has is set in Ollama: `OLLAMA_CONTEXT_LENGTH` for the server, or `PARAMETER
num_ctx` in a Modelfile. Enter the same number as `contextWindow` of the model in Mercury, so that long chats
are summarised in time.

## LM Studio (local, no API key)

Start the LM Studio local server (default `http://localhost:1234/v1`), load a model, then:

```bash
mercury config set llm.providers.lmstudio '{"type":"lmstudio","enabled":true}'
mercury model lmstudio/<model-name-shown-in-lmstudio>
```

## Any OpenAI-compatible API (vLLM, LocalAI, Together, Groq, Azure OpenAI, …)

```bash
mercury config set llm.providers.myapi '{"type":"openai-compatible","baseUrl":"https://host/v1","apiKeyEnv":"MYAPI_KEY","enabled":true}'
echo 'MYAPI_KEY=...' >> ~/.mercury/.env        # omit if the endpoint needs no key
mercury model myapi/<model>
```

`apiKeyEnv` names the environment variable that holds the key; `headers` can add any extra
headers the endpoint needs.

`maxOutputTokens` and `params` of a model (temperature, `top_p`, ...) are sent with every request. The limit goes
out as `max_tokens`; OpenAI itself, and servers that ask for it, get `max_completion_tokens`. See
`mercury help models`.

## Anthropic (remote)

Uses Anthropic's native Messages API (not the OpenAI shape).

```bash
echo 'ANTHROPIC_API_KEY=sk-ant-...' >> ~/.mercury/.env
mercury model anthropic/claude-sonnet-4-5       # or anthropic/claude-haiku-4-5
```

Anthropic wants an output limit with every request. Without `maxOutputTokens` on the model, Mercury asks the
service for the maximum of the model and uses that.

An Anthropic-**compatible** gateway (same API, different host) works via the `baseUrl` field:

```bash
mercury config set llm.providers.anthropic '{"type":"anthropic","baseUrl":"https://your-gateway","enabled":true}'
```

---

## The optional Jev decision engine

Jev is a typed decision/judgment model, used by Mercury for model routing,
injection classification, smart tool-approval, gateway triage, retry and reflection decisions.
It is **entirely optional**:

- `decision.provider: auto` (default) — use Jev **only** when an OpenRouter key is available
  (`OPENROUTER_API_KEY`, or the key of an OpenRouter provider entered in the LLM panel);
  otherwise use your configured LLM; otherwise fall back to a safe built-in heuristic.
- `decision.provider: jev` — force Jev (requires the OpenRouter key). Nothing takes over when Jev fails.
- `decision.provider: llm` — use your normal LLM for decisions, never Jev.
- `decision.provider: mock` — deterministic heuristic only (no network; used in tests).

Mercury runs fully without Jev — every decision degrades to the configured LLM or the heuristic.

A refusal, a missing answer or one that does not fit the question counts as a failure, like a timeout or an
HTTP error, and the next provider in the chain is asked. If no provider gives a usable answer, untrusted
content is not treated as harmless: it is withheld (`security.injection.toolOutput: block`, the default) or
marked with a warning (`warn`).

## Testing / offline development

The deterministic mock provider is disabled in normal operation. Enable it only for offline
development or the test suite:

```bash
MERCURY_ENABLE_MOCK=1 mercury chat "hello"
```

## Verifying the decision provider

`mercury decisions status` (or `GET /api/decisions/status`, admin) shows the decision chain, whether
the Jev key variable is set (never its value), the model, the last Jev decision, 24-hour counts by
provider and recent fallbacks. `mercury decisions check` (or `POST /api/decisions/check`) makes one real
Jev decision and one real chat completion and reports latency and errors. Fallbacks away from Jev log a
warning and emit `decision.fallback` on the event bus. See `docs/help/decisions.md`.
