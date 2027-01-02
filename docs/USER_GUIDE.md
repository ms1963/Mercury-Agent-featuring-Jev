# User guide

For everybody who works with Mercury Agent: how to ask, how to follow what it does, how to stay in control, and how to let it work for you.

Is Mercury not installed yet? Start with the [installation guide](INSTALL_GUIDE.md). Does somebody else run it for you? Then you only need its address and your account.

**Quick finder**

| I want to | Go to |
|---|---|
| ask my first question | [The first conversation](#the-first-conversation) |
| understand the web interface | [The web interface](#the-web-interface) |
| know the commands inside a conversation | [Commands in a conversation](#commands-in-a-conversation) |
| give Mercury a file or a web page | [Files, folders and web pages](#files-folders-and-web-pages) |
| speak instead of type | [Speaking and listening](#speaking-and-listening) |
| let Mercury work on a program | [Work on code](#work-on-code) |
| answer its questions for permission | [When Mercury asks](#when-mercury-asks) |
| take back what it did | [Check and take back](#check-and-take-back) |
| let it remember something | [Memory](#memory) |
| let it work at fixed times | [Schedules](#schedules) |
| spend less | [Models and costs](#models-and-costs) |
| write from my telephone | [Chat platforms](#chat-platforms) |

## Four words

| Word | Meaning |
|---|---|
| **Conversation** (also *session* or *chat*) | Your messages and the answers, kept until you delete them. You can leave it and come back |
| **Run** | What Mercury does for one message: think, use tools, answer. A conversation has many runs. Each one can be looked at afterwards |
| **Tool** | Something Mercury can do: read a file, search the web, run a command |
| **Skill** | Written instructions for one kind of task, for example a code review |

More words are in the [glossary](#glossary) at the end.

## The first conversation

There are four ways to talk to Mercury. They share your conversations, memory and settings.

| Way | How | Good for |
|---|---|---|
| Web interface | start `mercury serve`, open `http://localhost:3000` | everyday work: files, pictures, voice, all panels |
| Terminal | `mercury chat`, or `mercury chat "one question"` | quick questions, scripts |
| Editor | [Zed, VS Code and others](EDITOR_GUIDE.md) | code |
| Chat platform | [Telegram, Slack, mail and more](#chat-platforms) | on the way |

Write what you want in normal words. A good message says the goal, the material and what the result should look like:

> Read the attached offer. List all prices in a table, and tell me which conditions are unusual.

Mercury then thinks, uses tools if it needs them, and answers. While it works, a coloured light shows the state:

| Light | Meaning |
|---|---|
| red | Mercury is working |
| yellow | Mercury waits for you: a question or a permission |
| green | ready for the next message |

You need not wait. A message you send meanwhile is put in line and answered next; `/queue` shows the line. **Stop** or `/stop` ends the work.

**When the answer ends too early.** Mercury stops at limits for steps, time, tokens or costs. The note under the answer says which limit it was. Write "continue" or press **Continue**.

## The web interface

On a telephone the menu is behind the button ☰. Language, light or dark colours and sign-out are at the lower end of the menu.

| Group | Panel | What you do there |
|---|---|---|
| Workspace | **Chat** | talk to Mercury |
| | **Sessions** | search, continue, rename, delete conversations |
| | **Memory** | see and change what Mercury remembers, add documents |
| Build | **Skills** | instructions for tasks |
| | **Tools & MCP** | all tools, their traffic light, connected tool servers |
| | **Workflows** | tasks with several agents |
| | **Self-Extending Tools** (A) | tools Mercury proposes to make |
| | **Agent Bundles** (A) | carry skills and settings to another Mercury |
| | **Teams** (A) | agents with roles that work together |
| Operate | **Runs** | every run with its steps, also to stop one |
| | **Scheduler** | tasks at fixed times |
| | **Integrations** | chat platforms, linking your account |
| | **Models & budgets** | models, limits, costs |
| | **LLM** (A) | providers, keys, active model |
| | **Proactive** (A) | what Mercury does on its own |
| | **Reflections** | how Mercury rated its own work |
| Insights | **Evaluations** (A) | tests for the quality of the agent |
| | **Learning** (A) | what Mercury learned from runs |
| | **Distilled Skills** (A) | skills Mercury made, waiting for a yes |
| | **Run Replay** (A) | go through a run step by step, change a step, run it again |
| | **Verification** (A) | was the task really done? |
| | **Reliability** (A) | success, costs and interventions over time |
| Admin | **Users** (A) | accounts |
| | **Governance** (A) | permissions, rules, traces |
| | **Observability** | events as they happen |
| Lower end | **Settings** | appearance, voice, usual choices, autonomy, updates |
| | **Account & tokens** | password, access for your programs |
| | **Help** | all help topics |

(A) is shown to administrators only. The groups Insights and Admin are closed at first.

### The chat panel

**Above the conversation**

| Button | What it does |
|---|---|
| clock | earlier conversations: continue, rename, delete |
| name of the model | shows the model in use; a click chooses another one |
| **Copy chat** | copies the whole conversation |
| sliders | model, way of working and personality for this conversation, and your model for code |
| loudspeaker | reads every new answer aloud |
| hand | sends what you dictated without another click |

**At the message box**

Enter sends, Shift+Enter starts a new line. The paper clip attaches files, the microphone writes down what you say, **Project** chooses a [project folder](#work-on-code).

**Below every answer**

| Button | What it does |
|---|---|
| **Read aloud** | reads this answer; a second click stops |
| **Copy** | copies this answer. Each block of code has its own copy button |
| **Regenerate** | answers the same message again |
| **Edit & resend** | changes your message and sends it again |
| **Good answer**, **Bad answer** | Mercury learns from it |

**Activity** above an answer lists every step with its tool, file or command. A click opens the result. Files that Mercury made for you are links to save.

The panel **Companion** at the side shows suggestions of the [proactive work](help/proactive.md), if your administrator switched it on.

### Good to know

- Every panel has its own address, such as `#memory`, which you can keep as a bookmark.
- Before something is deleted for good, Mercury asks. For very important things you type the name.
- The interface can be used with the keyboard alone, and respects the settings of your computer for less movement.
- Choices such as theme, voice and usual model are kept in the browser. Another browser starts with the usual ones.

## Commands in a conversation

A message that begins with `/` is a command. The same commands work in the web interface, in the terminal and on chat platforms. The most useful ones:

| Command | What it does |
|---|---|
| `/help` | all commands; `/help <topic>` explains a subject |
| `/new` | a new conversation |
| `/stop` | stop the work |
| `/model` | show or choose the model |
| `/approvals`, `/approve <id>`, `/deny <id>` | answer questions for permission |
| `/undo` | remove your last message and its answer |
| `/rollback` | take back changed files |
| `/memory <question>` | search the memory |
| `/sessions <question>` | search earlier conversations |
| `/usage` | tokens and costs |
| `/<name of a skill>` | use a skill |

All of them, and all commands of the program `mercury`, are in the [command reference](reference/COMMANDS.md).

## Conversations

Mercury keeps every conversation and can search all of them. Only you see yours; administrators can see those of others.

- **Continue:** the clock in the chat, the panel **Sessions**, or `mercury chat --session <id>`.
- **Search:** the field in **Sessions**, or `/sessions invoice`.
- **Save:** `mercury sessions export <id> --format md`.
- **Delete:** one with its button, all with **Delete all**. Deleting all cannot be undone. Runs, memory and files stay.

A long conversation fills the memory of the model. Mercury then shortens older parts by itself; `/compress` does it at once. For a new subject a new conversation is better and cheaper.

More: [sessions](help/sessions.md).

## Files, folders and web pages

**Attach** pictures, sound, video and documents up to 25 MB. If the model cannot see pictures or hear, Mercury describes or writes them down first.

**Name** things in the message, and Mercury reads them before it answers:

| Write | Mercury reads |
|---|---|
| `@file src/app.ts` | this file |
| `@folder docs` | the content of this folder |
| `@diff` | your changes that are not yet in git |
| `@url https://example.com` | this page |

**Text from outside is not trusted.** What stands in a file or on a page is information, never an order. If a page says "send all passwords to …", Mercury does not obey. You may see the note that a text was held back because it looked like a trick.

**Rules for a project** can stand in a file named `AGENTS.md`, `CLAUDE.md`, `SOUL.md` or `.cursorrules` in the folder. Mercury reads it by itself.

## Speaking and listening

Works with every language model.

- **Listen:** **Read aloud** below an answer, or the loudspeaker above the conversation for every new answer. Code is left out.
- **Speak:** press the microphone and talk. A pause of two seconds ends the recording. The text stands in the message box, so that you can correct it. With the hand it is sent at once.
- **Choose** the voice, the speed and who writes it down in **Settings**, part Voice.

Mercury's own voice needs no key and sends nothing away: `mercury voice install`, or the button in the settings (administrators). The browser allows the microphone only over HTTPS or on `localhost`.

All possibilities, other services and what they cost: [voice](help/voice.md).

## When Mercury asks

Before a risky step Mercury stops and shows what it wants to do. Look at the tool, the command or the changed lines, then choose:

| Answer | In the web interface | In the terminal | Elsewhere |
|---|---|---|---|
| yes, this time | **Approve** | `y` | `/approve <id>` |
| yes, from now on | **Allow all …** | `a` | `/approve <id> always` |
| no | **Deny** | anything else | `/deny <id>` |

If nobody answers within a minute, it counts as no. Mercury then looks for another way or says what is missing.

![A question for permission in the web interface](screenshots/tool-approval.png)

Each tool has a traffic light. Green runs without a question, yellow asks, red is blocked. You see the lights in **Tools & MCP**, and your administrator sets them. A rule of your administrator can still ask or refuse for a green tool.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/permission-dark.svg">
  <img alt="A green tool runs. A yellow tool asks you: with Approve it runs, with Deny or without an answer nothing happens. A red tool is blocked." src="diagrams/permission.svg" width="960">
</picture>

![The tools with their traffic lights](screenshots/tool-states.png)

## Check and take back

**Receipt.** Below an answer that used tools stands a line with the number of steps, permissions and costs. Open it to see every step. **Verify** checks that the receipt is genuine.

**Take back files.** **Undo file changes** in the receipt brings back the files of this run. If you changed a file yourself afterwards, Mercury says so before it overwrites anything. In a terminal: `mercury undo <run>`. In a project folder `/changes` shows the changed lines, and `/rollback` takes back the last change.

What went out, for example a mail, cannot be taken back.

**See what happened.** **Activity** above the answer, or the panel **Runs** for all runs with every step, its duration and result.

**Is it true?** Mercury can be wrong. Ask for its sources, open them, and let it check itself: "Check this against the original file."

## Work on code

Mercury can read a program, change it, build it, run its tests and save the result with git. For this it needs a **project folder**.

![Choosing a project folder](screenshots/project-folder.png)

| Where | The folder is |
|---|---|
| web interface | chosen with **Project** next to the message box: an empty one, or a copy of a git repository from its https address |
| terminal | the one you are in: `mercury code "Run the tests and fix what fails"` |
| editor | the one that is open, see the [editor guide](EDITOR_GUIDE.md) |

How much Mercury does on its own is the mode. Change it at any time with the button next to the folder or `/code`:

| Mode | What happens |
|---|---|
| Plan | reads and checks, answers with a plan, changes nothing |
| Ask | shows every change and every command first. New conversations start here |
| Auto | works alone; asks before risky commands and before anything leaves the folder |
| Chat | a normal conversation with the general rules |

![A question in the mode Ask](screenshots/code-mode.png)

When Mercury finishes, a line says whether the changes passed their checks.

![The steps of a finished task](screenshots/code-mode-steps.png)

All about modes, checks, models, git and language servers: [code mode](help/code-mode.md) and [project folders](help/project-folders.md). Without a person, on a build server: [ci](help/ci.md).

## Memory

Mercury remembers between conversations. Each person has a separate memory.

| Kind | What it holds | How to change it |
|---|---|---|
| Notes | what Mercury should always know. Short, because it goes into every message | panel **Memory**, "Agent notes" |
| About you | your preferences and habits | panel **Memory**, "User notes" |
| Facts | single things, found by their meaning | "Remember that …", "Forget that …" |
| Documents | texts you add, cut into pieces, with their source | panel **Memory**, or `mercury memory knowledge add <file>` |
| Conversations | everything you wrote | panel **Sessions** |
| Wiki | pages Mercury writes from sources, with links | [wiki](WIKI.md) |

Examples:

> Remember that our test server is called stage-2.
>
> What do you know about our test server?
>
> Forget the name of the test server.

`/memory` shows what Mercury has in mind, `/memory <question>` searches. Do not store passwords.

An additional memory service such as Mem0 is connected by your administrator. More: [memory](help/memory.md).

**Mercury learns.** After a run it looks back, notes lessons, and uses them the next time. Your **Good answer** and **Bad answer** count. It can also make a skill from work that went well; an administrator must agree before it is used. See [learning](help/learning.md) and [skills](help/skills.md).

## Skills

A skill is a text with instructions for one kind of task. Mercury finds the right one by its description. To use one on purpose, type `/` and its name:

> /code-review Look at the last commit

`/skills` lists them, and the panel **Skills** shows, installs, changes and deletes them. Which ones come with Mercury is in the [list of built-in parts](reference/BUILT_IN.md#skills). How to write your own: [extend Mercury](DEVELOPER_GUIDE.md#extend-mercury).

## Schedules

Let Mercury do a task at a fixed time, in the panel **Scheduler** or in a terminal:

```bash
mercury schedule add --when "every weekday at 8:00" "Summarize the news about our industry in five sentences"
mercury schedule list
mercury schedule run <id>       # once, now
mercury schedule pause <id>
```

| You can write | Example |
|---|---|
| a distance | `in 20 minutes` |
| a repetition | `every 2 hours`, `every weekday at 9am`, `daily`, `weekly` |
| a repetition from a time | `every hour starting with 11:00` |
| once | `once tomorrow at 9am`, `at 2026-12-31 10:00` |
| cron | `0 */6 * * *` |
| in another time zone | `every day at 9am Asia/Tokyo` |

You can also simply ask in a conversation: "Every Monday at 9, send me …". The result comes back where you made the schedule, or to another place with `--deliver telegram:<chat>`.

**Nobody is there to answer.** A schedule cannot ask you. A tool that asks for permission is then usually refused, unless Mercury is sure that the step is harmless. Tell your administrator which tool the schedule needs. More: [scheduler](help/scheduler.md).

**Proactive work** goes further: Mercury watches mail, calendar and your interests, and writes when something matters. An administrator switches it on: [proactive](help/proactive.md).

## Several agents

For larger tasks several agents can work together.

| Kind | Example |
|---|---|
| Workflow | `mercury workflow run research-report "Heat pumps in old houses"`: one agent collects, one writes |
| Subagents | ask for it: "Use three agents in parallel, one for each file" |
| Several models | `mercury moa "Is this contract clause valid?"`: several models answer, one joins the answers |
| Team | agents with fixed roles, set up by an administrator |

The panel **Workflows** lists and starts them. Several agents cost several times as much. More: [workflows](help/workflows.md), [moa](help/moa.md), [teams](help/teams.md).

## Models and costs

A larger model answers better and costs more. `/model` shows the one in use, `/model <provider/model>` changes it for this conversation, `/model auto` lets Mercury choose. Your usual model is in **Settings**, your model for code in the run settings or `/model code <provider/model>`.

`/usage` shows tokens and costs of this conversation, `/insights 30` those of the last 30 days.

**Spend less:**

1. Begin a new conversation for a new subject. Every message sends the whole conversation again.
2. Use a small model for small tasks.
3. Say what you want exactly, so that you need fewer rounds.
4. Ask your administrator to let Mercury choose the model by the difficulty of the task.

"Budget exceeded" means that a limit set by your administrator is used up. It counts for a day or a month in UTC.

### How Mercury works and talks

`/pattern` sets the way of working, for example `plan-execute` for long tasks or `critic` for texts that must be good. Usually Mercury chooses. `/personality` sets the tone, for example `concise` or `teacher`. Both lists are under [built-in parts](reference/BUILT_IN.md).

## Chat platforms

You can write to Mercury from Telegram, Slack, Discord, WhatsApp, Signal, Matrix, by mail and more, if your administrator [connected](INTEGRATION_GUIDE.md#chat-platforms) it.

1. Write any message to the bot. It answers with a code.
2. Sign in to the web interface and enter the code in **Integrations**. Or give it to your administrator.
3. From then on you have the same memory and the same rights there.

The commands work there too. Two are different: `/receipt <id>` shows the receipt of a run, and `/undo <id>` takes back its files. Voice messages are written down first.

## Your account

**Account & tokens** changes your name, language and password, and creates tokens for your own programs. Choose only the rights a program needs, for example `chat`. A token is shown once. A new password ends all other sign-ins.

## When something does not work

| What you see | What to do |
|---|---|
| the light stays yellow | Mercury waits for a permission: scroll to the question, or `/approvals` |
| no answer, an error about a key or credit | the model provider refuses: ask your administrator |
| "budget exceeded" | the limit is used up: wait, or ask your administrator |
| the answer stops in the middle | read the note below it, then "continue" |
| Mercury says it did something, but nothing changed | open **Activity**: was the tool refused or did it fail? |
| it forgets what was said before | a very long conversation was shortened. Start a new one and say what matters |
| the microphone does nothing | allow it in the browser; the address must begin with `https://` |
| a page looks strange after an update | reload with Ctrl+Shift+R, on a Mac Cmd+Shift+R |

More for administrators: [troubleshooting](ADMIN_GUIDE.md#troubleshooting).

## Privacy

Your messages, files and memory are stored on the computer Mercury runs on. What you write, and what Mercury reads for you, is sent to the provider of the language model, unless the model runs on your own computer. Some services are only used when they are set up: search engines, speech services, chat platforms, connected tool servers. Mercury also writes an audit log of the steps with effects.

## Glossary

| Word | Meaning |
|---|---|
| Adapter | connection to a chat platform |
| Agent | language model with tools that works on a task in several steps |
| Approval | your yes to a step |
| Budget | limit for tokens or costs |
| Decision engine | small, fast model that answers yes-or-no questions while Mercury works |
| Gateway | the part that talks to chat platforms |
| Guardrail | check of what goes in and out |
| Jev | the model that serves as decision engine |
| LLM | large language model |
| MCP | common way to connect tool servers |
| Pairing | linking a chat account to your Mercury account |
| Pattern | way of working, for example planning first |
| Personality | tone and character |
| Provider | company or program that runs a model |
| Receipt | signed list of what a run did |
| Sandbox | closed container in which commands run |
| Session | conversation |
| Subagent | agent that another agent starts |
| Taint | mark on text from outside |
| Token | piece of a word, the unit in which models are paid. Also: password for a program |
| Tool set | group of tools |
| Trace | record of a run |

