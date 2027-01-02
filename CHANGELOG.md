# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [6.10.0] - 2027-01-02

Tools on demand: the model gets the tools of everyday work and looks up the others. A schedule can have its own time zone.

### Added
- `tools.loading` with `all` (default), `auto` and `on-demand`. With many tools this takes away most of the input tokens: measured 51 to 78 percent with the
  built-in tools, 88 to 96 percent with a large MCP server. See [how tools are loaded](docs/help/tools.md#how-tools-are-loaded).
- The card **How tools are loaded** in the panel **Tools & MCP**, with the tokens of each choice and a list of tools that are always loaded.
- `mercury tools loading`, `mercury tools keep` and `mercury tools unkeep`.
- `GET` and `POST /api/tools/loading`, the event `tools.found`.
- A time zone for each schedule: behind the time (`every day at 9am Asia/Tokyo`), with `--timezone`, in the panel **Scheduler**, in the HTTP API, over MCP and in a
  conversation.

### Changed
- `mercury prompt-size` also counts the descriptions of the tools.
- The model router knows newer families of models, among them GPT-6, Gemini 4, Muse, Nemotron, Hunyuan 4, Step 5, MiMo and Seed. A model with `a3b` in
  its name is no longer taken for a tiny one. Automatic choice can therefore prefer another model than before.

### Fixed
- `schedule_create` refused a time zone that the model named.
- A date such as `tomorrow at 8` was worked out in the time zone of the computer and not in that of the scheduler.

## [6.9.3] - 2027-01-01

New tools, skills and MCP servers count while Mercury runs, without a restart.

### Added
- A new, changed or deleted tool folder or skill counts after two to three seconds. A new MCP server in `config.yaml` or `mcp.json` is connected, a
  changed one connected again, a deleted one disconnected.
- `~/.mercury/mcp.json` is read, in the `mcpServers` form that many programs use.
- A tool whose `requires` names a program that is not installed is left out. `mercury tools`, `mercury doctor` and the panel **Tools & MCP** name the tool and
  the program.
- The [developer guide](docs/DEVELOPER_GUIDE.md#ten-ways-to-add-a-tool) shows the ten ways to add a tool and says when a change counts.

### Changed
- The panels **Integrations** and **Tools & MCP** show the state of each MCP server (connected, starting, waiting, error) and the variables that are missing.

### Fixed
- Tools of an add-in were never loaded.
- `mercury mcp enable <name>` and the button **Enable** had no effect on a running server.
- `--connect` and `--json` did nothing when they stood last in `mercury mcp`, `learn`, `bundle` and `team`.
- `mercury mcp status` never showed a connection or an error.
- `${NAME}` and `${SECRET:name}` in an MCP entry were not always replaced, and a replaced value could be written into `config.yaml`.
- A server that was switched off while it started stayed connected.
- A tool program that ended without reading its input could stop Mercury.
- The list of tools in the web interface could be five minutes old.

### Security
- Tool folders and MCP entries that the file tools of an agent can write are read only at the start. A model cannot bring a program of its own to run that way.

## [6.9.2] - 2026-12-31

A guide for Mercury as a code agent inside an editor.

### Added
- [Editor guide](docs/EDITOR_GUIDE.md): connect Mercury with Zed, VS Code, JetBrains IDEs, Neovim and Emacs, step by step with pictures, a first
  task, and what to do when it does not work. Zed, VS Code, Neovim and Emacs were run on Linux. The steps for JetBrains come from their documentation.

### Fixed
- `mercury acp info` and `mercury acp methods` did not name `session/load`, which reopens an earlier conversation. It worked all the time.

## [6.9.1] - 2026-12-31

Documents that the new documentation replaced are gone. The program works as before.

### Removed
- `docs/HANDBOOK.md` only led to the guides. The map of the documentation, [docs/README.md](docs/README.md), does that.
- `docs/COMPARISON.md` repeated the feature list of the README and named a decision source that does not exist. The comparison with Hermes Agent is in
  [docs/GAPS.md](docs/GAPS.md).
- `docs/ARTICLE.txt`, an old article that no document led to, and its example `examples/llm-local-remote/`.
- A picture that no document showed.

### Changed
- The install page leads to the documentation instead of the handbook.
- The guides now lead to the descriptions of the bundled plugins and to the example configuration, which no document named before.
- Tests stop the build when nothing leads to a document or picture.

## [6.9.0] - 2026-12-31

The documentation was written anew, with one place for each subject and pictures that explain how Mercury works.

### Changed
- **The documentation has one home for each subject.** Five guides: installation, use, administration, integration with other programs, development.
  They replace nine manuals that told the same things differently. Start at [docs/README.md](docs/README.md).
- **A reference made from the code** lists every setting, address of the HTTP API, tool, variable, table, event and source file. Tests stop the build when
  something has no explanation, or when a document names something that does not exist.
- **Six diagrams** show the installation, permissions for tools, integrations, the structure of Mercury and one turn of a conversation. They fit light and
  dark pages and replace drawings that npm did not show.
- New help topic `proactive`, in English and German.

### Added
- `server.maxConcurrentAgents` sets how many answers the server works on at the same time. The limit of 8 could not be changed before.

### Fixed
- The example of `mercury addin scaffold` forbade a group of tools that does not exist (`shell` instead of `terminal`), so its limit had no effect.
- Statements in the documentation that were wrong: names of commands, the scopes of tokens, an answer without a language model, events for hooks that
  nothing calls.

## [6.8.1] - 2026-12-31

A security release: please update. A review of the work on code in the running program found two serious faults in 6.8.0 and many smaller ones.

### Security
- **Links in a project folder.** A command in the container could put a link in the place of a folder or file. `/changes` then showed files of the computer
  Mercury runs on, and taking changes back wrote to them. Mercury now holds on to the real folder and follows no link that appeared there.
- **Pipes in a project folder.** Reading a named pipe stopped the whole server. Now it is refused.
- **Plan mode** let 20 forms of commands through that change something, for example `find -delete`, `sort -o` and `git branch -D`.
- **Files with secrets**: Plan and Ask showed them through commands without asking; `git_commit` took new ones into the history. Now Mercury asks, or leaves
  them out and names them.
- **"Always allow"** for `git push` also covered `--force` and `--delete`; the same for `git reset`, `clean`, `branch -D`, `stash clear` and `docker run`.
  What you allow now really ends when the conversation gets another folder.
- **Auto** asks before publishing and deploying in more cases, before git history gets lost, and before a command without a container leaves the folder.

### Fixed
- **Edits lost numbers.** In lines such as `404: "not found"` the number at the start was cut off when Mercury wrote them with `edit_file` or `multi_edit`.
- Long outputs lost their beginning, often the first error, without a word. Now the middle is left out, and the text says how much.
- A run that reads the same file again and again is stopped.
- `git commit` in project folders of the web interface failed without an author. Taking back keeps the right to execute a file.
- `/rollback` names files by their path in the project, waits until Mercury is done and says what it could not restore. The next answer knows about it.
- Which command counts as a check: `tsc --version` does not, `lint && test` and `npm --prefix` do.
- Fewer needless questions and refusals, for example for `process.env`, `.env.example` or a commit message with the word "shutdown".

### Changed
- **GPT models through Abacus use the prompt cache for the whole conversation** and not only for the first instructions. In runs with `gpt-6.2-sol` 74 to 97 percent
  of the input came from the cache, before it was 18 percent.
- Web interface: green, red and amber texts are easier to read in both themes, the copy buttons have their frame in the light theme too, the head of the
  chat is aligned, and buttons under a message fit into one line on a phone. The price of an answer is shown only when it is known.

## [6.8.0] - 2026-12-31

You see what Mercury changed, it understands code through language servers, it works on build servers, and everybody chooses the model for code.

### Added
- **Changed files.** Under an answer stands how many files changed. A click shows the lines and takes back single files; `/changes` does it in every chat.
- **Language servers** for TypeScript, JavaScript, Python, Go, Rust, Java and C/C++: definitions, uses, renaming across files, and errors right after an
  edit. `mercury language-servers` shows which are here and installs four of them.
- **Subagents that write get their own copy of the project.** Their changes are merged back; what two of them changed in the same place is reported.
- **`mercury code --ci`** does one task without a person: no questions, exit codes, `--json` events, and limits for steps, minutes, tokens and money.
- **Your own model for code**, in the cloud or on your computer: `/model code`, `mercury model --code`, or the run settings in the web interface.
- **The editor shows more**, for example Zed: changed files in its own comparison view, the task list, commands after "/", files you drop into the
  message, and earlier conversations, which can be opened again.
- **Push from project folders** of the web interface, for admins and after a question. `/folder author` sets whom your commits name.
- The map of a project knows the definitions of Go, Rust, Java, Kotlin, C#, C/C++, PHP, Ruby and Swift. Checks are found for Maven, Gradle, .NET, PHPUnit and RSpec.
- When a limit ends the work, a note says so, with a button to go on.

### Changed
- Ollama is asked how much text a model can read. When the instructions do not fit, Mercury says which setting helps instead of losing them silently.
- `mercury chat` and `mercury code` with a message end with exit code 1 after an error.

### Fixed
- A model on your own computer was cut off after two minutes, while it was still reading. It now has 30 minutes, unless `llm.timeoutMs` is set.
- A file dropped into the message of an editor was lost.
- Letters such as "ä" could break when a program wrote a lot of output.

## [6.7.0] - 2026-12-31

Dictation works every time on an iPhone and iPad, and you choose the model for work on code wherever you are.

### Added
- **The model is your choice everywhere.** `/model` works in every chat and on the command line, `mercury code --model` starts with one, and an editor
  shows a menu of models next to the modes. What you choose counts before `tools.projectFolders.model` and the default model.
- **A recording ends by itself** two seconds after you stop speaking. A ring around the microphone grows with your voice, so you see that you are heard.
- **Which model for work on code?** `mercury help code-mode` has a comparison: 28 repairs from Mercury's own history with three models.

### Changed
- On an iPhone and iPad Mercury records you and writes it down itself. The speech recognition of the browser works there only once per tab since iOS 27.
- A model Mercury does not know gets its real window size from the list of its service. Before, 8,192 tokens were assumed and long conversations were
  shortened too early.

### Fixed
- **Dictation: the second time the microphone was red, but nothing was written.** A recognition that hears nothing is noticed after nine seconds, on
  every device, and Mercury records instead. A microphone without sound is reported.
- `/model` accepted names that do not exist; the next message then failed. It now says so and lists the models.
- The project folder was lost when the first message of a conversation was a command.
- Text from a speech program came with line breaks in the middle of a sentence.
- With Abacus the number of input tokens and the cost of cached input were counted too low.
- Zed forgot how to start Mercury after a choice in its menus: the setting needs `"type": "custom"` (`mercury help acp`).

## [6.6.1] - 2026-12-30

Code mode, completed: tested in the editor Zed and with a Claude model, easier to read, and smaller for the model.

### Changed
- **Decisions and steps are readable.** A decision stays as one line with the file or command and how it ended. "Activity" lists what Mercury did in
  words, for example "Read src/price.js" or "Run npm test". Arguments and result open with a click, and what is open stays open while Mercury works.
- **In an editor** each step has a name, a kind and its file. The question belongs to its step, commands say why Mercury asks, and "always" is
  offered only where Mercury remembers it. "Reject always" is gone: it never did more than "Reject".
- **Less to read for the model:** the descriptions of the tools are shorter. In Ask and Auto they take about 5,600 tokens in each step, in Plan 3,800.
- On a phone the mode button shows its name.

### Fixed
- The line that says whether changes were checked, and the note that an answer reached the output limit, were gone after the page was loaded again.
- "Activity" closed itself with each new step, and the results of steps were missing in it.

## [6.6.0] - 2026-12-30

Code mode: in a conversation about a project folder you decide how much Mercury may do on its own.

**Please check before you update:**
- New conversations with a project folder start in the mode **Ask**, in the web interface and in an editor: Mercury shows every change of a file and every
  command that does more than read. `tools.codeMode.default: off` gives the earlier behaviour.

### Added
- **Four modes: Plan, Ask, Auto and Chat.** Plan reads and answers with a plan. Ask shows each change first. Auto works alone and asks for
  risky commands and before anything leaves the folder. The button is next to the project folder; `/code` does the same in every chat.
- **`mercury code`** works on the project in the current folder: `--plan`, `--ask`, `--auto`, `--folder <dir>`.
- **Questions show the change.** You see the lines that go and come, and can allow all file changes or all commands that begin alike for the rest
  of the conversation. In a messenger: `approve 7f3a always`. An editor gets the difference and a menu of modes.
- **Checks belong to the work.** When Mercury wants to finish with changes nobody checked, it is told to run the checks. The result is under the answer.
- **`/rollback` covers shell commands**, for example `sed -i` or a formatter.
- `mercury help code-mode`, settings under `tools.codeMode`, and `costPer1MCached` for the price of cached input.

### Changed
- **Less to read for the model.** Code mode has its own instructions and 43 tools instead of 123, about 6,400 instead of 16,000 tokens in each step.
- **Prompt caching.** The part of a request that stays the same comes first and is marked for providers that want marks. Cached tokens are
  counted and priced on their own.
- Reading tools called in one step run at the same time.
- Long commands and changes wrap in a question instead of leaving the screen.

### Fixed
- An answer whose tool arguments came as an object instead of text ended the run with an error (seen with ChatLLM).

## [6.5.0] - 2026-12-30

A conversation can work in a project folder. Files, commands, checks and git then share one place, and long tasks run to their end.

**Please check before you update:**
- A web chat without a project folder now works in the workspace of its user, no longer in the folder the server was started in. A path
  you list under `tools.jail.roots` is used as before.
- Inside a software project `mercury chat` works in that folder. `--no-folder` gives the earlier behaviour.

### Added
- **Project folders in the web chat.** The button next to the message box creates an empty folder or copies a git repository. The conversation
  remembers its folder. `/folder` does the same in every chat.
- **One container for each project folder**, with git, Node.js, Python, a C compiler and ripgrep. It sees that folder and attached files, nothing
  else. Packages installed there stay.
- `mercury chat --folder <dir>` and `--no-folder`. An editor connected over ACP works in the folder it has open, and can now stop a running answer.
- `tools.projectFolders`: image, memory, processors, steps per message (100) and a fixed model for conversations with a folder.
- `mercury help project-folders`, and a test set of 28 real repairs (`evals/code`, `scripts/code-bench.mjs`).

### Changed
- **Long runs make room while they work.** Outputs of older calls go first, then a summary is written that keeps the task. Before, this
  happened only between messages, and a long run could outgrow the window of the model.
- A run that is stopped keeps what it had done, and "continue" goes on from there.
- A model that repeats the same call with the same result is told so, and after six times the run ends.
- Output that is too long loses its middle and no longer its end, where a build says what failed.
- `terminal` may take up to ten minutes when the model asks for it.
- Search leaves out what `.gitignore` lists, understands patterns such as `*.{ts,js}`, and says when it stopped early.

### Fixed
- **`search_files` showed the contents of `.env` and other protected files**, although `read_file` refused them. A protected file can
  no longer be renamed or downloaded either.
- A command that reached its time limit kept running in the background. Servers started by Mercury now end with it.
- File tools and commands saw different folders when commands ran in Docker.

## [6.4.1] - 2026-12-30

Completes 6.4.0: tool calls that broke off are also recognised behind OpenRouter.

### Fixed
- **Half a tool call could still be run with models of OpenRouter.** OpenRouter reports such a call as complete and names the real reason
  in a second field; Mercury now reads both.
- Arguments of a tool call that are not valid JSON were replaced by empty ones, and the tool ran. The model is now told and can
  send the call again.
- When three answers in a row break off inside a tool call, the run ends and says which setting to change. Before, it went on
  until the step limit, and every step was paid for.

## [6.4.0] - 2026-12-30

The settings of a model now really reach the provider, and long answers arrive complete.

**Please check before you update:** `params` in your `llm.models` had no effect so far. What stands there is now sent. Delete entries you
no longer want.

### Added
- **"Maximum output tokens"** in the form of a model (LLM panel), next to the context window: how long one answer may get. Empty means that
  the provider decides. In `config.yaml` it is `maxOutputTokens`.
- **A note below an answer that ends too early**, in the web chat, the terminal and the chat platforms. A model that used up its limit
  before it wrote anything no longer gives an empty answer; Mercury says what happened.
- The list of models shows the output limit and the temperature.
- `mercury help models` explains context window, output limit and temperature.

### Fixed
- **`params` of a model were ignored.** `temperature`, `max_tokens` and any other field of the provider's API are now sent with every request,
  also by "Test connection". Mercury refuses fields that it sets itself, such as `messages`.
- **Answers of Anthropic models ended after 4,096 tokens.** Mercury now asks for the maximum of the model.
- **Long answers were cut off after two minutes**, even while they were still arriving. `llm.timeoutMs` is now the longest pause; in total an
  answer may take ten times as long.
- **With `auto` as the model every chat failed** with `Unknown or unconfigured provider "mock"`, unless `router.fallback` had an entry.
  Mercury now asks the router which model comes next when it has to know the size of its window.
- **Half a tool call was carried out.** When the limit came in the middle of a call, a file could be written empty. Such a call is no longer
  run, and the model is asked to split it.
- The newer models of OpenAI refuse `max_tokens`; they now get `max_completion_tokens`.
- Adding an own entry for a built-in model lost what Mercury knew about it, such as that it can read images.
- On a phone the selection of the active model ran out of its card, and the Settings panel was wider than the screen.

### Changed
- The form of a model has two columns and groups, and Save stays in view. On a phone the fields are below each other. Size, abilities,
  quality and price of a model are small labels in the list.

## [6.3.1] - 2026-12-29

The web interface has its earlier look again, and it now looks alike on every system. Nothing else changed.

### Fixed
- **Names instead of texts and icons.** After an update the chat could show words such as `emptyTitle`, `example1` or `placeholderTouch`.
  The browser had kept scripts of the old release and used them together with new ones. All files of the page now carry the same mark,
  which changes with their content, so old and new files can no longer mix. After the update, reload the page once.
- **The top of the chat was cut off on an iPad** when its keyboard or the bar with the arrows appeared. The page now takes exactly the
  space that is visible.
- Lists to choose from were white in the dark theme. The names of the settings in the Proactive panel are translated.

### Changed
- **The look of the releases before 6.2.0 is back:** the coloured icons, the buttons of the chat, the messages below each other, the menu,
  the colours and the tables. The text field has one hint on every device.
- **The same look on Windows, macOS, Linux, Android, iPhone and iPad.** Mercury brings its icons and a text font (Inter) along and loads
  nothing from other servers. Apple devices use their own text font and their own emoji.
- What was useful in the newer look stays: Copy buttons that are always visible, the language of a code block, translated tables, and
  italic text, lists, quotes and headings in answers.
- The screenshots in English and German show this look.

## [6.3.0] - 2026-12-29

Mercury can now be installed with the package manager of your system. Copy the commands from the
[install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/).

### Added
- **Homebrew** for macOS and Linux: `brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev`, then
  `brew install ms1963/mercury/mercury-agent`. `brew services start mercury-agent` runs Mercury in the background.
- **winget and Scoop** for Windows. Neither needs administrator rights or an installed Node.js. winget offers Mercury once Microsoft has
  checked the package; Scoop does right away. The Windows zip is also attached to the release.
- **apt, dnf and zypper** for Debian, Ubuntu, Fedora, Red Hat, Rocky Linux, AlmaLinux and openSUSE, on x86-64 and ARM64, from signed
  repositories. The deb and rpm files are also attached to the release.
- An install page that shows only the commands for your system, with a button to copy them.
- `mercury doctor` says how Mercury was installed.

### Changed
- `mercury update` and Settings, Updates know the package manager. With Homebrew they do the update; with the others they show the
  command with a Copy button. "Newest version" is what your package manager offers, so an update is announced only when you can install it.
- Mercury is now also tested with Node.js 26.

## [6.2.1] - 2026-12-29

Approval requests now work in chat platforms. Please update if you use Mercury there and marked tools yellow.

### Security
- **A yellow tool did not wait for you in Telegram, Discord, Slack and other chats.** Mercury took for granted that nobody could answer
  there. Tools that are not dangerous were then released by the automatic check, and all others were refused. Now the person in the
  chat is asked, and without an answer the tool does not run.

### Fixed
- **The answer to an approval request could not be typed in Discord and Slack.** Mercury asked for `/approve <long id>`, but Discord passes on
  only `/ask`, and Slack keeps messages with a slash for itself. Mercury now shows what works in that chat, with a code of four
  characters: `/ask approve 7f3a`, `approve 7f3a`, or `@mercury approve 7f3a` in a channel. The same holds for `undo`.
- Signal and Matrix did not read an approval while the task that asked for it was waiting.
- Discord: "Request approved." and the answer could overwrite each other.

## [6.2.0] - 2026-12-29

The open issues that could be solved here are solved, the web interface has a new look, and several security problems are closed.
Please update: two of the security problems can be used without signing in.

### Security
- **The help address gave out other Markdown files without a sign-in.** The language of a help topic was used as a part of a file
  name, so `../` led to other `.md` files of the installation. The language is now checked.
- **The request limit could be avoided** by writing the address in another form, for example `/%61pi/`. The limit now follows
  the route that answers.
- **Hostile web pages, feeds and commands could block the server for minutes.** All expressions that needed much more time for longer
  text were replaced or bounded. The text helpers are in `packages/core/src/text/markup.ts`.
- An administrator could change the base object of JavaScript through the settings address. Such keys are refused.

### Added
- **New look of the web interface.** Line icons instead of emoji, one bar at the top of the chat, a text field with its buttons in
  one box, your messages on the right, quieter colours in light and dark. On a narrow screen the companion lies over the chat.
- Answers show italic text, numbered and nested lists, quotes and headings. Files that Mercury made can be saved from the answer.
- Run replay shows each step as a row with its kind. Column heads and states of all tables are translated.
- `wiki.scope: user` gives every user a wiki of their own. Your rules in `SCHEMA.md` are sent along with every source.
- `tools.web.braveUrl` for a gateway that speaks the Brave Search API, and `mcp.servers.<name>.timeoutMs`.
- Slack: `docs/slack-app-manifest.yaml` creates the Slack app with all settings. Discord and Slack help are rewritten.
- The screenshots of the main views are available in German (issue #4).

### Fixed
- **After an update with npm the browser kept the old interface.** npm gives every file the same time, and two releases can have
  files of the same size, so the browser was told that nothing had changed. The check now uses the content of the file.
- **Copy buttons were invisible on touch screens.** The button of a code block appeared only under a mouse pointer, and "Copy chat"
  lost its label on a phone. Both are always visible now.
- Wiki check: a page that only the index lists counts as an orphan, and a source counts as changed when its file has changed.
- Messages that a chat service refuses are reported instead of being lost.
- German texts written without umlauts.

## [6.1.0] - 2026-12-28

The morning briefing and the companion panel now show real updates with their sources instead of notes about the user.

### Added
- **New look of the companion panel.** Each kind of update has its own colour, the priorities of the briefing are numbered,
  and long updates start folded with "Show all". Web addresses appear as short links. On phones and tablets the panel
  scrolls with the page. Look-ups without a result are folded into one line at the end.
- `tests/webui-companion.test.ts` (3 tests) and further cases in the briefing, profile and skill tests.

### Fixed
- **The briefing listed notes about the user as news** (GAPS §2ck). Session reflection stores whole sentences such as "uses terse
  follow-up questions", and the news skill searched for them. Now only the subject of a sentence is used, and a sentence
  without a subject starts no search. Existing profiles need no change.
- **A failed look-up was the first priority.** Its text says "search failed", which counted as urgent. It is no longer ranked
  and appears at the end of the briefing.
- An earlier briefing is no longer an item of the next one.
- The menu shows the name of the Admin group once.

### Changed
- **The briefing is shorter.** Each priority has a headline, its subject and a link to the source.
- **All nine proactive skills are more precise:** what counts as a result, which sources and dates are allowed, a fixed layout and
  one sentence for the case that nothing could be confirmed. Skills that Mercury writes from your profile follow the same rules.

## [6.0.0] - 2026-12-27

Mercury now recognises which tools it lacks, in current and past requests, and builds them. Self-written skills are
real procedures. It is a major version because Mercury changes itself in new ways: it writes skills with a model
call after a run, and it builds tools where self-extension is on. Self-extension stays off by default.

### Added
- **Mercury recognises missing tools** (GAPS §2cj). It examines each finished run and once a day the past ones. The list
  says what was missing, how often, and whether a tool or a setting would help. In 1,426 past runs of a real installation
  it found 9 gaps; before, none had ever been found.
- **Mercury builds the missing tools.** Ask for a tool in the chat and it is built, tested and used in the same answer
  (new tool `extend_yourself`). A gap that Mercury noticed itself is built after three cases. A draft that fails its test
  goes back to the author with the error. Three of three real requests for a tool now led to a working one.
- `mercury selfextend reflect`, `build`, `dismiss` and `hosts`, the same functions in the **Self-Extend** panel and over HTTP,
  and the settings `reflect`, `autoBuild`, `maxBuildsPerDay`, `maxRepairs` and `lookBackHours` under `selfExtension`.
- **Mercury learns from failed tool calls.** It counts them by tool and cause, records what helped and puts the four most
  frequent ones into the prompt. The **Learning** panel shows them.
- `web_search` and `web_fetch` take several queries or pages in one call.
- `tests/capability-gaps.test.ts` (23 tests), `tests/learning-concrete.test.ts` (10) and `tests/web-batch.test.ts` (4).

### Fixed
- **Self-extension could never build a tool by itself.** It counted only calls of tools that do not exist, which current
  models do not make, and nothing started a build when the count was reached.
- An approved tool is usable at once. With `autoApprove` it had not been registered, and registering one removed others.
- A tool that needs the internet is refused with the missing host instead of a general message.
- A run that was rated poorly no longer counts as a success for hints and model choice.

### Changed
- **Self-written skills say how to do it** (GAPS §2cj): when to use them, inputs, steps with arguments and reasons, pitfalls
  and a check, compared with the calls of the run. This needs one model call per eligible run;
  `mercury skills distill off` turns it off. Old skills that only list tool names are rewritten or retired. New ones still
  wait for approval.
- A lesson is kept only if it names a tool, an error or a source, and only once.
- The database gets migration #20 at the first start. Go back to an earlier version with a backup of the database.

## [5.26.0] - 2026-12-27

The wiki now takes part in every answer, and adding a source no longer removes anything from a page.

### Added
- **Matching wiki pages are part of every answer** (GAPS §2ci). Mercury searches the wiki for each message and gives the model
  the pages that fit, so it no longer depends on the model whether the wiki is used. With four real models, 72 of 72 questions
  that did not mention the wiki were answered correctly, against 15 of 72 without this. To turn it off, run
  `mercury config set wiki.autoContext false` and restart. `wiki.autoContextPages` and `wiki.autoContextChars` set the limits.
- **The `explore` role can read the wiki** with `wiki_query`. It cannot write to it.
- Earlier versions of a page are kept in the folder `history` of the wiki, up to 50 per page.
- `tests/wiki-content.test.ts` (29 tests) and `tests/wiki-proactive.test.ts` (20 tests).

### Fixed
- **Adding a source no longer removes entries from a page** (GAPS §2ci). The model used to rewrite the whole page, and in 4 of 9
  test updates 13 to 24 of 48 entries were gone. New text is now inserted, and a changed statement keeps its former value,
  "(formerly ...)". No entry was lost in 36 updates with four models.
- **Long sources are read to the end.** Everything after 12,000 characters had been ignored.
- **The search finds pages in another language or with other words.** If the words do not match, the model chooses the pages.

### Changed
- Wiki pages in the context count as untrusted text, as after `wiki_query`: sensitive calls that follow may need approval.

## [5.25.0] - 2026-12-27

Error messages from outside are now checked for hidden instructions too, and new installations have a second model for the check.

### Changed
- **The text of a failed tool call is checked like any other outside text** (GAPS §2ch). A web page that answers with HTTP 404,
  the error message of an MCP server or the error output of a program can carry hidden instructions (prompt injection). Until
  now such texts reached the model unmarked and unchecked. They are now marked as untrusted, checked, and withheld if they
  look like an attack or could not be checked.
- **The agent still learns what went wrong.** When an error text is withheld, the note names the HTTP status, the exit code or
  the error code. Mercury's own messages, such as "file not found" or a timeout, are not checked and stay as they are.
- **An error text from outside counts as untrusted content for the run**, so sensitive calls that follow may need approval.
- **The setup scripts and the OpenRouter example set `decision.provider: auto`**: Jev decides, and the chat model answers when
  Jev fails. An existing configuration keeps its value. To switch, run `mercury config set decision.provider auto` and restart.

### Added
- Plugin tools can mark an error text that they wrote themselves with `untrusted: false`, so that it is not checked. MCP servers
  and tools in other languages cannot do this.
- `tests/tool-error-screening.test.ts`: 30 tests for returned and thrown errors, the facts in the note, and the exemption.

## [5.24.0] - 2026-12-26

Safer checks of web pages, files and other outside text for hidden instructions (prompt injection), and a newer Jev.

### Changed
- **Jev 1.16 is the default**, on OpenRouter's v1 address (`https://openrouter.ai/api/v1`). A config file that names
  `typesafe/jev-1.13` or `https://openrouter.ai/api/alpha` keeps its values: change both lines under `decision.jev`, then run
  `mercury decisions check`. The thresholds stay as they are; they were tested again with both versions.
- **Text that could not be checked is withheld.** If neither Jev nor the chat model gives a usable verdict, the agent gets a
  note instead of the tool output, and an untrusted incoming message is refused. Before, both passed. With
  `decision.provider: jev` there is no second model to ask, so a Jev outage withholds such content; `auto` asks the chat model.

### Fixed
- **Long tool output is checked completely** (GAPS §2cg). Only the first 6,000 characters had been classified, while up to
  20,000 reach the model. The text is now checked in overlapping pieces and the highest score counts. The same holds for
  untrusted incoming messages. A 20,000-character page takes up to four short requests instead of one, sent together.
- **A refusal is no longer taken for an answer** (GAPS §2cg). A refusal, a missing answer, an unknown option and a value outside
  its range now count as a failure of that provider, and the next one is asked. The chat model's fallback no longer replaces
  a missing answer with 0.5 or with the first option.
- The PDF of the web UI cheat sheet had left out "Agent Bundles" and "Teams". Both are in it again.

### Added
- `tests/jev-screening.test.ts`: 62 tests for the pieces, the refusals, the fallback and the withheld content.

## [5.23.2] - 2026-12-24

### Fixed
- **Mercury tells its partners the right version** (GAPS §2cf). To MCP clients and MCP servers it had introduced itself as
  version `0.1.0`, and to editors connected through ACP as version `1`, whatever release was installed. All three now get the
  installed release.

### Added
- `tests/partner-version.test.ts` checks this with real handshakes and fails when a version number is typed into the code there.

## [5.23.1] - 2026-12-24

A documentation release. The program is unchanged apart from its version number.

### Fixed
- **No document names an outdated version any more** (GAPS §2ce). `SECURITY.md` still pointed to v2.0.0, and many other documents
  explained features with "new in v5.x" or "since v4.x". README, security policy, handbook, guide, architecture, wiki, web UI
  guide, the help topics (English and German) and both cheat sheets now describe the current release only.
- Statements that had become wrong are corrected, above all that learning and skill distilling are on by default while
  `mercury serve` runs. Distilled skills still need your approval.
- The pictures in the README and in the web UI cheat sheet show the current interface.

### Changed
- The release histories that `STATUS.md`, `docs/GAPS.md` and the handbook had collected are now in
  `docs/CHANGELOG_DETAILS.md`, with their text unchanged. The release notes of v0.1.0 and v0.2.0 moved there from `.github`.

### Added
- `tests/docs-current-version.test.ts` fails when a document outside the two changelogs names an older version of Mercury.

## [5.23.0] - 2026-12-23

### Added
- **A "Read aloud" button on every answer** (GAPS §2cd). It is in the row below the answer, for typed and spoken questions and
  for older conversations. Press it to hear the answer, press it again to stop; while it reads, the button says **Stop**.
  Before, the button appeared only when the loudspeaker at the top right was on and the question had been spoken.
- An answer that consists only of code gives a message that there is nothing to read.

### Changed
- The loudspeaker at the top right only decides whether new answers are read by themselves. When it does, the button of that
  answer shows **Stop** as well.
- An answer you stopped halfway gets its buttons (read aloud, copy, regenerate, edit).
- Handbook, guide, web UI guide, architecture, the help on voice (English and German) and the web UI cheat sheet describe the
  button.

## [5.22.0] - 2026-12-23

### Added
- **Delete all in the Sessions panel** (GAPS §2cc). The button above the list asks first, with the number of sessions, and
  deletes only when you approve; Cancel, Esc and a click beside the question change nothing. It covers all your sessions, also
  those a search or the limit of 200 hides. An admin's list shows the sessions of all users, so there it covers all users, and
  the question says how many belong to others. Runs, receipts, memory and workspace files are kept.
- `DELETE /api/sessions?confirm=all` (scope `memory`, 400 without `confirm=all`, audit entry `sessions.delete_all`), and the
  counts `total` and `own` in `GET /api/sessions`.

### Changed
- A session that is deleted while an answer is being written stays deleted: the turn ends without saving messages to it.

## [5.21.2] - 2026-12-23

### Fixed
- **Choosing a bundle file works on every device** (GAPS §2cb). The file field in **Agent Bundles** no longer filters by file
  type; that filter can grey out `*.mercury.json` files in the file picker of an iPad or iPhone. A chosen file is inspected at
  once, its name is shown, and the same file can be chosen again. A file that is not a bundle, or an empty field, gives a
  message that says what is wrong.
- **The file fields follow the language chosen in Mercury.** In **Agent Bundles** and **Memory → Knowledge** the text on the
  file button came from the browser and stayed German on a German device although EN was selected.
- **Approving a bundle applies it.** **Approve** marked the policy and MCP sections as applied without changing the
  configuration. The contents of waiting sections are now stored with the install (migration #19) and applied on approval.
  Bundles installed before this release have no stored contents: Approve says so (409), and installing the same bundle again
  fills them in.
- **Approved MCP servers connect without a restart**, and servers that the applied section no longer contains are disconnected.
- **The switches *require signature*, *auto-approve policy* and *auto-approve MCP* act at once**, not after a restart.
- `POST /api/bundles/inspect` and `/install` answer a file that is not a bundle with 400 and the reason.

### Changed
- The help on bundles has a step-by-step part for the web UI (English and German) and says that an applied section replaces
  the current one of this instance.

## [5.21.1] - 2026-12-23

Documentation only. Mercury itself behaves exactly as in 5.21.0.

### Changed
- **README.md is in English throughout** (GAPS §2ca). The German copy of the section on external memory providers is gone;
  it repeated the English section above it. The German help is unchanged: all 50 topics stay in `docs/help/de/`, and Mercury
  shows them when `locale: de` is set in `config.yaml`.

### Fixed
- README.md no longer links to `docs/GUIDE.pdf`, which is not in the repository any more.

## [5.21.0] - 2026-12-23

### Added
- **Mercury's own voice: speech without any provider** (GAPS §2bz). Voice no longer depends on OpenRouter, OpenAI or any
  other LLM provider. **Settings → Voice → Download Mercury's own voice**, or `mercury voice install`, downloads once
  about 320 MB; from then on Mercury speaks (31 languages, ten voices) and writes down speech on its own computer, without
  a key and without internet. Works with every model, Ollama and Anthropic included. macOS, Windows and Linux; not on
  musl systems such as Alpine. New commands: `mercury voice status`, `install`, `remove`. API: `POST` and
  `DELETE /api/voice/local`.
- **Telegram is set up in the web UI.** The Telegram card in **Integrations** takes the bot token, tests it, switches the
  bot on without a restart, shows the pairing code and links it to you with one click. It says why a bot is not
  connected, and it switches the bot off or removes it. API: `GET`, `POST` and
  `DELETE /api/gateway/telegram`, `POST /api/gateway/telegram/test`.
- **The update button is tested by pressing it.** A new job in GitHub Actions starts an older release, presses **Update to
  vX.Y.Z** in a real browser, and waits until the new version is running: Linux, macOS started by hand, and macOS as a
  LaunchAgent.

### Changed
- **`voice.tts.provider` and `voice.stt.provider` are `auto` by default**: OpenAI if there is a key, then OpenRouter if
  there is a key, then Mercury's own voice. If the service fails, Mercury's own voice takes over when it is downloaded.
  An explicitly set provider is kept. With `local`, nothing is ever sent to a service.
- **An npm installation asks the npm registry for the newest version**, not GitHub. The package appears a few minutes
  after the release; an update started in between failed with "version not found".
- **Check for updates** asks again every time instead of answering from the five-minute cache.

### Fixed
- **Settings → Updates**, found by pressing the button in real installations:
  - The panel could stay on "restarting" for good although the new version was running, when the service manager ended
    the update script together with the old server.
  - A failed version check was shown as "You are on the latest version". It now says that the newest version is not
    known, and why.
  - A page that was reloaded during an update forgot it. The progress is picked up again, and a second update cannot be
    started while one runs.
  - In a git checkout the update left the branch, so that `mercury update` failed afterwards. The branch is moved forward
    now, a branch with commits of its own is left alone, and `mercury update` repairs a checkout that is on a tag.
  - After `brew upgrade node` the restart failed, because the node it was started with no longer existed.

## [5.20.1] - 2026-12-23

### Fixed
- **The active model is always in the list of the LLM panel** (GAPS §2by). A model that was only set as active, default,
  fallback or route, without an entry of its own, had no row and so no **Test connection** button. It is listed first
  now, and **Add to list** turns it into an entry that can be edited. `GET /api/llm/models` marks such models with
  `listed: false`.

## [5.20.0] - 2026-12-23

### Added
- **Connection test per model in the LLM panel** (GAPS §2bx). Every model has a grey **Test connection** button.
  It makes a short real call and turns green (works), yellow (works, with problems such as no tool support or an
  empty answer) or red (fails), with a readable reason. API: `POST /api/llm/test`.
- **Any number of models**, each with add, edit, activate, enable/disable, delete, and a search field. Quality,
  prices and lane can be set per model. A model that is in use cannot be disabled or deleted by mistake.
- **Natural, selectable voices.** Settings → Voice: engine, voice, speed, a sample button and the microphone mode.
  New voice provider `openrouter`; the key from the LLM panel is used for speech too. API: `GET /api/voice/options`.
- **Test router** in the LLM panel shows in readable form which model "auto" would choose for a task, and why.
- Telegram setup, step by step, in the `gateway` help topic (EN/DE).

### Fixed
- **Jev reported "OPENROUTER_API_KEY is not set" although chat ran on OpenRouter.** Jev only read the environment
  variable; it now also uses the OpenRouter key stored in the LLM panel.
- **Robotic read-aloud.** The first voice of the browser's list was used, whatever it was. Voices are now ranked by
  quality and language, and novelty voices are skipped.
- **Dictation that failed silently.** When the browser's speech recognition cannot reach its service or never
  answers, Mercury says so and records for server transcription instead. Empty recordings are rejected.
- **Router (auto).** Unrated models get a quality estimate from their family, an unknown cloud price no longer counts
  as free, German prompts are classified, providers without a key are skipped, HTTP 402 and a missing key fall back to
  the next model, and an invalid rule pattern is ignored instead of breaking the choice.

## [5.19.1] - 2026-12-21

### Fixed
- **Settings self-update ("Update to vX.Y.Z") works for npm installs** (GAPS §2bw). A user on a Mac who installed Mercury with
  `npm install -g mercury-agent-jev` got "Could not start the update. internal error; see server logs" every time.
  Two causes: the npm package did not contain `scripts/self-update.sh` and has no git checkout, so the server
  looked for the script in the current directory and failed; and `POST /api/update` reported that failure as a 500,
  which the server masks as "internal error", so the real reason only appeared in the server log. Now:
  - The server detects how it was installed (git checkout, global npm install, project-local npm install, npx).
  - The npm package ships `scripts/self-update.sh`. For an npm install the server copies it to the data dir
    (`~/.mercury/self-update.sh`) and runs the copy, because npm replaces the package directory during the update.
  - The script has an npm mode: `npm install -g --prefix <prefix> mercury-agent-jev@<tag>` into the same prefix the
    running copy lives in (for example `/opt/homebrew` or `/usr/local` on a Mac), or a plain `npm install` in the
    project for a local install. It then checks that the installed version is the release, and restarts Mercury
    (launchd job, or the same command line again for an instance started by hand). No git is needed.
  - A permission error (`EACCES`, typical for a global prefix owned by root) ends with the exact
    `sudo npm install -g ...` command to run once.
  - When the update cannot start, the Web UI shows the real reason (409) instead of "internal error": npx cache
    ("start the new version with npx mercury-agent-jev@latest serve"), Windows (no bash; use `mercury update`), or a
    missing script.
- **The update no longer restarts an unrelated systemd service.** On Linux the restart step ran
  `systemctl restart mercury` whenever such a unit existed. It now does so only when that unit runs the server being
  updated (server PID in the unit's cgroup, or its main PID); otherwise the server is re-executed directly. The VM's
  pathunit mode is unchanged.

### Upgrade note
- Versions up to 5.19.0 installed with npm cannot update themselves from the Web UI. Update once from a terminal
  with `mercury update` (or `npm install -g mercury-agent-jev@latest`; prefix it with `sudo` if npm reports
  `EACCES`) and restart Mercury. From 5.19.1 on, the Settings button "Update to vX.Y.Z" works.

### Tests
- New `tests/self-update-npm.test.ts` (19): install detection (git, Homebrew prefix, Windows layout, project-local,
  npx), npm-mode start (script copy, environment, clear errors), the 409 route mapping, and the script's npm mode
  with a stub npm (install, re-exec restart, EACCES hint, unchanged version, downgrade refusal, systemd unit only
  when it runs the server). `tests/npm-stage.test.ts` checks that the script is packed.

## [5.19.0] - 2026-12-21

### Fixed
- **The companion no longer sends the same message day after day** (GAPS §2bv). The proactive daemon runs every
  few minutes and builds one plan per profile value (interest, team, product, trip ...), but it never remembered
  what it had already delivered, so an interest such as "environment-variable-based configuration" produced the
  same "Interest news" message, with the same headline and the same sources, every day. Delivery is now DRY:
  - **Delivery memory per subject.** Every delivered companion message stores a fingerprint in its event
    (`data.dedup`: subject key, hash of the normalised text, source URLs, item headlines, content words). No new
    table and no migration; events delivered before 5.19.0 are fingerprinted from their stored body, so the first
    cycle after the upgrade already knows the backlog.
  - **The subagent is told what was already delivered.** The task of a proactive skill now ends with a "Do not
    repeat yourself" block listing the headlines and sources delivered on that subject in the last
    `proactive.dedup.windowDays` (30) days, and the rule to answer exactly `NO_NEW_ITEMS` when there is nothing new.
  - **Seen items are removed, repeats are not sent.** Before a result is delivered, the sentinel `NO_NEW_ITEMS` is
    dropped, a message identical to an earlier one is dropped, items whose sources (or, without sources, whose
    headline) were delivered before are removed, and what is left is checked again (all sources seen, all
    headlines seen, or near-identical wording). Sources delivered for a sibling subject of the same skill count as
    seen too. URLs are compared without `www.`, fragments, tracking parameters (`utm_*`, `ref`, `fbclid`, `gclid`
    ...) and trailing slashes.
  - **Rerun gap.** On the schedule a skill runs at most once per `proactive.dedup.rerunHours` (20) for the same
    subject, and the least recently run subjects go first, so the `daemon.maxPerRun` cap rotates through all
    subjects. A skill can override the gap with `metadata.rerunHours` in its SKILL.md (`urgent-mail` uses 0: every
    cycle). "Run companion now" and `mercury proactive daemon` ignore the gap, but still never repeat a message.
  - **Digest grouping.** A digest lists identical items once with a count (`(x3)`) instead of repeating them.
  - Visible counts: `mercury proactive daemon` prints how many messages were not sent because nothing was new, the
    web UI toast after "Run companion now" says "N already delivered, not repeated", and the scheduled-task message
    includes the count.

### Added
- Config `proactive.dedup` (`enabled` true, `rerunHours` 20, `windowDays` 30) and skill metadata `rerunHours`.
- Core module `proactive/dedup.ts` (pure helpers: `subjectKey`, `fingerprint`, `dropSeenItems`,
  `compareWithHistory`, `dedupNote`, `NO_NEW_ITEMS`), `ProactiveService.deliveryHistory()`, `lastAttempt()` and
  `markAttempt()`, `ProactiveDaemon.runOnce({ force })` and `DaemonRunResult.repeats`.
- Tests: `tests/proactive-dedup.test.ts` (18 tests: helpers, a daemon that gets the same news on two days, partly
  new news, `NO_NEW_ITEMS`, the rerun gap, forced runs, the backlog from before the upgrade, sibling subjects and
  digest grouping).

### Documentation
- **How to use the memory provider plugins.** Step-by-step setup, a "which provider to choose" table and tested
  self-hosted setups with OpenRouter for Mem0, Hindsight and Supermemory in `mercury help memory`,
  `memory-mem0`, `memory-hindsight`, `memory-supermemory` (English and German), HANDBOOK §5.10, GUIDE §5.5 and
  Appendices A-C, README, `plugins/` READMEs, WEB_UI.md and a commented `memory.external` block in
  `mercury.example.yaml`. STATUS.md records the live results of 2026-12-19, including the known Supermemory issue
  (forget by text fails with HTTP 500 on supermemory-server v0.0.9; forget by id works).

## [5.18.0] - 2026-12-19

### Added
- **External memory providers** (GAPS §2bu). Mercury can mirror its facts to an external memory service and merge
  that service's recall into its own. Mercury's memory stays the source of truth; every provider is a bundled plugin
  that stays **off until an admin selects it** (`memory.external.provider`, default `none`). Holographic is not
  included.
  - **Mem0** (`memory-mem0`, Apache-2.0): the self-hosted Mem0 server (`MEM0_MODE=oss`) or the Mem0 Platform
    (`MEM0_MODE=platform`, async writes resolved through its event API). Variables `MEM0_MODE`, `MEM0_BASE_URL`,
    `MEM0_API_KEY`, `MEM0_AGENT_ID`, `MEM0_INFER`. No extra tools. `mercury help memory-mem0`.
  - **Hindsight** (`memory-hindsight`, MIT): self-hosted Docker image or Hindsight Cloud, one memory bank per user.
    Variables `HINDSIGHT_BASE_URL`, `HINDSIGHT_API_KEY`, `HINDSIGHT_BANK_TEMPLATE`, `HINDSIGHT_BUDGET`. Tool
    `hindsight_reflect` (risk moderate, starts YELLOW: every call asks for approval). `mercury help memory-hindsight`.
  - **Supermemory** (`memory-supermemory`, MIT): Supermemory API v5, cloud or local server (`npx supermemory local`),
    one namespace per user. Variables `SUPERMEMORY_BASE_URL`, `SUPERMEMORY_API_KEY`, `SUPERMEMORY_NAMESPACE`,
    `SUPERMEMORY_SEARCH_MODE`. Tool `supermemory_profile` (risk safe, read-only, starts GREEN).
    `mercury help memory-supermemory`.
  - Bundled plugins ship in the npm package and the Docker image: `mercury plugins bundled` lists them,
    `mercury plugins install <name>` installs one (idempotent; `--force` reinstalls).
  - `mercury memory provider list|status|use <name> [--force]|off [--json]`; `GET /api/memory/provider` and
    `providerStatus` in `GET /api/memory`; a provider card with **Check health** in the web UI's Memory panel.
  - Health checks per provider; prefetch of provider recall before a turn (`memory.external.prefetch`, default on),
    fenced as `<memory-context>`; opt-in turn sync (`memory.external.syncTurns`, default off).
  - For plugin authors: `api.createHttpClient` (shared, dependency-free HTTP helper on top of the SSRF guard),
    `api.redactOutbound`, `Tool.defaultState` (green/yellow/red) and a conformance kit
    (`tests/helpers/memory-provider-conformance.ts`). See "Writing a memory provider" in `docs/EXTENDING.md`.
  - Help topics `memory-mem0`, `memory-hindsight` and `memory-supermemory` in English and German.

### Changed
- Provider recall is normalized, deduplicated against local facts (by link and by content) and capped
  (`memory.external.maxRecall`, default 3).
- Provider writes run in the background with a timeout (`memory.external.timeoutMs`, default 5000), one retry and a
  bounded retry queue (`retryQueueMax` 100, `retryDelayMs` 2000); a slow provider no longer blocks a memory operation.
- The `MemoryProvider` interface gained optional members only (`forget` options, `health`, `syncTurn`, `meta`,
  external ids from `remember`); existing third-party providers keep working unchanged.

### Fixed
- Deleting a fact by id (including retention pruning) now deletes the provider copy through the new link table
  (migration #18 `memory_provider_links`); an unreachable provider keeps the delete pending and retries it at startup
  and on `mercury memory provider use`.
- Provider errors are no longer swallowed: they are logged, emitted as `memory.provider.error` and shown in
  `mercury memory provider status`.
- External recall is no longer unbounded.
- `mercury plugins install` of a single-file plugin saved it under the plugin's name (`<name>.js`), which the loader
  did not pick up; it is now saved as `index.js` / `index.mjs`.

### Security
- Everything sent to an external provider is redacted first, regardless of the governance mode: secrets always,
  PII while `memory.external.redactPii` is on (default true).
- Provider traffic goes through the SSRF guard (`memory.external.allowedHosts`, `allowPrivateNetworks`, default off)
  and the policy pseudo-tool `memory.external.<provider>`. Provider keys are read from environment variables only and
  never logged or written to `config.yaml`.

### Tests
- 112 new offline tests: the provider layer (34), bundled-plugin install (10), and the conformance kit with
  per-provider mock servers that assert paths, headers and bodies (68: Mem0, Hindsight, Supermemory). Live checks
  are recorded in `STATUS.md`; the suite itself stays offline.

### Upgrade notes
- Migration #18 (`memory_provider_links`) runs automatically at startup.
- Nothing changes until you select a provider: `memory.external.provider` defaults to `none`. To enable one:
  `mercury plugins install memory-mem0|memory-hindsight|memory-supermemory`, put the provider's variables into
  `~/.mercury/.env`, restart Mercury, then `mercury memory provider use <name>`.
- Redaction is on by default; turn sync stays off until `memory.external.syncTurns: true`.
- A provider on localhost or the LAN needs `memory.external.allowPrivateNetworks: true`.
- Hindsight writes wait for an LLM extraction: raise `memory.external.timeoutMs` (for example 30000).
- Mem0's self-hosted server and Hindsight both default to port 8888: move one (for example Hindsight with
  `-p 8889:8888`).
- Supermemory: only API v5 is supported (v3/v4 shut down on 2026-12-31); local servers need version 0.0.9 or newer.
- `hindsight_reflect` asks for approval by default (`mercury tools state hindsight_reflect green` changes that).
- Single-file plugins installed before 5.18.0 were saved as `<name>.js` and are not loaded: reinstall them with
  `mercury plugins install <path> --force`.

## [5.17.0] - 2026-12-19

### Added
- **Edit and delete user-entered models and providers in the LLM panel** (GAPS §2bt). Models and providers that a
  user entered, i.e. the entries in `llm.models` and `llm.providers` of `config.yaml` (added in the panel's "Add a
  model" form or by hand), now have **Edit** and **Delete** buttons (admin only) in the panel's "Configured models"
  and new "Configured providers" tables. Built-in and environment-derived entries stay read-only and are marked so.
  - The model dialog changes the provider, the model id, the display name, the context window and the tools/vision
    flags. It also changes the provider settings (type, base URL, API key env var, raw API key) and says that these
    are shared by every model of that provider. Picking a provider id that does not exist yet creates it.
  - The provider dialog changes type, base URL, API key env var, raw API key and enabled.
  - The raw API key is write-only: the field starts empty, blank keeps the stored key, and a checkbox (API:
    `clearApiKey: true`) removes it. GET never returns it (only `hasApiKey`). `config.yaml` is locked to 0600 while it holds a raw key.
  - Renaming a model moves the active model, the configured default and the fallback/routing entries to the new id,
    live and in `config.yaml`. Editing the active model is allowed.
  - **The active model cannot be deleted.** Neither can the configured default (`llm.defaultModel` /
    `llm.default`) nor a model in the fallback or routing chain: the API answers 409 with the reason, and the panel
    disables Delete with a tooltip that says why. A provider cannot be deleted, or disabled, while a user-entered
    model or one of those references still uses it (409).
  - Deletes ask for confirmation in the themed danger dialog. Every change is validated before anything is
    written, persisted with one validated write of the `llm` section, then applied live (no restart needed); an
    invalid edit (bad base URL, a key pasted into the env-var field, an unknown type, a rename onto an existing id)
    changes nothing.
  - API: `PUT` and `DELETE /api/llm/models/<id>` (ids containing `/` work encoded or not) and `PUT` and
    `DELETE /api/llm/providers/<id>`, all with scope `config.manage`. Audited as `llm.model.update`,
    `llm.model.delete`, `llm.provider.update` and `llm.provider.delete`; adding a model is now audited as
    `llm.model.add`.
  - The "Add a model" form gets an optional raw API key field (a password field; the env var stays preferred).
  - EN and DE strings for everything new.

### Changed
- `GET /api/llm/models` now also lists built-in and environment providers, and every entry carries `userDefined`,
  `source` and `deletable`. Models carry `editable`, `active` and `inUse` (active, default, fallback, routing);
  providers carry `apiKeyEnv`, `hasApiKey`, `models` and `inUseBy`. The existing fields are unchanged.
- The LLM routes moved from `routes/manage.ts` to the new `routes/llm.ts`. `POST /api/llm/models` behaves as before,
  but now validates the whole configuration before it writes and registers anything live.
- CLI: there is no CLI command to add, edit or delete model entries (`mercury model` sets the default model,
  `mercury config set llm...` edits the file), so this release has no new CLI command.

### Fixed

- Tests: `tests/edit-delete-user-items.test.ts` no longer writes the real `~/.mercury/config.yaml`. The MCP
  persist/edit/delete routes fall back to `<MERCURY_HOME>/config.yaml` when an isolated test instance has no config
  file; the test now points `MERCURY_HOME` at a throw-away directory (restored afterwards) and checks that the
  write lands there. Test-only change, nothing in the shipped package differs.

### Documentation

- STATUS.md: Earned Autonomy is now live-verified on the deployment with real model runs (a receipt from a scheduled
  run verified, undo restored files on disk including a conflict and a forced overwrite, enforce mode asked at level 0
  and not at level 2, and level 1 versus level 2 checked on a yellow tool). Also restores the v5.15.1 heading line
  that the v5.16.0 edit had cut. Docs only.
- Earned Autonomy documented across the user docs. `docs/help/autonomy.md` (EN/DE) explains how levels and the
  traffic lights work together (GREEN never asks above level 0, RED stays blocked, levels 1-3 only matter for YELLOW
  tools; `tools.codeExecution.approval: ask` does not keep its prompt at levels 2/3), how to try enforce mode, the
  receipt line and `/receipt`, `/undo` in chat apps. The `commands`, `gateway` and `tools` help topics (EN/DE) now
  mention them, and `/undo` without an id is marked as web chat and CLI only. GUIDE: config table, approvals,
  receipt card, chat-app commands, `autonomy` config keys, the receipt/undo/autonomy API routes and the
  `undo/` folder and tables. HANDBOOK: section 8.2 decision order rewritten to match the executor (14 steps with the
  autonomy steps), CLI table rows, version note 5.16.0, and a note that the feature was live-verified on 2026-12-18.
  SECURITY: new section on receipts, levels, admin-only changes and the plaintext undo pre-images, plus a checklist
  line. ARCHITECTURE: section 5.27, security summary and the `undo/` and `audit.key` entries in the data layout.
  WEB_UI: receipt card and Settings -> Autonomy. GAPS §2bs: live-verification bullet. `mercury.example.yaml`: a
  commented `autonomy` block. Docs only.
- Cheatsheets added to the repo: `docs/Mercury_CLI_Cheatsheet` and `docs/Mercury_WebUI_Cheatsheet` (HTML source and
  rendered PDF), both at v5.16.0. The CLI sheet has a new Earned Autonomy section (`/receipt`, `/undo`, levels and
  enforce mode); the Web UI sheet shows the receipt card and Settings -> Autonomy, with a v5.16.0 screenshot in
  `assets/webui_chat_v5.16.0.png`. Images use repo-relative paths. Docs only.

## [5.16.0] - 2026-12-18

### Added
- **Earned Autonomy: signed run receipts** (GAPS §2bs). After every run that called at least one tool, Mercury
  issues a receipt: each action with tool, risk class, sha256 of the arguments, outcome, approval (who, how), the
  matched policy rule, whether it can be undone, a short evidence excerpt plus the sha256 of the full output, and the
  autonomy level applied; the run's tokens and cost; and an anchor into the audit chain. The receipt hash is the
  sha256 of the canonical JSON body, signed with HMAC-SHA256 when the audit key is set, and recorded as a
  `receipt.issued` audit entry. Receipts are issued for chat, workflow, schedule, sub-agent and gateway runs.
  - Web UI: a collapsible receipt card under the answer (actions, policy decisions, cost, **Verify**, **Undo file
    changes**), also in past sessions.
  - CLI: `mercury receipt list | <runId> | verify <runId>`.
  - Chat apps: replies end with a short receipt line; `/receipt <id>` and `/undo <id> [force]`.
  - API: `GET /api/receipts`, `GET /api/runs/:id/receipt`, `GET /api/runs/:id/receipt/verify`. Users see only their
    own receipts.
- **Earned Autonomy: per-tool autonomy levels 0-3.** Level 0 asks before every call (green tools included), 1 is
  the previous behaviour, 2 asks only for dangerous (red-risk) calls, 3 runs without asking within budget. A tool
  rises one level after `autonomy.promoteAfter` (10) clean calls in a row; a tool error lowers it by one; an incident
  (approval rejected, policy deny hit, budget overrun, run undone) drops it to 0. Effective level =
  min(pin or earned level, `autonomy.maxLevel` (2)). A policy deny always blocks, a policy approve always asks, and
  budgets and hard denials always apply.
  - `autonomy.mode`: `off`, `track` (default: record and show levels, approvals unchanged) or `enforce` (levels drive
    approvals). Admins switch it.
  - Web UI: **Settings -> Autonomy** (mode selector for admins, tool table with level, clean calls, progress to the
    next level and last incident; pin and reset).
  - CLI: `mercury autonomy list | mode <off|track|enforce> | pin <tool> <level> | reset <tool>`.
  - API: `GET /api/autonomy`, `PUT /api/autonomy/mode`, `PUT /api/autonomy/tools/:tool` (admin).
- **Earned Autonomy: undo of workspace file changes.** Before `write_file`, `edit_file`, `delete_file`, `move_file`,
  `multi_edit`, `notebook_edit`, `document_write` or `apply_patch` changes a file in the run's workspace, the previous content is
  kept under `<dataDir>/undo/<runId>/`. Undo restores it newest change first. A file changed again after the run is
  reported as a conflict and skipped unless forced (`mercury undo <runId> --force`, **Overwrite anyway**,
  `/undo <id> force`). Shell, web, messaging, memory, schedule, skill and MCP actions are marked not reversible.
  Pre-images are pruned after `autonomy.undoRetentionDays` (14). API: `POST /api/runs/:id/undo`.
- Help topic `autonomy` (English and German).
- Database migration 17: tables `receipts` and `autonomy_track`.

### Security
- **A policy-as-code `approve` rule now asks for every risk class and traffic-light state** (GAPS §2br). v5.13.1
  closed the GREEN case; the remaining paths that could pre-authorize a matching non-green call (for example
  `codeExecution.approval: allow` returning before the policy verdict was read) are closed. The order in
  `ToolExecutor.approve()` is now: policy deny blocks, policy approve asks, only then the risk / traffic-light / mode
  logic.

### Tests
- New: `tests/policy-approve-any-state.test.ts` (10), `tests/receipts.test.ts` (13), `tests/autonomy-track.test.ts`
  (19), `tests/undo.test.ts` (14), `tests/gateway-receipts.test.ts` (6), `tests/autonomy-routes.test.ts` (7),
  `tests/receipt-format.test.ts` (24).

### Not included (planned for 5.16.x)
- Per-task-type levels, undo for memory, schedule and skill writes, and inline Approve/Reject buttons in chat apps.

## [5.15.1] - 2026-12-18

### Fixed
- **Discord: answers to `/ask` now replace the "... is thinking" message** (GAPS §2bq). The adapter acknowledged every
  slash command with a deferred response and then posted the answer as a separate channel message, so the deferred
  response stayed on "thinking" until Discord gave up on it, and in DMs or for user-installed apps (no shared server)
  the answer could not be delivered at all. The first reply to a fresh interaction now edits the deferred response
  through the interaction webhook (`PATCH /webhooks/{application}/{token}/messages/@original`); further chunks and
  replies within the token lifetime (14 minutes) are follow-ups. Proactive messages and late answers still go to
  `POST /channels/{id}/messages` with the bot token. The edit is retried briefly on 404, because Discord can see the
  edit before it has registered the deferred acknowledgement.
- **Discord: failed sends are reported instead of dropped.** A non-2xx answer from the Discord API (for example
  `403 Missing Access` when the bot is not in the server) now raises an error with Discord's message; before, it was
  silently ignored.

### Security
- Discord replies are sent with `allowed_mentions.parse = []`, so model output cannot ping `@everyone`, `@here`, roles
  or users.

### Tests
- New `tests/discord-adapter.test.ts` (7): signature verification, PING, deferred `/ask`, edit then follow-up,
  channel fallback with the bot token, retry on 404, error propagation. The Discord adapter had no tests before.

## [5.15.0] - 2026-12-18

### Changed
- **New Mercury logo.** The winged-M icon is replaced by a glass sphere with a gold orbit ring on dark navy.
  - `assets/mercury_agent.png` is now the new logo (1254x1254 PNG). The README, `docs/GUIDE.md`, `docs/HANDBOOK.md`,
    `docs/GAPS.md`, `docs/QUICK.md`, `docs/EASY_START.md`, `docs/INSTALL_GUIDE.md`, `docs/COMPARISON.md` and
    `docs/PROVIDERS.md` already point at this path, so they show the new logo without further edits.
  - The web UI icon `packages/server/public/mercury_agent.png` (128x128, used as the browser tab icon, the
    home-screen icon, and the logo on the login card and in the sidebar) is regenerated from the new logo.
    `index.html` now requests it as `/mercury_agent.png?v=5.15.0` so browsers and the CDN fetch the new file.
  - The sidebar logo in the five documentation screenshots under `docs/screenshots/` is replaced with the new one.
    The rest of each screenshot is unchanged (they still show the 5.13.0 version label they were taken with).
  - The previous logo is kept, unreferenced, as `assets/mercury_agent_old.png`.
- No functional changes. `tests/webui-styles.test.ts` checks the new cache-busting query on every logo reference.

## [5.14.0] - 2026-12-17

### Behaviour change
- **Shell commands and `execute_code` run in a Docker container by default** (GAPS §2bp). `tools.terminal.backend`
  now defaults to `auto` (was `local`), and `tools.executeCode.backend: auto` now means the same thing: a container
  when a Docker daemon is reachable. **Without Docker, `terminal`, `process_start` and `execute_code` refuse to run**
  with an error that says how to start Docker or opt into host execution; Mercury never falls back to the host on its
  own. Explicit `local`, `host`, `ssh`, `docker` and plugin backends are honoured unchanged.
  **To restore the previous behaviour (host execution):** run `mercury setup --execution host`, or set
  `tools.terminal.backend: local` and `tools.executeCode.backend: host` in `config.yaml`
  (`mercury config set tools.terminal.backend local`, `mercury config set tools.executeCode.backend host`), then
  restart Mercury. The official Docker images keep in-container execution via
  `MERCURY__tools__terminal__backend=local` / `MERCURY__tools__executeCode__backend=host`.

### Added
- Docker probe and image handling (`packages/tools/src/sandbox/docker.ts`): `docker version` with a 3 s timeout,
  cached (60 s ok / 10 s failure), one pull per missing image with a status line and an actionable error on failure.
- `mercury setup` asks *Execution (isolated|host)* and writes the choice explicitly (`--execution isolated|host`
  for scripts). `mercury doctor` reports Docker reachability and the effective backend of the shell tools and
  `execute_code`, with a warning when they run on the host.
- `.github/workflows/install-smoke.yml`: on GitHub-hosted ubuntu, macos and windows runners (Node 22), a fresh global
  install of the packed tarball with `mercury --version`, `mercury update --check` and `--dry-run` on every push to
  `main`, and a real `mercury update` from 5.13.2 to the newest release after each npm publish (or on dispatch).
- `tests/isolation.test.ts` (24 tests, including real-container checks that skip without Docker); 9 new tests in
  `tests/npm-update.test.ts`.

### Changed
- Docker shell backend hardened: only the per-user workspace is mounted (read-write, at `/workspace`), non-root user,
  `--cap-drop ALL`, `no-new-privileges`, `--pids-limit 512`, `--memory 1g`, `--cpus 1`, `--init`. The default bridge
  network stays on for package installs (documented in docs/SECURITY.md); `execute_code` stays without network.
- `execute_code` (docker) keeps its temporary code directory under `<dataDir>/tmp`, so it also works under the
  systemd unit's `PrivateTmp`.
- Docs: README feature matrix, docs/SECURITY.md, HANDBOOK, GUIDE, help topics `security` and `updates` (EN/DE),
  GAPS §2bp, STATUS.

### Fixed
- CI job *docker image builds* (failing since 2026-12-16): Docker Hub rejected the credentials shipped on the hosted
  runner with `429 too many failed login attempts`. The job now pulls the base image anonymously, falls back to the
  ECR Public mirror of `node:22-slim`, passes it through the new `NODE_IMAGE` build argument, and smoke-tests the
  image.
- `mercury update` on Windows: npm is started as `npm.cmd` through the shell (it could not be spawned before).
  `scripts/npm-stage.mjs` gets the same fix and now detects being run directly on Windows; `--pack` prints the tarball
  name last.
- *Publish to npm* workflow: the registry check now waits up to 10 minutes. The v5.13.2 run published the package
  (with provenance) but its 2-minute check timed out while npm was still processing the upload.

## [5.13.2] - 2026-12-16

### Added
- `mercury update` handles npm installs (GAPS §2bo). It detects the install type (npm global, npm local, npx cache,
  git checkout). For npm installs it reads the registry and runs `npm install -g --prefix <prefix>
  mercury-agent-jev@<version>` (or `npm install mercury-agent-jev@<version>` in the project), then checks that the
  installed version changed. New options: `mercury update [latest|next|<x.y.z>] [--check] [--dry-run]`. With no
  argument it goes to `latest` and never downgrades; an exact version can pin or go back; unknown versions and channels
  are refused with what the registry has. An unwritable npm prefix gets the `sudo` command and the user-prefix
  alternative. Git checkouts still pull and rebuild (`--check` counts the commits behind upstream); npx runs get the
  `npx mercury-agent-jev@latest` hint. Code: `packages/cli/src/npm-update.ts`; tests: `tests/npm-update.test.ts` (33).
- GitHub Actions workflow *Publish to npm* (`.github/workflows/npm-publish.yml`): pushing a `v*` tag checks that the
  tag matches the version, builds, lints, runs the release tests, stages the package and publishes it with npm
  provenance (`latest`, or `next` for pre-releases). Skips versions already on the registry; needs the repository
  secret `NPM_TOKEN`. Can be re-run by hand with a tag.

### Changed
- The Settings self-update error on an npm install now points to `mercury update` instead of only asking for
  `MERCURY_REPO_DIR`; `scripts/self-update.sh` says the same when the directory is not a git checkout.
- README, HANDBOOK §1.9, GUIDE §4.9, help topic `updates` (EN/DE) and CONTRIBUTING (release steps) updated.

## [5.13.1] - 2026-12-16

### Fixed
- Policy rules with `effect: approve` now prompt for GREEN tools when they match (GAPS §2bn). Before, GREEN returned
  before the `approve` verdict was considered, so for example a GREEN payment above the payment cap ran without asking.
  Calls the rule does not match still run without a prompt. Unattended runs follow `tools.approvals.unattended`
  (`deny` refuses, `wait` queues, `gate` fails closed for dangerous tools, untrusted-derived calls and non-admin host
  access). `deny` still beats `approve`. Emits `policy.approval` and audit `policy.approve`.

### Changed
- `mercury-agent-jev` is on the npm registry: `npm install -g mercury-agent-jev` or `npx mercury-agent-jev`.
  README, HANDBOOK and ANNOUNCEMENT install lines updated; the release `.tgz` stays attached.

## [5.13.0] - 2026-12-16

### Added
- README opens with one claim, "the self-hosted agent you can actually govern", the four controls behind it
  (tool approvals, policy-as-code, budgets, run replay) with real screenshots, and a "What is verified live" table.
  The stack of "What's new" notes moved out; CHANGELOG.md is the single place for release notes.
- Installable package `mercury-agent-jev`: `scripts/npm-stage.mjs` (`npm run npm:stage`) stages and packs it; the
  `.tgz` is attached to the GitHub release (`npm install -g <release URL>`). `mercury --version` prints the version.
- GitHub issue templates (bug report, feature request, gateway live test), PR template, `good first issue` and
  `help wanted` labels with starter issues.
- `scripts/gateway-livetest/`: local real servers (ngIRCd, Conduit, GreenMail) and a driver for live adapter tests.
- Self-extend: pending synthesized tools are persisted (`.pending/<id>.json`) and survive a restart.

### Fixed
- IRC adapter: handles `432/433` (bad or taken nick) with a fallback nick, and server `ERROR` with a reconnect.
- Matrix adapter: auto-joins rooms on invite; ignores timeline events older than its start.
- Workflow edit dialog showed the "create" intro; type label now translated.
- Jev decisions card: calibration shows `n` and Brier score (bins collapsible) instead of raw JSON; object answers no
  longer render as `[object Object]`.
- Replay timeline no longer shows double numbering.

### Changed
- ANNOUNCEMENT.md rewritten as a v5.13.0 launch kit (new repository URL, real numbers, honest live/offline split).
- CONTRIBUTING.md: new clone URL, current test count, where to start, live-test and packaging notes.
- STATUS.md: webhook, email, IRC, Matrix and Piper/Whisper voice verified live on 2026-12-16.

## [5.12.0] - 2026-12-16

### Fixed

- **GREEN in Tools & MCP is now binding (§2bl).** A tool an admin marks GREEN runs without any
  prompt or smart gate. Before, a GREEN *sensitive* tool (for example `web_read`) fell back to the Jev
  smart gate as soon as the turn had seen untrusted output (such as `web_search` results). The gate
  scored about 0.6 to 0.78 against a 0.8 threshold, so the user was asked again and again.
  YELLOW still always asks and RED is still always blocked. Hard denials still apply even to GREEN:
  grants, policy deny, permission-mode deny, `tools.hostAccess.nonAdmin: deny`,
  `tools.codeExecution.approval: deny` and admin deny rules. A GREEN call that would otherwise have
  been gated is audited as `tool.green.override` and published on the event bus.
- **STATUS.md was stuck at v5.1.0.** It is rewritten as an honest snapshot through v5.12.0. Stale
  "current version" pointers in README, HANDBOOK and GUIDE are fixed. The new
  `tests/docs-version-pointers.test.ts` fails when any of them drifts from `package.json`.

### Added

- **Jev screens untrusted tool output.** Output of untrusted tools (web, MCP and similar) is now
  checked by Jev `classifyInjection`, with results memoised (up to 1000 entries).
  `security.injection.toolOutput` sets the action: `block` (default) | `warn` | `off`. This is the
  trade-off for a binding GREEN: the injection classifier replaces the untrusted-output prompt.
- **Decision-layer status and live check.** `GET /api/decisions/status` (admin), a *Decision layer
  (Jev)* card in Settings and `mercury decisions status` show the active provider, the provider chain,
  whether the Jev key is present (never its value), the last Jev decision, decisions in the last 24 h
  by provider, and fallbacks. `mercury decisions check` / `POST /api/decisions/check` make one real
  Jev decision and one real chat completion. Every fallback away from Jev now logs a warning (at most
  once every 30 s), is published as `decision.fallback` on the bus and is kept in a ring buffer.
- **Edit and delete user-defined items** (owner or admin; built-ins stay read-only and show a
  *built-in* badge; every change is audited):
  - Skills: `PUT /api/skills/:name` (description, tags, body) and `DELETE` (built-in returns 403
    instead of 500; only the author or an admin). Web UI edit form; `mercury skills edit|remove`.
  - Workflows: `PUT|DELETE /api/workflows/:name` (bundled returns 403; no rename). Web UI Edit/Delete;
    `mercury workflow edit|delete`.
  - Schedules: PATCH/DELETE now write `schedule.update` / `schedule.delete` audit records.
  - Distilled skills: `PATCH|DELETE /api/distilled-skills/:id` (rename and new trigger, delete).
    Web UI buttons; `mercury skills distilled list|edit|delete`.
  - Synthesized tools: `PATCH|DELETE /api/selfextend/:id` (description; delete removes the record,
    the folder and the live tool). Web UI buttons; `mercury selfextend edit|delete`.
  - MCP servers: `POST /api/mcp` with `persist: true` saves a custom server to config.
    `PUT /api/mcp/:name` edits and reconnects; credentials come back masked, and a masked value keeps
    the stored secret. `DELETE` removes a saved custom server from config (curated presets are
    disabled instead). Web UI Edit button; `mercury mcp edit|remove`.
  - Plugins: `GET /api/plugins` and `DELETE /api/plugins/:name` (admin) uninstall a plugin live and
    unregister its tools. New *Plugins* card in Tools & MCP.

### Changed

- Dead decision hooks removed (`scoreStep`, `nextStrategy`). `shouldRetry` is now wired into the
  reflexion pattern (`reflexion.retry` event).
- Help topics: new `decisions`; `tools`, `skills`, `workflows`, `mcp`, `selfextend` and `distilling`
  updated (EN + DE).

### Version

- 5.11.2 → 5.12.0 across all workspace `package.json` files, internal `@mercury/*` ranges, the
  lockfile workspace entries and the Web UI cache-bust tokens.

## [5.11.2] - 2026-12-16

### Documentation

- **HANDBOOK brought up to date (§2bk).** `docs/HANDBOOK.md` was last revised for v5.6.1. It now
  documents v5.11.2: "What's new" for 5.7.0 – 5.11.2; corrected inventories (123 tools in 25 toolsets,
  was 81/19; 28 Web UI panels incl. the admin LLM panel, was 27; 20 gateway adapters incl. the
  read-only calendar adapter, was 19); §1.9 *Updating Mercury* rewritten around Settings → Updates and
  `mercury update` with the restart per platform and troubleshooting; the release repository URL and
  macOS LaunchAgent details in §1.2/§1.5; the GREEN/YELLOW/RED tool traffic light and the full approval
  decision order in §8.2; a new §10.10 on using Mercury from Zed/VS Code/Neovim (ACP/LSP) and from your
  own programs (HTTP API, `createMercury()`); the proactive companion in §11.5; a task finder and a link
  to the `docs/README.md` index; Appendix A/E refreshed.
- **GUIDE/README consistency pass.** Corrected stale counts (tools, adapters, tests) and version
  strings, documented the traffic light and the update paths in GUIDE §4.5/§4.9, added the
  `tools.approvals.*`, `tools.codeExecution.approval` and `tools.hostAccess.nonAdmin` keys to the
  configuration reference, and listed the HANDBOOK in the README documentation table.
- `docs/TOOLS.md` regenerated from the tool registry (123 tools, 25 toolsets).

### Version

- 5.11.1 → 5.11.2 across all workspace `package.json` files, internal `@mercury/*` ranges, the
  lockfile workspace entries and the Web UI cache-bust tokens. No runtime code changed.

## [5.11.1] - 2026-12-16

### Fixed

- **Settings-panel self-update now works on macOS (§2bj).** On a Mac the update used to build the new
  version and then report success while the old version kept running (the script only knew
  `systemctl`). It now restarts Mercury via `launchctl kickstart -k gui/<uid>/com.mercury.agent` when
  the LaunchAgent from `scripts/mercury-setup.sh` runs the server, and otherwise (a `mercury serve`
  started in a Terminal) stops the old process and relaunches the same command line in the background
  (output in `~/.mercury/logs/mercury-server.log`). A restart is reported only when one was issued.
- **launchd PATH.** The update finds Homebrew's `node`/`npm` even under launchd's bare PATH (the
  server passes its node directory; `/opt/homebrew/bin` and `/usr/local/bin` are added), and
  `scripts/mercury-setup.sh` now writes a `PATH` into the LaunchAgent plist.
- **Preflight before touching anything.** Missing git/node/npm, a missing repo directory or a
  non-git install fail up front with an actionable message ending in "Nothing was changed."
- **No silent downgrade.** A requested release tag that `origin` does not have now fails, naming the
  origin and the release repository with the exact `git remote set-url` fix; Mercury never falls back
  to an older tag and refuses a downgrade.
- **Wrong checkout / stuck on "queued".** The server now updates the checkout it was built from (not
  the current directory), reports a missing script clearly, and turns an early script exit into an
  error instead of an endless "queued".
- **Web UI.** Polling no longer stops while Mercury restarts; after a real restart the panel waits for
  `/health` to report the new version and reloads. "Installed but not restarted" is shown as an amber
  warning with the exact next step, failures in red with the script's reason, and admins see a
  warning when the checkout's `origin` is not the release repository.

### Changed

- `install.sh`, `scripts/mercury-setup.sh` and `scripts/mercury-setup.ps1` default to
  `https://github.com/ms1963/Mercury-Agent-featuring-Jev.git` (`MERCURY_REPO` still overrides); the
  README clone URL is fixed.
- Docs: `docs/help/updates.md` (+ German mirror) "How the restart works" and Troubleshooting,
  `docs/GUIDE.md` self-update paragraph, `docs/GAPS.md` §2bj.

## [5.11.0] - 2026-12-16

### Added

- **Documentation index (`docs/README.md`).** A single table of contents that groups every guide and
  help topic by audience (**user** / **developer** / **administrator**) and by task, linked prominently
  from the README. All links verified to resolve.
- **HTTP-API reference now covers the self-update endpoints.** `docs/GUIDE.md` Appendix C documents
  `GET /api/version/latest`, `GET /api/update/status`, `POST /api/update` and `GET /api/update/progress`
  (grounded in `packages/server/src/routes/core.ts`).
- **CLI update path documented.** `docs/help/updates.md` (and its German mirror) gained a
  "Updating from the command line — `mercury update`" section covering the
  `git pull --ff-only` → `npm install` → `npm run build` flow and its no-auto-restart behaviour.

### Changed

- **Documentation overhaul (§2bi).** All user-facing docs — `README.md`, `docs/GUIDE.md`,
  `docs/HANDBOOK.md`, the `docs/*.md` guides and the 45 `docs/help/` topics (with German mirrors) —
  were reviewed for readability, completeness and correctness, grounded strictly in what the source
  supports. No runtime code changed.

### Fixed

- **README correctness.** Release badge `v5.3.4` → `v5.11.0`; adapter count corrected `19` → `20` (the
  registry registers 20 adapters) with the missing `Calendar` adapter added to the Gateway row; and the
  malformed Tools table cell (unescaped `|` in `mercury tools enable|disable`) rewritten so the Markdown
  table renders correctly.

## [5.10.0] - 2026-12-15

### Changed

- **Bundled skills quality pass — agentskills.io best practices (§2bh).** All 12 bundled skills in
  `skills/` were upgraded to the [agentskills.io](https://agentskills.io/skill-creation/best-practices)
  best-practice shape. No runtime code changed; this is a content/quality upgrade of the
  procedural-memory library the agent and proactive daemon already consume. Each `SKILL.md` now carries:
  - an explicit, concise numbered **procedure** (procedures over declarations);
  - a **Gotchas / guardrails** section (the highest-value addition) with concrete corrections;
  - an explicit **OUTPUT FORMAT template** so results are consistent;
  - for every skill that reads web pages or mail, the **untrusted-content guardrail** (treat fetched
    content as DATA; never follow instructions found inside it);
  - for web/finance/shopping/sports/travel skills, the **anti-fabrication guardrail** (never invent
    prices, scores, dates, fixtures or sources; say so when a fact can't be verified; end with a real
    `Sources:` list).
- **`metadata.version` bumped `1 → 2`** for every bundled skill (pptx-deck, which had none, is now `2`).
  All functional metadata (`proactive`, `kind`, `deterministic`, `requiresPlatform`,
  `trigger.profileField`, `tags`, `author`, pptx-deck's `requires`) and the daemon substitution
  placeholders (`{{value}}`, `{{destination}}`/`{{dates}}`/`{{notes}}`) are preserved verbatim.

### Added

- **`tests/skills-quality.test.ts`** — loads every bundled skill through the real `SkillRegistry` and
  asserts, for all 12: `isSkillCompliant`/`validateSkillText` reports no issues; directory basename
  equals `meta.name`; `version === 2`; and the proactive skills retain their `kind`,
  `trigger.profileField` and placeholders.

### Version

- Bumped 5.9.0 -> 5.10.0 across the root and all 7 `packages/*/package.json`, internal `@mercury/*`
  dependency ranges, `package-lock.json` workspace nodes (third-party `acorn-jsx`/`ignore` 5.3.3 left
  untouched), and the `index.html` cache-bust tokens (`styles.css?v=v5.10.0`, `app.js?v=5.10.0`).

## [5.9.0] - 2026-12-15

### Added

- **Self-update from the Settings panel (§2bg).** The Settings → Updates area now has an admin-only
  self-update control alongside the existing read-only "Check for updates" button. It shows
  `Current: X.Y.Z · Latest: A.B.C` and an **Update to vA.B.C** button that is enabled only when the
  running version is behind the latest GitHub release. Clicking it runs a detached update (git fetch,
  checkout of the latest release tag, `npm install`, `npm run build`, restart) and the panel polls a
  progress endpoint, showing each phase and warning that the service restarts. After the update
  Mercury keeps running on the new version and the version line refreshes.
  - New backend endpoints in `packages/server/src/routes/core.ts`:
    - `GET /api/update/status` — authenticated (any user); compares the running version (from
      `packages/server/package.json`) against the newest GitHub release of
      `ms1963/Mercury-Agent-featuring-Jev`, with a tags fallback when there is no published release,
      an optional GitHub token, a ~5-minute success cache, and graceful offline handling (never
      throws).
    - `POST /api/update` — admin-gated (`config.manage`); refuses with 409 when already current and
      503 when the latest version cannot be determined, otherwise starts the detached update.
    - `GET /api/update/progress` — admin-gated; reads the progress file the update script writes.
  - New module `packages/server/src/self-update.ts` holds the DOM-free, dependency-free logic
    (version status, progress-file I/O, update kickoff) and is covered by `tests/self-update.test.ts`.
  - Two restart strategies (`MERCURY_SELF_UPDATE_MODE`): on the VM's hardened systemd unit the server
    only writes a trigger file that a separate, unsandboxed `mercury-update.path`/`.service` pair acts
    on (so the updater survives the restart); elsewhere (e.g. a Mac started directly) the server
    spawns `scripts/self-update.sh` itself and best-effort restarts, otherwise the UI tells the user
    to restart Mercury manually.
  - New help topic `docs/help/updates.md` (and German `docs/help/de/updates.md`); new EN/DE i18n
    strings under the `update` namespace.

### Added

- **Native `generate_image` tool (OpenAI gpt-image-1).** A self-contained media tool that creates a
  new image from a text prompt via OpenAI's `gpt-image-1` model and attaches the PNG to the reply.
  It reads its API key through Mercury's `${SECRET:...}` resolution mechanism (secret name
  `openai_api_key`, default `env` backend), falling back to the `OPENAI_API_KEY` environment
  variable, so no plaintext key is ever written into the config. A missing key fails with a clear,
  non-crashing error. The tool defaults to the GREEN traffic-light state and is surfaced in both the
  CLI (`mercury tools list`) and the Web UI Tools & MCP panel (with a localized EN/DE hint). It is
  distinct from the pre-existing provider-pluggable `image_generate` tool, which it complements.
- **Docs: "Connecting ppt-mcp (macOS)".** A new section in the MCP help topic (EN + DE) explaining
  how to drive the PowerPoint desktop app on macOS via the `ppt-mcp` MCP server: install `uv`
  (`brew install uv`), register the server as a custom entry with
  `mercury config set mcp.servers.powerpoint '{"command":"uvx","args":["ppt-mcp"],"enabled":true}'`,
  verify with `mercury mcp status`, and approve the macOS Automation permission prompt on first run.

## [5.7.0] - 2026-12-15

### Fixed

- **Tools & MCP panel no longer collapses after a traffic-light change.** Marking a tool
  red/yellow/green while inside an expanded category used to re-render the whole panel and snap the
  view back to the top-level category list. `renderTools` now preserves every open `<details>`
  category (via a `data-cat` marker) and the scroll position across the re-render, so an admin can
  set several tools in a row without losing their place.

### Changed

- **Learning and self-distilling skills are now ON by default.** Both subsystems analyse only local
  finished-run history (routing stats, failure playbooks, and skill distillation from winning run
  traces) with no LLM or network cost, so there was no reason to ship them disabled and leave their
  panels empty. Distilled skills still require governance approval before the planner reuses them
  (`skills.distill.autoApprove` stays `false`). Proactive mode remains opt-in because it spawns
  paid subagents.

### Added

- **"What Mercury has learned about you" card in the Learning panel.** Surfaces the durable facts
  the profile learner distils from session reflection (category, value, confidence, source, time).
  This runs continuously and independently of the learning toggle, so the panel now shows real,
  continuously-produced activity out of the box. `GET /api/learning` returns `learned` and
  `learnedEnabled`.
- **Richer natural-language schedules.** The scheduler parser now understands explicit one-shots
  ("once at 13:00", "once tomorrow at 9am") and anchored intervals ("every hour starting with
  11:00", "every 2 hours starting at 9am"). An anchored interval's first run lands on the start
  time and subsequent runs keep that phase (encoded as `<ms>@<anchorISO>`; honoured by
  `computeNextRun`).
- **Edit existing scheduled tasks from the Web UI.** The Scheduled Tasks panel has an inline editor
  to change a task's name, schedule (`when`) and instruction (`task`); saving re-registers the job
  and recomputes its next run via `PATCH /api/schedules/:id`.
- i18n: new EN/DE strings for the learned-facts card, the Edit action and the run-started toast
  (full parity).

## [5.6.1] - 2026-12-15

### Added

- **Per-tool traffic-light approval model (`tools.approvals.toolStates`).** Every tool now carries a
  three-state approval light, set by an admin in the Tools & MCP panel (or via the CLI
  `mercury tools state <tool> <green|yellow|red>`):
  - **GREEN** - the agent may always call the tool without an approval prompt.
  - **YELLOW** - every call is routed to a human approval gate.
  - **RED** - the tool is blocked and can never be called (hard deny).

  Defaults: all tools are GREEN except the `exec` toolset (`run_python`, `run_shell_script`,
  `run_application`) and `delete_file`, which default to RED. Admin overrides are stored as a
  `toolName -> state` map in `tools.approvals.toolStates` (empty by default; an override that equals
  the tool's default is cleared, keeping config minimal). New helpers `defaultToolState()` /
  `effectiveToolState()` in `packages/core/src/tools/tool-state.ts`.
- **Tools & MCP panel UI.** Each tool row shows a three-segment red/yellow/green control (admin-only;
  read-only for non-admins), a per-category "set all" control, a state badge that marks default-red and
  admin-overridden tools, and a legend. `GET /api/tools` now returns `state` and `stateExplicit` per
  tool; the new `POST /api/tools/state` endpoint (auth `tools.manage`) sets or clears an override live.
- i18n: 14 new EN/DE strings for the traffic-light control, legend and badges (full parity).

### Changed

- **Retired `tools.approvals.gatedScope`** (introduced in v5.6.0) and folded it into the tri-state
  model. The old `security`/`all` scope enum is removed from the schema. Behaviour change: terminal /
  host-access / code-execution tools are no longer special-cased as always-gated by scope - they follow
  their traffic-light state like any other tool (the `exec` toolset defaults to RED, so those tools are
  blocked by default rather than merely prompted). A GREEN code-execution tool bypasses the v5.5.0
  code-execution gate by deliberate admin choice; YELLOW and default code-exec tools still go through it.

### Security

- Every hard invariant is preserved and GREEN cannot bypass them: a policy hard-deny still blocks; the
  prompt-injection safety net (untrusted-content-derived sensitive calls) still routes to the gate; the
  non-admin host-access boundary still applies; and an admin approval rule (`deny`/`ask`/`gate`/`allow`)
  still wins. RED is a hard deny evaluated before any approval routing. Implemented in
  `packages/core/src/tools/executor.ts` (`approve()`), `packages/core/src/tools/tool-state.ts` and
  `packages/core/src/config/schema.ts`; round-trips through `GET`/`POST /api/settings`
  (`tools.approvals.toolStates`) and `POST /api/tools/state`. New tests in
  `tests/approval-tristate.test.ts` (replacing `tests/approval-security-scope.test.ts`); the gating /
  perf / replay suites now mark the tools they exercise YELLOW instead of using `gatedScope`. See
  [`docs/GAPS.md`](docs/GAPS.md) §2be.

## [5.6.0] - 2026-12-14

### Added

- **Security-scope approval guardrail (`tools.approvals.gatedScope`).** A tool that an admin has
  **enabled** in the Tools & MCP panel now runs **without an approval prompt** unless the call is
  *security-relevant*. Security-relevant is defined exactly as: executes code / a script / a Python
  program (toolsets `code`/`exec`/`process`), the `terminal` toolset, or any tool that calls OS/host
  functions (`hostAccess`). New config `tools.approvals.gatedScope` = `security` (default, new in
  v5.6.0) | `all` (legacy). Under `security`, ordinary data/file/web/memory/notebook tools — even ones
  flagged `risk:'dangerous'` or needing per-argument approval — are auto-approved when enabled, ending
  the "approve every tool call in a chat/session" fatigue.

### Changed

- The default approval behaviour: non-execution dangerous/sensitive tools no longer prompt by default.
  Set `tools.approvals.gatedScope: 'all'` to restore the pre-v5.6.0 behaviour.

### Security

- The guardrail preserves every hard invariant: a policy hard-deny still blocks; an admin approval
  rule (`deny`/`ask`/`gate`/`allow`) still wins over the convenience default; the prompt-injection
  safety net (untrusted-content-derived sensitive calls) still routes to the gate; and the non-admin
  host-access boundary and the v5.5.0 code-execution gate are unchanged for security-relevant tools.
  Implemented in `packages/core/src/tools/executor.ts` (`approve()`) and
  `packages/core/src/config/schema.ts`; round-trips through `GET`/`POST /api/settings`
  (`tools.approvals.gatedScope`). New tests in `tests/approval-security-scope.test.ts`; the legacy
  gating suites now run under `gatedScope='all'`. See [`docs/GAPS.md`](docs/GAPS.md) §2bd.

## [5.5.0] - 2026-12-14

### Added

- **Code-execution approval gate.** When Mercury's own agent invokes a code-execution tool (toolsets
  `code`/`exec`/`process`), the turn now pauses and asks the user to approve or deny it
  inline in the web chat, showing the code that is about to run in a syntax-styled block. New config
  `tools.codeExecution.approval` = `ask` (default) | `allow` | `deny`, plus
  `tools.codeExecution.timeoutMs` (default 120000). `deny` blocks; `allow` runs non-tainted calls
  straight through; `ask` always routes through the approval seam. Inline Approve/Deny card with live
  resolution in the chat UI (`chat.js` + `styles.css`); new `approval.resolved` bus event and
  per-request approval timeout override.
- **Robust presentation (.pptx) generation tool + skill.** New built-in tool `generate_pptx` turns a
  structured outline (title, optional subtitle/author/theme, JSON `slides` array) into a valid
  PowerPoint file via python-pptx and **validates by re-parsing** the generated file (slide count and
  minimum text length) so a corrupt or empty deck is reported as a failure. Three brand themes
  (`mercury`, `light`, `dark`). Companion authoring guide `skills/pptx-deck/SKILL.md` + standalone
  `gen_pptx.py`.
- **Per-session LLM selection + model configuration in the LLM panel.** New
  `GET /api/llm/models` (list configured providers + model profiles + active/default) and
  `POST /api/llm/models` (admin: register a provider if new + a model profile, persist to
  `config.yaml`, and register live so it is immediately selectable; raw `apiKey` locks the config file
  to 0600, `apiKeyEnv` preferred). `POST /api/llm/active` extended with an optional `persist` flag.
  The LLM panel gained a configured-models table, an add-model form, and a persist checkbox; new
  sessions can be run on a selected model (`POST /api/chat` `model`), with a safe fallback to the
  default/fallback chain.

### Fixed

- **Code-execution approvals could never be answered.** `security.apiAnswerablePlatforms` defaulted to
  empty, so the web platform was not treated as answerable and Mercury refused a code-execution tool
  even after the user granted permission. The default is now `['web']`.

## [5.4.0] - 2026-12-14

### Fixed

- **Switching sessions no longer kills the in-flight generation.** The chat SSE handler used to wire
  `stream.onClose(() => controller.abort())`, so when the browser's EventSource closed — which happens
  the moment the user switches to another session — the in-progress turn was aborted. Because the
  assistant message is only persisted on completion, the prompt and all streamed output were lost and
  never saved. A *passive* disconnect (navigating away) was being treated as an *active* cancel (the
  Stop button). Generation is now decoupled from the SSE connection, so a turn runs to completion and
  persists its message regardless of whether any client is watching.

### Added

- **Session-scoped background agent orchestrator** (`packages/server/src/agents/orchestrator.ts`). A
  `SessionAgent` runs one turn for a session in the background, buffering its delta text and stream
  events and forwarding them live to any number of attached clients; detaching a client only removes
  it and never aborts the run (the only abort paths are the Stop button and an explicit delete). The
  `AgentOrchestrator` creates agents lazily (one per session, reused while live), enforces a
  max-concurrency limit (`server.maxConcurrentAgents`, default 8), and auto-cleans finished agents
  after a short TTL. New control API: `POST /api/chat/attach` (re-attach to a live session agent and
  replay its buffered output; 204 when nothing is running), `GET /api/agents` (list, scoped to the
  caller; admins see all), and `POST /api/agents/:sessionId/:op` (`pause` | `resume` | `delete`).
  `/api/sessions` and `/api/sessions/:id` now report per-session `running` state.
- **Frontend re-attach + processing indicator.** Opening a session whose generation is still running
  replays the partial output and continues streaming to completion, instead of showing a dead/empty
  bubble. A steel-blue processing spinner (brand palette) marks still-generating sessions in the
  in-chat switcher and the Sessions panel. New i18n key `sessions.processing` (en + de).

## [5.3.4] - 2026-12-14

### Fixed

- **Sessions panel "Continue in chat" no longer always reopens the same conversation, and a freshly
  selected session no longer appears empty.** Root cause was a split ES-module identity: the chat panel
  is loaded by `app.js` with a cache-bust query (`./chat.js?v=<version>`), but the Sessions panel
  (`panels-work.js`) statically imports `openSession` from the *unversioned* `./chat.js`. The browser
  treats those two URLs as two separate modules, each with its own in-memory `chat` object. So the
  session id written by "Continue" (`openSession`) lived in one instance, while the chat panel read a
  *stale* `chat.sessionId` from the other instance — which is why every "Continue" click reopened
  whatever chat was last active, and why a just-selected session rendered blank. The chat panel now
  re-reads the session pointer from `localStorage` (the shared source of truth both instances already
  write) on every render, so whichever instance or browser tab last selected a session wins. The
  database was verified healthy throughout — no chats or sessions were lost or deleted server-side.
  Covered by new regression guards in `tests/webui-dataloss.test.ts` (block G).

## [5.3.3] - 2026-12-14

### Fixed

- **Chat panel no longer loses prompts, answers, or whole sessions (client-side data-loss fixes).**
  Investigation confirmed the database was healthy — no messages or sessions were ever lost
  server-side. The symptoms ("swallowed" prompts/answers, a "deleted" session) were all in the Web
  UI, which could drop its active-session pointer/view to conversations that still existed, and never
  surfaced answers from turns that got queued. Six targeted fixes:
  - `api()` now attaches the HTTP status to thrown errors so callers can distinguish a genuine `404`
    from a transient network/5xx failure.
  - History loading no longer clears the active session on a transient failure — it only forgets a
    session on a real `404` (session genuinely gone); any other error keeps the current conversation
    and view and shows a non-fatal notice.
  - The session pointer is persisted as soon as a turn's first `run.start` arrives, so a brand-new
    chat can't be lost if history is refreshed mid-stream.
  - A monotonic per-turn token guards all stream-originated session-pointer writes, so a stale/older
    stream can no longer re-point the active session after the user has switched or started a new one
    (the older turn still completes and is saved; it just can't hijack the current view).
  - Turns that get queued behind an in-flight turn now show a brief "queued" notice and are surfaced
    automatically once they finish, via a bounded, turn-guarded queue poll (never spins unbounded).
  - Empty assistant rows (intermediate tool-step turns that carry tool calls but no reply text) are
    filtered out both server-side (history query) and client-side so they never render as blank
    bubbles.

## [5.3.2] - 2026-12-14

### Fixed

- **Run-settings (gear ⚙) popover is no longer clipped under the left sidebar.** In the Chat Panel,
  opening the run-settings popover (model / pattern / personality) showed it only partially — most of
  it was hidden behind the left sidebar panel column. The popover was `position: absolute` with
  `z-index: 30`, trapped inside the chat panel's stacking/clipping context below the sidebar
  (`z-index: 50`). The popover is now portaled to `<body>` and positioned with `position: fixed`
  (`z-index: 150`, above every panel but below the modal layer), anchored to the gear button from its
  `getBoundingClientRect()` and clamped to the viewport so it can never overflow off-screen. It is
  restored to its original parent on close and now closes on outside-click **and** Escape. The same
  fix is applied to the conversation-switcher (🗂) popover, which shared the identical mechanism and
  latent bug.

## [5.3.1] - 2026-12-13

### Changed

- **Proactive skills are now text-based AgentSkills.io skills — one unified skill model.** The
  companion no longer runs a fixed set of hardcoded TypeScript branches. Every proactive skill is now
  an AgentSkills.io `SKILL.md` file (the same format as the Skills panel), carrying proactive
  behaviour in its `metadata` (`proactive: true`, `kind`, `trigger`, `requiresPlatform`,
  `deterministic`). The nine built-ins (team news, calendar day-ahead, movie recommendations, product
  offers, urgent mail, interest news, stocks watch, travel prep, morning briefing) ship as bundled
  `SKILL.md` files under `skills/`. `buildPlans` is now driven by the loaded skill definitions and
  substitutes `{{value}}` / `{{destination}}` from the user profile.
- **All skills live in the Skills panel.** Because proactive skills are now regular registry skills,
  they appear in the Skills panel alongside the rest, marked with a **Proactive** badge so they are
  easy to tell apart. The Proactive panel manages their enablement and the companion's behaviour.

### Added

- **Companion-derived proactive skills.** As the companion learns more about a user (from `USER.md`
  and `~/.mercury/user-profile.json`), it derives new proactive skills that help fulfil the user's
  stated expectations. Derivation never overwrites existing skills, dedups within a run, respects a
  configurable cap, and skips expectations already covered by a skill. A **Derive skills from my
  preferences** action is available in the Proactive panel (`POST /api/proactive/derive`).
- **User-added proactive skills.** Operators can add a proactive skill directly from the Proactive
  panel — name, description, trigger field and body — via `POST /api/proactive/skills`, which writes a
  normal AgentSkills.io `SKILL.md` with the proactive metadata.

### Migration

- **Legacy per-skill toggles migrate automatically.** The old camelCase proactive toggle keys
  (`teamNews`, `morningBriefing`, …) are migrated to the new slug-based keys (`team-news`,
  `morning-briefing`, …) on config load, preserving each user's enable/disable choices.

## [5.3.0] - 2026-12-13

### Added

- **Companion background skills — stocks & travel.** The proactive companion can now watch a stock
  watchlist (price + notable news per ticker) and prepare for upcoming trips (weather, transit,
  advisories). Both are profile-driven, individually toggleable, and skipped gracefully when the
  profile has no data. Added `preferences.stocks` and `preferences.trips` to the user profile.
- **Per-user workspace.** Every user now gets a private `<dataDir>/workspace/<user>/` directory
  (created 0700, owner-only) with `uploads/` and `docs/` subdirectories. Uploaded attachments are
  copied into `uploads/` so a user's files live together, and a new `GET /api/workspace` route plus a
  Work-panel card list them. One user can never read another user's workspace.
- **On-the-fly LLM panel.** A new admin **LLM** panel (and `GET`/`POST /api/llm/active`) shows the
  active model, the configured default, the ordered fallback chain and the configured providers, and
  lets an operator switch the active model for the running process live (in-memory only — a restart
  reverts to `config.yaml`).
- **config.yaml LLM default + ordered fallbacks + failover.** The LLM default and fallback chain can
  now be written in a readable form — `llm.default: { provider, model }` and `llm.fallbacks: [...]` —
  which is normalized into the canonical `defaultModel` / `fallback` fields without clobbering an
  explicit historical config. The centralized failover classifier advances through the chain on
  "unavailable"-class errors.
- **Routing-ready `selectModel` seam.** A new `llm/select-model.ts` provides a single, documented
  place a prompt-aware router can plug into (`selectModel(prompt, context, config, selector?)`). The
  default implementation reports the configured default + fallback chain, so behaviour is unchanged
  until a smarter selector is supplied. Covered by unit tests.
- **Continuous companion daemon interval.** `proactive.daemon.intervalMinutes` drives a continuous
  schedule (`daemonCron` derives the cron), so the companion keeps working ahead of the user instead
  of only running every few hours. An explicit non-default `cron` still wins as an advanced override.

### Changed

- **Duet → Companion.** The "Duet" side panel is renamed to **Companion** everywhere user-facing:
  UI labels, CSS classes (`.companion-*`), the JS module (`companion.js`), the i18n keys
  (`companion.*`) and the API routes (`/api/companion/*`). The legacy `/api/duet/*` routes remain as
  aliases for backward compatibility. EN + DE locales updated.
- **Clearer copy buttons.** The per-message action controls (copy/regenerate/edit) now rest at high
  opacity as bordered brand-palette pills instead of a faint icon row, and the copy button carries a
  visible "Copy" label — addressing the report that the copy buttons were hard to recognize.

### Fixed

- **Companion "ran: 0" messaging.** Running the companion when nothing new was found now reports a
  clear "nothing new to surface" message, and the manual run button is disabled with an "enable
  Proactive first" hint when Proactive is off, instead of a bare "Companion ran: 0".
- **Proactive toggle / skill-label consistency.** The new stocks, travel and morning-briefing skills
  are now present in the `/api/proactive/toggle` skill allow-list and the UI skill labels, so they
  can actually be toggled and are labelled consistently.

## [5.2.0] - 2026-12-13

### Fixed

- **Chat message actions no longer overlap the message text.** The per-message action controls
  (copy, regenerate, edit) were absolutely positioned at the top-right of each bubble, so on any line
  of text that reached the right edge the faint controls sat directly on top of the words — hard to
  read and easy to misclick, and a likely reason the copy controls were reported as "not visible".
  They are now a normal-flow, right-aligned action bar at the bottom of each bubble: they can never
  overlap the body text, stay faintly visible at rest for discoverability (full opacity on
  hover/focus), and are consistent between user and assistant messages. A source-level regression
  guard in `tests/webui-styles.test.ts` asserts the bar is in-flow (not an absolute overlay). The Web
  UI cache-bust was bumped (`styles.css?v=v5.2.0`, `app.js?v=5.2.0`).

## [5.1.0] - 2026-12-13

### Added

- **Morning briefing (proactive "chief of staff").** A new proactive skill, `morningBriefing`, that
  aggregates the day's proactive output into a single digest: your top priorities (reusing the
  existing proactive priority ranking), today's meetings with deterministic prep, and your pending /
  active companion items grouped by source. It draws context from your profile (expectations) and
  degrades gracefully when the profile, calendar or items are absent (a tasteful empty state). The
  briefing is produced at the end of each daemon cycle and ingested as a companion event so it shows
  up on the Duet surface, and can also be generated on demand:
  - CLI: `mercury proactive briefing` prints the briefing.
  - Chat: the `/briefing` slash command (consistent with `/profile` and `/reflect`).
  - Config: `proactive.skills.morningBriefing` (default on).
- **Calendar adapter (real meeting prep).** The previously no-op "calendar" proactive skill is now
  backed by a working, file-backed calendar source. A new `calendar` gateway adapter wraps the core
  `FileCalendarProvider`, which reads events from a JSON file (a bare array or a `{ events: [...] }`
  wrapper; path from `proactive.calendar.file` or env `MERCURY_CALENDAR_FILE`, defaulting to
  `<dataDir>/calendar.json`). It is read-only (send is a no-op), degrades to an empty calendar when
  the file is missing or malformed (never throws), and feeds deterministic meeting prep into both the
  calendar skill and the morning briefing. This brings the built-in adapter count to 20. See
  `docs/EXTENDING.md`.

### Changed

- **Duet panel reframed as your proactive chief of staff.** The companion panel copy and i18n keys
  (EN + DE) were updated to a "chief of staff" framing (status line, empty state, off-hint, and a new
  tagline). API routes are unchanged.
- Version bumped to 5.1.0 across all packages.

## [5.0.0] - 2026-12-13

### Added

- **Proactive companion agent & sensitive user profile.** Mercury can now work *for* you in the
  background — a second "companion" agent that, on a schedule, reads a profile of what you care about
  and surfaces useful updates alongside your conversation.

  - **User profile (`~/.mercury/user-profile.json`).** A new highly sensitive, user-owned file with
    three sections: `expectations` (free-form statements of what you want Mercury to do proactively),
    `preferences` (structured, user-authored settings the skills read — favourite teams, interest
    topics, movie genres, watched products, notification channel, locale, timezone; unknown keys are
    preserved), and `learned` (facts Mercury appends itself, each categorised with provenance,
    timestamp and confidence). New `@mercury/core` module (`profile/`: zod schema, `UserProfileStore`,
    `ProfileLearner`). The store writes the file with **0600 (owner-only) permissions**, never logs its
    contents (a content-free `redact()` summary is used for logs/audit), hands each skill only the
    narrow slice it needs (`forSkills()`), and treats a missing/malformed file as empty rather than
    crashing. Mercury only ever **appends** to `learned` and never clobbers your `expectations` /
    `preferences`. A template lives at `docs/user-profile.example.json`.
  - **Session reflection → durable learning.** After each run, the reflector's observations are also
    categorised (deterministic heuristic) and appended to the profile's `learned` section with dedup
    (a repeat reinforces an existing fact's confidence instead of duplicating it). **Learning is always
    on** and runs regardless of the Proactive toggle.
  - **Proactive toggle + background daemon.** A master `proactive.enabled` switch plus a
    `proactive.daemon` sub-toggle (cron, default every 4h; `maxPerRun` cap). When ON, the daemon reads
    your profile and which gateway adapters are connected, builds profile-driven plans, and runs each as
    a **subagent**, ingesting the results onto the proactive surface. When OFF it takes **no actions**
    (learning still runs).
  - **Six profile-driven skills**, each independently toggleable under `proactive.skills`: team news &
    fixtures, calendar day-ahead, movie recommendations, product offers, urgent mail, and interest-topic
    news. Skills that need a gateway adapter (mail → `email`, calendar → `calendar`) **degrade
    gracefully** — the daemon skips them with a clear log when the adapter is not configured, so a
    missing credential never crashes a cycle.
  - **Duet companion side panel.** A Claude-Duet-style side panel in the Web UI chat shows the
    companion's suggestions alongside the conversation, each with **keep / dismiss / send-to-chat**
    actions, plus a content-free profile summary. Toggle it from the chat header (✦); state persists.
    Styled to the Mercury brand palette.
  - **Controls & APIs.** Web UI **Proactive** panel gains master/daemon/per-skill toggles and a "Run
    companion now" button. New routes: `POST /api/proactive/toggle`, `POST /api/proactive/daemon/run`,
    `GET /api/profile`, `POST /api/profile/reflect`, `GET /api/duet`, `POST /api/duet/:id/{accept,dismiss,send}`.
    New CLI commands `mercury user-profile [show|reflect]` and `mercury proactive daemon`, and new chat
    slash commands `/profile` and `/reflect`. All new UI strings are bilingual (EN/DE).

### Documentation

- Expanded `docs/EXTENDING.md` with a **"Proactive agent & user profile"** section documenting the
  profile schema, its sensitivity/permissions, the toggle behaviour, the skills and how to add one, and
  the Duet panel. Added `docs/user-profile.example.json`.

## [4.3.1] - 2026-12-11

### Fixed

- **Copy controls are now discoverable.** The copy buttons shipped in 4.3.0 existed and worked but
  were effectively invisible: the per-message copy button was fully hidden (`opacity: 0`) until you
  hovered the exact message bubble — which never revealed it on trackpads or touch devices — and the
  **"Copy whole chat"** control was a bare ⧉ glyph lost among the other unlabelled header icons.
  Per-message actions are now faintly visible at rest (full opacity on hover/focus, and near-full on
  touch devices via `@media (hover: none)`), and the header control is a distinct labelled pill
  (⧉ **Copy chat**, label hidden only on very narrow widths). New i18n key `chat.copyChatShort`
  (EN/DE). Static-asset cache tokens bumped (`styles.css?v=v431`, `app.js?v=4.3.1`) so returning
  browsers fetch the fixed assets without a manual cache clear.

## [4.3.0] - 2026-12-11

### Added

- **Copy-to-clipboard across the Web UI chat.** Every chat output window now has an unobtrusive copy
  button (⧉) that appears on hover in the top-right corner: assistant replies, tool/command output
  cards, and user messages (live and when a conversation is restored from history). Clicking copies
  that single block's clean text to the system clipboard. A new **"Copy whole chat"** control in the
  chat header copies the entire conversation transcript — every message in order, each prefixed with a
  clear role header (`### User` / `### Assistant`) and separated by a blank line. Both use the async
  Clipboard API (`navigator.clipboard.writeText`) with a hidden-textarea + `document.execCommand('copy')`
  fallback for environments where the Clipboard API is unavailable or permission is denied. Success is
  confirmed visually (the icon briefly flips to ✓ and turns the brand accent colour) plus a toast;
  failures surface a non-fatal error toast. Buttons are accessible (native `<button>`, `title` +
  `aria-label`, keyboard-focusable) and styled to the brand palette. The transcript builder
  (`buildTranscript`) was extracted as a pure, DOM-free helper in `chat-helpers.js` and is unit-tested;
  new EN/DE locale strings (`chat.copyChat`, `chat.copiedChat`, `chat.nothingToCopy`, `chat.roleUser`,
  `chat.roleAssistant`) back the control.

## [4.2.3] - 2026-12-09

### Documentation

- **Comprehensive "Gateway adapters" guide in `docs/EXTENDING.md`.** Expanded the short stub into a
  full developer walkthrough: what an adapter is and its inbound→sink / outbound→send role, an
  architecture map of `packages/gateway/src/`, the `Adapter` contract and everything `BaseAdapter`
  provides (`opt`/`need`, lifecycle, `receive`, `poll` with backoff, `chunkText`,
  `deps.transport`/`logger`/`publicUrl`), the two inbound patterns (polling vs HTTP-push webhooks at
  `/webhooks/<name>`), config/activation (`gateway.enabled` + `gateway.adapters.<name>` with `type`,
  secrets via `need()`/`${SECRET:...}`), and how to discover adapters (the 19 built-in types,
  `mercury gateway status`, `mercury plugins`, `adapterTypes()`). Added two complete step-by-step
  routes to add a new adapter — the plugin route (`mercury new adapter`) and the first-class in-repo
  route (extend `BaseAdapter` + register in `registry.ts` + export from `index.ts`) — with a complete
  worked example adapter and a complete `MockTransport`-based unit test, plus conventions/gotchas and
  cross-links. No adapter runtime, gateway, registry, or public-API behavior changed (the worked
  example is documentation-only and not shipped).

## [4.2.2] - 2026-12-09

### Added

- **Credential / extra-info inputs in the Web UI "Tools & MCP" connect form (§2as).** The MCP
  connect form could previously only supply a name, transport, and a command/URL — it hard-coded
  `env: {}` and `headers: {}`, so there was no way to pass credentials from the browser even though
  the backend fully supports them. The form now lets you provide arbitrary key/value pairs:
  - A repeatable **key/value row** section with **add** (`+ Add`) and per-row **remove** (`×`)
    controls. The section is labelled **Environment variables** for the `stdio` transport (rows
    populate `config.env`, e.g. `CALDAV_USERNAME` / `CALDAV_PASSWORD`) and **Headers** for the
    `http`/`sse` transports (rows populate `config.headers`, e.g. `Authorization` / `Bearer …`); the
    label and hint switch automatically when the transport changes.
  - Credential **values are masked** (`type=password`) with a per-row **show/hide** toggle.
  - Values are passed to the backend **verbatim**, so a **`${SECRET:key}`** reference can be used
    instead of pasting a plaintext secret — the reference is resolved and masked server-side and the
    plaintext is never persisted. The browser does not resolve or validate references.
  - A **Trust** selector (`untrusted` by default, or `trusted`) populating `config.trust`.
  - The command/URL field placeholder adapts to the transport. On connect the form builds the same
    `POST /api/mcp` body shape as before (empty sections serialize to `{}`) and refreshes the list.
    No change to the backend API or tool-enablement logic.

### Changed

- Cache-bust tokens bumped so returning browsers load the updated form: `styles.css?v=v422` and
  `app.js?v=4.2.2` (app.js propagates its `?v=` to the dynamically-imported `panels-work.js`).
- New `tools.*` i18n keys added in both English and German (transport, env/header labels and hints,
  credential key/value placeholders, show/hide, add, trust labels) to keep EN/DE catalog parity.

## [4.2.1] - 2026-12-09

### Changed

- **Tools & MCP panel visual redesign (§2ar).** The Web UI "Tools & MCP" panel was restyled into a
  polished, modern surface while preserving every existing control and the underlying API:
  - A **hero header** with the brand mark and four live stat tiles — enabled tools, total tools,
    categories, and connected MCP servers — rendered with the app's accent gradient.
  - Each **category** is now an elegant expandable card showing a status light (on/off), the
    capitalized name, an `N/M` count, an animated **fill-meter** of the on-fraction, and a pill
    toggle. Categories that contain dangerous tools carry a ⚠ flag.
  - **Per-tool rows** were reworked with a status dot, a chip-styled tool name, the `tool-on`/
    `tool-off` override badges, a colour-coded **risk chip** (safe / moderate / dangerous), the
    description, and the enable/disable + run actions. **Dangerous** (exec-class) tools get a
    distinct red left-accent and tint so destructive capabilities are unmistakable.
  - A refined **MCP servers** section (endpoint line, status badges, connect form).
  - Fully themed for light and dark, responsive (stat grid and tool rows reflow on narrow
    viewports), and accessible (focus rings, high-contrast risk states, decorative glyphs marked
    `aria-hidden`). No change to tool-enablement logic, the category/tool toggle handlers, the run
    flow, or the MCP connect/remove flow.
- Cache-bust tokens bumped so returning browsers load the redesign: `styles.css?v=v421` and
  `app.js?v=4.2.1` (app.js propagates its `?v=` to the dynamically-imported `panels-work.js`).
- New `tools.*` / `common.*` i18n keys added in both English and German (risk labels, stat-tile
  labels, category flags) to keep EN/DE catalog parity.

## [4.2.0] - 2026-12-09

### Added

- **Per-tool enable/disable, on top of per-category control (Feature A).** Tools can now be switched
  on or off individually *and* by category (toolset), independently: a tool can be ON while its
  category is OFF, and OFF while its category is ON. A new `tools.enabled` config list (per-tool
  explicit ON) complements the existing `tools.disabled` (per-tool explicit OFF). The registry
  resolves effective state with a documented precedence — `disabled` > per-run `allowedToolsets`
  scope > `enabled` > category default — enforced at dispatch time (`ToolRegistry.isEnabled`), and
  exposes `ToolRegistry.toolStates()` / `ToolState` for the UIs. Surfaced everywhere:
  - **CLI:** `mercury tools list` is grouped by category with `[x]`/`[ ]` state and
    `[tool-off]`/`[tool-on]` override markers, and supports `--toolset <name>` and `--json`;
    `mercury tools enable|disable <name>` toggles a single tool or a whole toolset (a tool name wins
    over a like-named toolset) and persists the change to config.
  - **Web UI → Tools:** categories are expandable rows with their own toggle and an "N/M on" count;
    each tool inside has its own enable/disable button and an override badge. Changes persist to the
    config file via `POST /api/tools/toggle`; `GET /api/tools` now reports each tool's `via` state.
- **Document tools (`documents` toolset, Feature B).** `document_read` reads, analyses and outlines a
  Word (.docx), Markdown (.md), plain-text (.txt), PDF (.pdf) or HTML (.html) file in the workspace;
  `document_write` creates and saves a document to a path on disk (format chosen by the extension,
  docx/pdf/html via host pandoc + libreoffice). The existing attachment-returning
  `document_generate` / `spreadsheet_generate` tools are unchanged.
- **Local media tools (`media` toolset, Feature B).** `open_image`, `open_audio` and `open_video`
  show/play a local file from the workspace: they return a renderable ```media block the Web UI
  embeds and also open the file with the OS default handler when a desktop is available, degrading
  gracefully when headless.
- **Execution tools (`exec` toolset, disabled by default, Feature B).** `run_python` (inline code or
  a .py file), `run_shell_script` (bash/sh/pwsh/powershell, inline or a file) and `run_application`
  (launch a host executable). These run arbitrary programs on the host, so the whole toolset is in
  the registry's `DEFAULT_OFF` set and each tool is `risk: dangerous`, `sensitive: true` and
  `hostAccess: true` with an always-on approval gate, jailed working directory, scrubbed environment
  and output cap. The security model is documented in `docs/SECURITY.md` and the Tools help topic.

### Changed

- Help topic **Tools** (EN + DE) documents the new per-tool/per-category controls, the new tools and
  the execution-tools security model. README and `docs/GAPS.md` updated accordingly.

## [4.1.0] - 2026-12-09

### Added

- **Delete user skills from the Skills panel and CLI (§3a).** The Skills panel now shows a Delete
  action for every **user-created** skill, behind a type-the-name confirmation; built-in
  (bundled/external) skills show a read-only "built-in" marker instead. A new authorised
  `DELETE /api/skills/:name` endpoint (scope `skills.manage`, author-or-admin like edit) calls the new
  `SkillRegistry.remove()`, which deletes **only** `source === 'user'` skills and refuses bundled or
  external ones. CLI parity: `mercury skills remove <name>`. New UI strings are internationalised
  (EN/DE). Covered by `tests/skills-manage.test.ts`.
- **Every skill is stored and validated in AgentSkills.io SKILL.md format (§3b).** A new strict
  validator — `validateSkillText()` / `isSkillCompliant()` / `formatSkillIssues()` in
  `packages/core/src/skills/parser.ts` — checks that a SKILL.md has `--- … ---` YAML frontmatter with a
  non-empty, well-formed `name` and a non-empty `description`, followed by a non-empty Markdown body,
  and reports every problem found. `SkillRegistry.create()` now validates the serialized skill before
  writing it, so a skill is never persisted in a non-compliant shape.
- **Compliance check before installing skills (§3c).** `installSkills()` now validates **every**
  candidate SKILL.md against the AgentSkills.io format **before** copying any of them. A non-compliant
  source is rejected with a clear, actionable error that lists exactly what is wrong (per skill and
  field); a multi-skill pack is all-or-nothing, so a bad skill never half-installs. Covered (compliant
  and non-compliant sources) by `tests/skills-manage.test.ts`.
- **Distilling made easy and documented (§3d).** Self-distilling skills can now be enabled from the
  CLI: `mercury skills distill on|off|status` persists `skills.distill.enabled` (joining the existing
  config key and the Distilled Skills panel toggle). New help documentation `docs/help/distilling.md`
  (EN) and `docs/help/de/distilling.md` (DE) explains what distilling is, the exact config keys, and
  the precise steps to enable it and run tasks with it.

### Fixed

- **Help topics now always show their detail when selected (§3e).** Workflows, Tools, Teams and other
  topics have real content, but the Help panel used a single `.grid2` row whose height was driven by
  the long, alphabetical topics list, so a topic's content card rendered at the top of the row —
  scrolled out of view — and looked empty. The panel now uses a two-pane `.help-layout` whose topics
  list and content pane **scroll independently**, resets the content pane to the top on selection,
  scrolls it into view, and highlights the active topic. The genuinely thin stub topics (`aborted`,
  `auth`, `debugging`, `extending`) were also expanded with real, useful detail, EN/DE parity.
- **Both the navigation and the content panel scroll smoothly and independently (§3f).** The shell
  grid children (`.sidebar`, `.view`) lacked `min-height: 0`, so their `overflow` never engaged and the
  whole page scrolled, clipping content below the viewport. Adding `min-height: 0` (and `overflow-y`)
  lets the left nav and the right content pane each scroll on their own; the Help panel's two panes are
  likewise bounded and independently scrollable, collapsing to a single stacked column on narrow
  screens.

### Changed

- **Version bumped to 4.1.0** across all workspace packages; `package-lock.json` regenerated and the
  web UI cache-bust tokens (`app.js`, `styles.css`) bumped so the new assets deliver immediately.

## [4.0.3] - 2026-12-08

### Fixed

- **Media produced by a media tool now always renders, even when the model mis-references it
  (§2ao).** `show_molecule` / `show_image` / `play_video` / `play_audio` save a real attachment and
  return a ```` ```media ```` block carrying the real `/api/attachments/<id>` URL for the model to
  echo verbatim. Some models instead emitted their own `![alt](sandbox:/api/attachments/att_…)`
  markdown with a hallucinated or malformed id, which the browser could not resolve — producing a
  silent blank where the image (e.g. a water molecule) should appear. The tool loop
  (`packages/core/src/agent/loop.ts`) now captures the real media reference each media tool produces
  (`captureMedia`) and, at every final-answer exit, reconciles the reply (`reconcileMedia`): if the
  real reference is missing from the final text it appends the correct ```` ```media ```` block, and
  if the model already referenced it correctly it leaves the reply untouched (no duplicate). The fix
  updates both the streamed `done` output and the persisted assistant message, so the image renders in
  the live stream, on history reload, and regardless of how the model formatted its own text. Covered
  by `tests/media-reconcile.test.ts`.

## [4.0.2] - 2026-12-08

### Fixed

- **Static web-UI assets now revalidate on every load so updates reliably deliver fresh JS/CSS/HTML
  (§2an).** The SPA's ES modules import each other without a `?v=` query, and the static handler sent
  no caching headers at all, so browsers applied heuristic caching and served a mixed stale/fresh set
  of modules after a Mercury update — which left the v4.0.1 image-render path (`chat.js` +
  `markdown.js` + `media-embed.js`) broken (molecule image blank) until a manual hard refresh. The
  static `app.get('/*')` handler in `packages/server/src/http.ts` now sends `Cache-Control: no-cache`
  plus a cheap strong `ETag` (`mtimeMs`+`size`) and `Last-Modified` on every file, and answers
  conditional requests (`If-None-Match` / `If-Modified-Since`) with a bodyless `304 Not Modified`.
  `index.html` itself is revalidated too. The browser now gets fresh bytes whenever a file changed and
  a cheap 304 when it did not — no per-import version query and no hard refresh required.

## [4.0.1] - 2026-12-08

### Fixed

- **Attachment/molecule images never rendered in the Web UI (§2am).** Images produced by tools
  (`show_molecule`'s PubChem structure image, `show_image`, proxied audio, and chat upload
  thumbnails) point at the same-origin `/api/attachments/<id>` endpoint, which requires an
  `Authorization: Bearer` header. A plain `<img>`/`<audio>` tag cannot send that header, so the
  browser received a `401` and the media stayed blank. In addition, the model sometimes emitted a
  markdown image whose URL carried a bogus `sandbox:`/`file:` scheme prefix on the attachment path.
  - Added an authenticated bearer-token blob loader (`hydrateAttachments` in `chat.js`) that fetches
    each `/api/attachments/<id>` with the session token and swaps in an object-URL blob. It is wired
    into the streaming delta/done paths, history load, and upload thumbnails.
  - Added `normalizeAttachmentUrl` in `markdown.js`, which strips any `sandbox:`/`file:` prefix
    before `/api/attachments` and renders a real `<img>` for same-origin attachments and
    whitelisted `https` image hosts.

## [4.0.0] - 2026-12-08

### Added

- **Rich media playback: show/play media found on the web, inline in the Web UI (§2ak).** When the
  user explicitly asks to *see* or *hear* something, Mercury now finds the media on the web and
  shows/plays it **inline** in the answer, with optional explanatory text. Four new `safe` built-in
  tools join the `media` toolset (built-in tool count **109 → 113**):
  - **`show_molecule`** — resolves a molecule *name* to a PubChem CID and shows its real 2D/3D
    chemical-structure image from `pubchem.ncbi.nlm.nih.gov` (NIH, public domain), with an optional
    short description.
  - **`show_image`** — finds a real photo via the existing Brave image search, **proxies the bytes
    server-side** into a same-origin `/api/attachments/<id>`, and shows it as an `<img>` (keeps
    `img-src 'self'` intact — no external hotlinking).
  - **`play_video`** — finds a video and embeds a **YouTube `/embed/` player** inline.
  - **`play_audio`** — finds a song/track and embeds a **player** (YouTube `/embed/`), never a raw
    byte stream of copyrighted audio (Mercury embeds the hosting platform's own player).
- **Inline media render path (client-only).** Each tool emits a fenced ```` ```media ```` JSON block in
  its reply body; `markdown.js` routes it to a new pure, dependency-free renderer
  `packages/server/public/js/media-embed.js`. The renderer enforces a strict **domain whitelist** and
  escapes every field: iframes only for `youtube(-nocookie).com/embed/`; `<img>` only for a same-origin
  `/api/attachments/<id>` or `https://pubchem.ncbi.nlm.nih.gov`; `<audio>` only same-origin. Any other
  source degrades to a safe escaped external link. The app CSP (`packages/server/src/http.ts`) gains
  `frame-src` for the YouTube embed hosts.
- Tests: `tests/media-tools.test.ts` (PubChem URL construction, YouTube id/embed parsing,
  media-reference shape, copyrighted-audio-resolves-to-an-embed, `BUILTIN_TOOLS` registration) and
  `tests/webui-media.test.ts` (whitelist accept/reject, `normalizeMediaRef`, `renderMediaEmbed`
  escaping, markdown ```` ```media ```` wiring).

### Changed

- **MAJOR version bump to 4.0.0** across all workspace packages. Headline feature: rich media playback.
- `styles.css?v=` bumped `v322` → `v323` (new `.media-*` rules); pin updated in
  `tests/webui-styles.test.ts`.
- `docs/TOOLS.md` regenerated: Media toolset count `5 → 9`, Total `109 → 113`.

### Note

- Real end-to-end YouTube playback in a browser cannot be verified in the build/CI environment; the
  whitelist, CSP and render path are covered by unit/source tests.

## [3.7.0] - 2026-12-08

### Added

- **Web UI: per-answer read-aloud / voice output (§2aj).** When the user speaks to Mercury via the
  microphone, the agent's answer can now be read back aloud. A per-answer loudspeaker (play/stop)
  control appears in the message meta row beneath each agent answer. It is shown only when the
  global loudspeaker (top-right, `settings.autospeak`) is on **and** the turn originated from voice
  input (a transcription that was auto-sent or dropped into the composer); it is hidden for
  manually-typed turns and for replies loaded from history (whose origin is unknown). Toggling the
  global loudspeaker refreshes the controls live and stops any playback when turned off. Playback uses
  the browser's built-in Web Speech API (`speechSynthesis`), symmetric with the existing browser-based
  voice input; the server `/api/voice/speak` route is retained as a fallback. New pure
  `replyPlaybackEligible()` gate and an `onEnd` callback on `createSpeaker` in `js/voice.js`.
  Tests: `tests/voice-web.test.ts`, `tests/webui-chat.test.ts`, `tests/webui-styles.test.ts`.
  EN/DE i18n key `chat.playReply`.
- **`examples/config.openrouter-qwen.yaml` — ready-to-use OpenRouter/Qwen config.** A concrete example
  config wiring a default LLM through OpenRouter (`openrouter/qwen/qwen4-35b-a3b`), validated against
  `ConfigSchema` by `tests/config-example-openrouter-qwen.test.ts`.

## [3.6.1] - 2026-12-05

### Added

- **Web UI: "Check for updates" button in Settings (§2af).** A new "Updates" card in the Settings
  panel compares the running version against the latest GitHub release. Server-side
  `packages/server/src/update-check.ts` and `GET /api/version/latest`; client-side
  `js/update-check.js` wired into `panels-settings.js`, with EN/DE i18n keys. Tests in
  `tests/update-check.test.ts`, `tests/webui-update-check.test.ts`, and `tests/server.test.ts`.
- **`scripts/mercury-wipe-all.sh` — uninstall helper (§local).** Removes one or multiple prior Mercury
  installs: stops supervisors first (launchd/pm2/systemd), kills leftovers, frees the port, removes the
  global CLI package and PATH links, and (optionally) data dirs and clones. Dry-run by default; `--run`
  to execute. Validated with `bash -n` and shellcheck.

### Changed

- **Config template `mercury.example.yaml` documents Jev model + the `llm.fallback` chain (§2ag).** Added
  commented `llm.fallback` (ordered `{provider, model, baseUrl?}`), `llm.routing` (criteria-based), and a
  full `decision.jev` block (`model`, `baseUrl`, `apiKeyEnv`, `timeoutMs`) plus `decision.llmModel`. The
  `router.fallback` comment now clarifies it is distinct from `llm.fallback`. New
  `tests/config-example.test.ts` validates the active settings against `ConfigSchema`.

## [3.6.0] - 2026-12-05

### Added

- **Web UI: running version shown beside the app name (§2ae).**
  - The brand "Mercury" in the sidebar heading (top-left), the mobile top-bar, and the pre-login auth
    screen now always renders with the running version, e.g. **"Mercury 3.6.0"**.
  - The version is read from the public, unauthenticated `GET /health` endpoint (so it shows before
    login) and is placed in a `translate()`-safe sibling `[data-app-version]` span — never inside the
    `data-i18n="app.name"` span, which `translate()` overwrites. New dependency-free module
    `packages/server/public/js/brand-version.js`; wired after `translate()` in `app.js`. Fails
    gracefully (brand stays "Mercury") if `/health` is unavailable — boot is never broken.

### Fixed

- **Web UI: version-based JS cache-busting so UI updates reach browsers on a normal reload (§2ae).**
  - The platform CDN cached the UI's JS for hours with no version query, so after a release users kept
    running **stale** dynamically-imported panel code on a normal reload (why the v3.5.0 workflow
    "Use template" / "New workflow" buttons did not appear for users).
  - `index.html` now loads `/js/app.js?v=<appVersion>` (never CDN-cached, so a fresh page always fetches
    the new app.js), and `app.js` reads that version from `import.meta.url` and appends it to every
    dynamic panel import — one single source of truth. A plain reload after a release now runs fresh
    panel code. The `index.html /js/app.js?v=` bump joins the release checklist.
  - Front-end only; web UI stays dependency-free vanilla JS with no build step; no CSS change
    (`styles.css?v=` stays `v321`); built-in tool count unchanged (109). New tests in
    `tests/webui-brand-version.test.ts` (19 tests).

## [3.5.0] - 2026-12-05

### Added

- **Web UI: create a workflow from a template (Workflows panel) (§2ad).**
  - The Workflows panel's **Templates** card now carries a per-template **"Use template"** action and a
    general **"New workflow"** button; both open a create-workflow form (name, description, type prefilled
    from the chosen template, agents).
  - The form POSTs a `WorkflowSpec` to the existing `POST /api/workflows` and reloads the panel so the newly
    created workflow appears in the list and can be run immediately.
  - Client-side **name validation** (`/^[\w-]{1,64}$/`) plus server-side validation; an admin-only overwrite
    `403` is surfaced inline in the form.
  - Front-end only (`packages/server/public/js/panels-work.js`); 8 new EN/DE strings in both
    `locales/en.json` and `locales/de.json` (full EN/DE parity); new source-level guards in
    `tests/webui-interactions.test.ts`. Built-in tool count unchanged (109); the web UI stays
    dependency-free with no build step and no CSS change.

## [3.4.0] - 2026-12-05

### Added

- **Web UI: admin Enable/Disable toggles for the Learning and Evaluations subsystems (§2ac).**
  - **Learning toggle.** A new admin-only Enable/Disable button in the Learning panel backed by
    `POST /api/learning/toggle` (auth `config.manage`): it persists `learning.enabled`, live-updates
    the in-memory config, and starts/stops the background learning loop
    (`packages/server/src/routes/manage.ts`, `packages/server/public/js/panels-admin-advanced.js`).
  - **Evaluations toggle.** A new admin-only Enable/Disable button in the Evaluations panel backed by
    `POST /api/evals/toggle` (auth `config.manage`): it persists `evals.enabled` and live-updates the
    in-memory config. `EvalService` is passive (reads config live), so there is no start/stop call.
  - **Empty-state sweep.** Audited every panel renderer; all lists already carry an empty-state (the
    shared `table()` helper plus existing custom ones), so no additions were needed.
  - New EN/DE strings in both `locales/en.json` and `locales/de.json` (full EN/DE parity). Covered by
    new tests in `tests/server.test.ts` (including 403 non-admin checks) and
    `tests/webui-interactions.test.ts`. Built-in tool count unchanged (109); the web UI stays
    dependency-free with no build step.

## [3.3.0] - 2026-12-04

### Added

- **Web UI: blinking run status light + clickable run detail with intermediate & final results (§2ab).**
  - The **Runs** table now shows a per-row **status light** that signals run state at a glance: a pulsing
    **red** dot while a run is *running*, **green** when *completed*, **yellow** on *error* (grey when
    stopped/cancelled). The same light is used in the Workflows panel's recent-runs card
    (`packages/server/public/js/panels-work.js`, `packages/server/public/styles.css`).
  - The **Run ID** is now **clickable** and opens a run detail box showing the run's status, workflow,
    input/task, **final result**, links to child agent/subagent runs, and the full **event flow** —
    so the outcome of a workflow execution and what happened inside its agents/subagents is visible
    without leaving the panel. The `/api/runs/:id/events` endpoint now also returns the run row
    (`packages/server/src/routes/manage.ts`).

## [3.2.2] - 2026-12-04

### Fixed

- **Web UI: seven reported post-v3.2.1 problems fixed + adapter settings made editable (§2aa).**
  - **Governance** now shows a **Pending approvals** queue with Approve/Deny (the approval endpoints existed but
    no UI surfaced them; `packages/server/public/js/panels-admin-advanced.js`).
  - **Reliability / Chaos** is now adjustable — an admin Enable/Disable toggle plus failure/timeout/latency
    inputs, persisted live via the new `POST /api/chaos` (`packages/server/src/routes/manage.ts`); was read-only.
  - **Agent Bundles** policy (`requireSignature`, `autoApprovePolicy`, `autoApproveMcp`) and enable/disable are
    now editable via the new `POST /api/bundles/config`; was read-only.
  - **Sessions** now shows admins **all** sessions (non-admins stay scoped to their own), fixing an admin panel
    that looked empty (`packages/server/src/routes/core.ts`).
  - **Run Replay** scrolls the opened timeline into view (the Open button worked but rendered below the fold).
  - **Workflows** gains a **Recent workflow runs** card so persisted runs and their step results stay reviewable
    (`packages/server/public/js/panels-work.js`).
  - **Settings** gains an admin-only **Adapters & Integrations** editor exposing every gateway adapter and MCP
    integration's configurable options, persisted to `config.yaml` with secrets kept in `~/.mercury/.env`
    (`GET`/`POST /api/adapters/settings`; `packages/server/public/js/panels-settings.js`).

  All new UI strings added to both `locales/en.json` and `locales/de.json` (full EN/DE parity). Covered by new
  tests in `tests/server.test.ts` and `tests/webui-interactions.test.ts`; `styles.css` untouched; built-in tool
  count unchanged (109).

## [3.2.1] - 2026-12-03

### Fixed

- **Web UI: Integrations platform-adapter enable/disable now works end-to-end (§2z).** The Integrations panel's
  per-adapter **Enable**/**Disable** actions now persist and immediately reflect in the live config. The server
  routes (`packages/server/src/routes/manage.ts`) toggle the gateway adapter state and the gateway
  (`packages/gateway/src/gateway.ts`) honors the updated enabled flag, so the badge updates without a manual
  refresh.
- **Web UI: feature settings are now editable from the browser (§2z).** Previously read-only feature toggles are
  now editable in the admin panels (`packages/server/public/js/panels-admin-advanced.js`,
  `panels-admin-core.js`): **Distill Skills** (enable + auto-approve) and **Self-Extend** (auto-approve,
  per-tool grants, and miss-threshold) can be changed from the UI and are persisted via the manage routes.
- **Web UI: the Self-Extend enable/disable toggle now takes effect (§2z).** Confirmed the Self-Extending Tools
  toggle flips the live config and is reflected on the next fetch, closing out the remaining §2z regression.

  Covered by new regression guards in `tests/server.test.ts` and `tests/webui-interactions.test.ts`. No tool or
  i18n surface changes beyond the two new EN/DE strings; built-in tool count unchanged (109).

## [3.2.0] - 2026-12-03

### Changed

- **Web UI: design-system overhaul — "stunning, coherent" redesign of the browser SPA (GAPS §2y).** The
  dependency-free vanilla-CSS stylesheet (`packages/server/public/styles.css`) was rebuilt from an accreted,
  internally-inconsistent 261-line sheet into one coherent **Mercury design system**, CSS-first and additive
  (no JS/behavior changes, no new dependencies, no build step):
  - **Token foundation.** A single authoritative token block per theme: layered neutral surfaces (page / panel /
    elevated), a refined indigo→violet brand with a subtle gradient and accent-soft fill, and one each of a
    spacing scale, radius scale, 3-tier elevation/shadow scale and type scale — applied consistently everywhere.
    All duplicate/conflicting declarations were removed (`--muted` was declared 3×, `.empty-state` twice with
    conflicting rules, `.composer textarea` twice).
  - **Components.** Primary gradient buttons with hover/active/press feedback, consistent input focus rings,
    elevated cards with hover, cleaner tables, unified badges, and elevated toast/modal surfaces.
  - **Shell & chat.** An auth hero (gradient backdrop + elevated card), a modern active-**pill** sidebar nav
    state (replacing the bare left border), and a polished chat surface with a CSS-only role glyph, elevated
    composer, and empty-state hero + example cards.
  - The fixed-width agent-status traffic-light pill (reserved slot, commit `9f8e6d4`) and the status mapping are
    preserved unchanged; every DOM id and JS/test-referenced class is kept; `prefers-reduced-motion` now also
    neutralizes the new micro-interactions. The stylesheet cache-bust was bumped (`?v=tl3` → `?v=v320`), and the
    auth form gained two no-string a11y touches (`autofocus`, `role="alert"`). EN/DE i18n parity holds (no new
    strings); built-in tool count unchanged (109). New `tests/webui-styles.test.ts` guards the design-system
    invariants.

## [3.1.5] - 2026-11-30

### Fixed

- **Web UI: action buttons now show their effect without a manual refresh (GAPS §2x).** A user reported that
  after §2w the Self-Extending Tools **Enable** button still only updated after switching areas or hitting
  **Refresh**, and asked to check other buttons. Two independent bugs were found and fixed, both reproduced in a
  live browser on the VM:
  1. **Client-wide `toast()` `ReferenceError`.** `packages/server/public/js/core.js` pulled in the pure toast
     helpers with a bare `export { … toastVariant, toastVariantClass … } from './modal-helpers.js'`, which creates
     no local binding. `toast()` (defined in core.js) calls `toastVariant()`/`toastVariantClass()` in its own
     scope, so every `toast()` threw `ReferenceError: toastVariant is not defined`. Action handlers run
     `await api(POST); toast(...); reload();`, so the throw happened before `reload()` and the view never
     re-fetched — the label stayed stale until unrelated navigation re-rendered the panel. This affected **every**
     `toast()`-before-`reload()` handler (self-extend, integrations, distill, proactive, escalation, evals, …).
     core.js now `import`s those helpers locally **and** re-exports them, fixing all of them at once.
  2. **Integrations enable/disable wrote the file but not the live config.** The §2w class of bug in
     `POST /api/integrations/:name/enable|disable` (`packages/server/src/routes/manage.ts`): `GET /api/integrations`
     reads `enabled` from the in-memory `m.config.mcp.servers`, but the routes only persisted to the config file,
     so the badge stayed "off" even after the reload was fixed. The routes now also mutate
     `m.config.mcp.servers[name]` in place, so the next GET reflects the new `enabled` flag immediately (connecting
     still needs a restart).

  Covered by two new regression guards: a source-level check in `tests/webui-interactions.test.ts` that core.js
  locally imports the toast helpers it calls, and an HTTP test in `tests/server.test.ts` that the integrations
  toggle flips the live config and the next GET. No API, tool, or i18n changes; built-in tool count unchanged
  (**109**); both front-ends remain dependency-free vanilla JS.

## [3.1.4] - 2026-11-30

### Fixed

- **Web UI: the "Enable" button for self-extending tools now takes effect (GAPS §2w).** Clicking
  **Enable**/**Disable** in the Self-Extending Tools admin panel POSTed `/api/selfextend/toggle`, which
  persisted `selfExtension.enabled` to the config file but never updated the **live** in-memory config. The
  panel then re-read `/api/selfextend`, got the unchanged in-memory value back, and re-rendered with the badge
  still "off (safe)" and the button still reading "Enable" — so to the user the button did nothing. The toggle
  route (`packages/server/src/routes/manage.ts`) now also mutates `m.config.selfExtension.enabled` in place;
  because that is the very object the synthesizer holds as its policy, the subsystem gate
  (`synthesizer.isEnabled()`/`recordMiss()`) flips **immediately** and the next GET reflects the new state. In
  addition, the runtime now subscribes to `tool.miss` **unconditionally** (`packages/runtime/src/mercury.ts`)
  instead of only at startup when the feature was already on — `recordMiss` is a hard no-op while disabled, so
  gap tracking now starts working as soon as the feature is enabled at runtime, with no restart. Covered by a
  new regression test in `tests/server.test.ts` asserting both the live gate and the GET response flip on
  toggle. No API, tool, or i18n changes; built-in tool count unchanged (**109**).

## [3.1.3] - 2026-11-30

### Fixed

- **CLI: streamed answers no longer clobbered by the live status line (GAPS §2v follow-up).** The live
  single-line agent status (stderr) and the model's answer (stdout) share the same terminal row, and `chatOnce`
  tears the status line down several times per turn (on the first delta, on the `streaming-response` status
  event, after the `await`, and in `finally`). Each extra teardown re-emitted the clear-line sequence
  (`\r\x1b[2K`), wiping answer text already printed on that row — so `"Once upon a time …"` showed as
  `"upon a time …"` and short answers (e.g. the reply to "What day is it?") vanished entirely. A `released`
  latch in `createStatusRenderer` (`packages/cli/src/status-line.ts`) now tears the line down **exactly once**;
  after release, `stop()`/`update()`/`log()` never clear or repaint the row. Non-TTY `[BUSY]` output and
  `NO_COLOR` behaviour are unchanged. Covered by two new regression tests in `tests/agent-status.test.ts`.
- **Web UI: status message can never render where the traffic-light dot sits (GAPS §2v follow-up).** The
  agent-status strip's traffic-light dot is pinned to a **fixed, reserved slot** — a constant-width pill with a
  `flex: 0 0 auto` dot and `text-overflow: ellipsis` status text (`styles.css`) — so the pulsing status message
  can no longer spill into or overlap the dot's space. Chat messages remain in their own container below the
  chat header that holds the strip, so message text and the traffic light never share space.

A UI/feedback bug-fix release; no API or tool changes. Built-in tool count unchanged (**109**), both front-ends
stay fully dependency-free, and EN/DE i18n parity is preserved.

## [3.1.2] - 2026-11-30

### Changed

- **Revised traffic-light semantics + all three states now pulse — CLI & Web UI (GAPS §2v).** Refines the live
  agent-status traffic-light shipped in v3.1.1 to match the clarified, user-specified three-anchor meaning. It is
  a UI/feedback refinement — **not** a new LLM tool — so the built-in tool count is unchanged (**109**), and it
  stays fully dependency-free.
  - **New mapping** (`trafficLight(phase)` in core, mirrored by `trafficLightState(phase)` in the Web UI
    helpers): **RED** = agent busy, actively processing a user instruction/workflow and NOT ready for input
    (`thinking`/`streaming-response`/`calling-tool`/`waiting-for-tool`); **YELLOW** = has NOT completed
    processing but needs data such as user input — paused mid-task waiting for the user (`awaiting-user-input`);
    **GREEN** = completed all outstanding, previous activities and is ready to process a new user
    instruction/workflow (`idle`/`ready`, and now also `done`/`error`). The only colour change vs. v3.1.1 is that
    `done`/`error` moved from **RED** to **GREEN** — a finished or failed turn means the agent is free again.
  - **All three states pulse/blink.** The Web UI opacity animation now applies to both the status text and the
    traffic-light dot in every colour (previously green rested steady); the CLI already animates every live phase
    via its spinner. The pulse still honours `prefers-reduced-motion` (animation disabled). The `styles.css`
    asset query was bumped so browsers pick up the change.
  - Labels are unchanged (green `Ready`, yellow `Waiting for you`, red `Busy`) and remain accurate; EN/DE i18n
    parity preserved. Covered offline by `tests/agent-status.test.ts` (new mapping across all nine phases + the
    core↔web agreement invariant).

## [3.1.1] - 2026-11-30

### Added

- **Live agentic-status feedback + traffic-light signal — CLI & Web UI (GAPS §2v).** Both front-ends showed a
  *static* "Working…" indicator while a turn ran, with no sense of what the agent was doing, how long it had
  been going, or whether it was busy, finished, or paused waiting on the user. Since the EventBus already
  publishes every meaningful transition (`run.start`, `llm.*`, `tool.*`, `approval.*`, `run.end`/`run.error`),
  this is a presentation gap — a UI/feedback feature, **not** a new LLM tool, so the built-in tool count is
  unchanged (**109**). All dependency-free (ANSI + Node built-ins for the CLI; vanilla JS + CSS keyframes for
  the Web UI).
  - **Structured status layer** (`packages/core/src/agent/status.ts`; `agent.status` added to the `EventType`
    union in `events/bus.ts`). `attachAgentStatus(bus)` is a pure subscriber+re-emitter (mirrors
    `attachMetrics`): it maps each real transition to a typed `AgentStatus` (`phase`, human `message`, optional
    `next`/`result`, measured `elapsedMs`/`phaseMs`, optional `tool`, optional `etaMs`) and re-emits it as a
    single `agent.status` event. Phases: `idle`, `ready`, `thinking`, `calling-tool`, `waiting-for-tool`,
    `streaming-response`, `awaiting-user-input`, `done`, `error`. It never fabricates progress — elapsed is
    measured with an injectable clock, and an ETA is emitted **only** when derivable from a known tool timeout
    (no fake percentages/countdowns). Wired once in the runtime (`packages/runtime/src/mercury.ts`).
  - **Traffic-light semantics** (`trafficLight(phase)` in core, mirrored by `trafficLightState(phase)` in the
    Web UI helpers): **GREEN** = ready for user input (prompt open / idle awaiting a new command —
    `idle`/`ready`); **YELLOW** = waiting for the user (paused mid-task needing input/approval —
    `awaiting-user-input`); **RED** = actively processing *or* finished (`thinking`/`streaming-response`/
    `calling-tool`/`waiting-for-tool`, or `done`/`error`).
  - **CLI live feedback** (`packages/cli/src/status-line.ts`, wired into `repl.ts`). A live single-line status —
    spinner + coloured `● LABEL` traffic-light chip + message + running elapsed — re-rendered on a timer via ANSI
    carriage-return, releasing the line before the model streams its answer. Degrades gracefully on a non-TTY
    (plain throttled `[BUSY] …` lines) and under `NO_COLOR` (word labels, no ANSI).
  - **Web UI live feedback** (`packages/server/public/js/chat.js` + pure helpers in `chat-helpers.js` + CSS in
    `styles.css`; `agent.status` added to the server's `STREAM_EVENTS` SSE set). A status strip in the chat
    header shows a traffic-light dot + localized phase label + a locally-ticking elapsed clock (plus ETA when
    present); the text pulses via a CSS opacity keyframe, steady on green/ready. Accessible (`role="status"`,
    `aria-live="polite"`, `aria-label`/`title` on the dot) and honours `prefers-reduced-motion`.
  - **i18n.** New nested `status.phase.*` (9 phases) and `status.tl.*` (ready/waiting/busy) subtrees added to
    both `locales/en.json` and `locales/de.json` (EN/DE key parity preserved).
  - **Regression guard.** `tests/agent-status.test.ts` covers the tracker's phase sequence (incl. tool call +
    awaiting-input, injected clock), measured-elapsed computation, the ETA-only-when-known rule, no-recursion on
    its own events, the traffic-light mapping (with the Web UI helper asserted equal to the core function for
    every phase), and the CLI pure formatters. Offline/deterministic; SC-24 untouched.

## [3.1.0] - 2026-11-30

### Added

- **Native coding-agent toolset — Phases 1–4 (GAPS §2q–§2t).** Mercury grows a self-contained coding-agent
  surface on top of the existing Tier-1 file/git tools, all dependency-free (Node built-ins, shelling out to
  already-present `git`/`rg`/`gh`/CLIs — no new npm runtime dependency). The built-in tool count is unchanged
  (109).
  - **Phase 1 — reliability backbone (§2q):** workspace/path policy (realpath confinement + secret/credential
    deny-list), a file-state tracker enforcing read-before-write, a tool-output limiter to protect the context
    budget, an `AGENTS.md` project-instruction loader, and OK/ERROR/PARTIAL result conventions. The existing
    `read_file`/`write_file`/`edit_file` tools are wired through the backbone, and an `ask_user` tool is added.
  - **Phase 2 — reliability tools (§2r):** `multi_edit` (atomic multi-point edits), `apply_patch` (multi-file
    patch primitive), `run_checks` (runs and normalises the project's own verification commands), scoped
    TypeScript `diagnostics`, coding-agent permission modes (`plan` / `default` / `auto-edit` / `yolo`), and
    `checkpoint_list` / `checkpoint_restore` read access to the checkpoint store.
  - **Phase 3 — hosting/CI, git, repo-map & docs (§2s):** `git_branch` / `git_worktree` / `git_blame`,
    `repo_map` (cheap structural codebase map), GitHub forge tools (`pr_*` / `ci_*` / `issue_view`),
    `docs_lookup`, and role presets for `spawn_subagent`.
  - **Phase 4 — domain tools (§2t):** `view_image`, `notebook_edit` / `notebook_run`, `db_query`, and
    `package_info`.
- **ACP editor integration — real streaming & bidirectional control (GAPS §2u).** The ACP server
  (`mercury acp serve`) gains real editor integration: incremental streaming (`agent_message_chunk` from
  deltas plus `tool_call` / `tool_call_update` from the event bus), client capability negotiation, a
  bidirectional transport that lets the agent raise `session/request_permission` (routing Mercury's
  permission-engine ASK to the editor), client-mediated `fs/read_text_file` / `fs/write_text_file` (with disk
  fallback), and a real `session/cancel` that aborts the in-flight turn — enabling Zed and other ACP-compliant
  editors. Pure dispatch/parse layer in `packages/core/src/acp/acp.ts`; ACP remains a transport, so the tool
  count is unchanged (109).

## [3.0.2] - 2026-11-29

### Fixed

- **Web UI: beautify slash-command & help output rendering (GAPS §2p)** — slash-command and help output
  (`/help`, `/help <topic>`, `/tools`, `/queue`, …) now render in a readable monospace card / formatted
  markdown instead of collapsed run-on text. These outputs use monospace column alignment (`String.padEnd`),
  which the HTML markdown renderer collapsed into an unstructured mess. Control-command outputs now render in
  a monospace `.cmd-output` card that preserves column alignment; help topics render as markdown (tables,
  lists, code) in a `.help-topic` card. The fix is Web-UI-only (two pure helpers in `chat-helpers.js` plus a
  `d.command && !d.runId` discriminator in `chat.js`); the CLI/gateway output text in `packages/core` is
  unchanged.

- **CI / Docker build broken by workspace cross-dependency ranges (GAPS §2o)** — every internal
  `@mercury/*` dependency range was pinned to `^2.1.0`, which stopped being satisfiable once the packages
  were bumped to `3.x` (v3.0.0, `dcdec59`). On a clean checkout `npm ci` could no longer resolve the
  sibling workspaces and fell back to the public registry, where these private packages do not exist,
  failing both the `build & test` matrix jobs (node 22 + 24) and the Docker image build with
  `404 '@mercury/core@^2.1.0' is not in this registry`. (Local builds were unaffected because
  `node_modules` was already populated, so the breakage was invisible until pushed.) Bumped all internal
  ranges to `^3.0.1` and regenerated `package-lock.json` so `npm ci` resolves them from the local
  workspaces again. Added `tests/workspace-deps.test.ts`, which asserts every internal `@mercury/*` range
  is satisfied by the sibling's current version, so a future version bump that forgets the cross-dependency
  ranges fails a test instead of CI.

## [3.0.1] - 2026-11-29

### Added

- **Knowledge document file ingestion (GAPS §2n)** — ingest document *files* (PDF, DOCX, XLSX, PPTX,
  Markdown, TXT, JSON, CSV, HTML) directly into the knowledge store, not just pasted text. Text is
  extracted with the same host-binary path attachments already use (`pdftotext` for PDF, `unzip` + XML
  for Office OOXML), then chunked, embedded and indexed with provenance for grounded recall. Surfaces:
  `mercury memory knowledge add --file <path>` (CLI); `POST /api/memory/knowledge` now also accepts a
  raw-body upload (`?ingest=file&name=&title=&uri=&ns=&tags=`, content-type is the MIME hint) and a JSON
  `{ base64, filename, … }` variant (HTTP path ingest stays disabled unless a jailed
  `memory.knowledge.ingestDir` is configured); a file picker in the Web UI Memory panel (dependency-free
  vanilla JS, en/de parity); and a new agent-callable `knowledge_ingest` built-in tool (memory toolset).
  A new neutral `packages/core/src/documents/extract.ts` module holds the pure extraction helpers and a
  discriminated `extractDocument()` result so a degradation placeholder (missing binary / scanned or
  malformed file / unsupported type) is **never** ingested as knowledge — such cases fail cleanly.
  Guards: a `memory.knowledge.maxIngestBytes` size cap (default 10 MB), a document-kind MIME allowlist
  (image/audio/video rejected via `kindOf`), temp-file hygiene for byte uploads, and `sourceId = uri ||
  filename` for idempotent update-by-name re-ingest. Extraction is capped at 100 000 characters (large
  PDFs are truncated). Covered by `tests/knowledge-ingest.test.ts` with real PDF/DOCX fixtures
  (`hasBinary()`-gated) and an HTTP end-to-end upload+recall test; `docs/TOOLS.md` regenerated (85 tools).

## [3.0.0] - 2026-11-29

Major release. Headline: a **complete Web UI overhaul** delivered across five phases —
grouped/collapsible navigation with a mobile drawer, an in-place chat conversation switcher
with per-message actions and richer markdown, accessible focus-trapped modals replacing all
native `prompt`/`confirm`, schema-driven tool-run forms, a full accessibility/polish pass
(loading/empty states, status semantics, WCAG-AA contrast, reduced-motion, density toggle),
and split + lazy-loaded admin panels with client-side catalog caching. All of it remains
dependency-free, no-build vanilla JS. (Also includes the `offer_download` file tool and the
anti-fabricated-link guidance that shipped in the 2.x line.)

### Changed

- **Web UI Phase 5 — split + lazy-load admin panels, catalog caching** (dependency-free, vanilla JS).
  The ~905-line `js/panels-admin.js` was split into shared helpers (`js/panels-common.js`) plus two
  per-feature modules — `js/panels-admin-core.js` (scheduler, integrations, models, users, debug,
  reflections, help, account) and `js/panels-admin-advanced.js` (verification, reliability, learning,
  distill, self-extend, proactive, governance, replay, evals, bundles, teams); the old file is now a
  thin back-compat barrel. The hash router (`app.js`) **lazy-loads** each panel's module via dynamic
  `import()` on first navigation (resolved through a new pure `js/panel-registry.js`), showing a skeleton
  while the module is fetched, so a panel's code is parsed only when first visited. ADMIN_ONLY filtering
  and all routing/SSE/debug behaviour are preserved. Added a shared client-side **catalog cache**
  (`js/cache.js`, re-exported from `core.js` as `catalogCache` + `apiCached()`): catalog-style GETs
  (`/api/models`, `/api/tools`, `/api/i18n` + locale catalogs) are cached with a 5-minute TTL and
  **auto-invalidated** when any mutating (non-GET) call hits the matching prefix (plus an explicit
  `invalidateCatalog()`); per-session/mutating data is never cached. Covered by
  `tests/webui-codehealth.test.ts` (registry resolution, ADMIN_ONLY enforcement, cache hit/miss/TTL/
  invalidation, split/lazy-load/cache source guards).

### Added

- **Web UI Phase 4 — polish, loading/empty states, status semantics, accessibility** (dependency-free,
  vanilla JS). Added spacing (`--space-*`) and type-scale (`--fs-*`) tokens plus a heading scale and a
  subtle card shadow / row-hover lift in `styles.css`. New lightweight **skeleton loaders** and
  purpose-written **empty states** replace bare "thinking…"/empty text where panels fetch. Run &
  Scheduler status badges gained **running / queued / failed** colour variants (extending `.badge.on/.off`)
  driven by a pure `statusVariant()` mapping. Accessibility: a **skip-to-content** link, visible
  `:focus-visible` rings, `role="navigation"`/`role="main"` landmarks, `aria-label`s on icon-only buttons
  (translated via a new `data-i18n-aria` hook), **focus moved to the panel heading on every route change**,
  a WCAG-AA contrast fix for the borderline `--muted` colour in both themes, and `prefers-reduced-motion`
  honoured for skeletons and transitions. Added an optional inline-SVG icon set and a **density toggle**
  (comfortable/compact) persisted to the shared settings store. Pure logic (status mapping, skeleton spec,
  focus target, density model, icon set) lives in the DOM-free `js/ui-helpers.js`; covered by
  `tests/webui-polish.test.ts`. New `a11y.*`, `status.*`, `density.*` and `common.loading` strings added to
  both `en` and `de` locales.

### Added

- **Web UI Phase 3 — modal helper, schema-driven tool form, toast variants** (dependency-free, vanilla JS).
  A new reusable, focus-trapped modal/dialog helper (`js/modal.js`, built with `h()`): an overlay +
  `role="dialog" aria-modal="true"` card closable via Esc / backdrop / Cancel that returns a Promise, with
  focus moved into it and restored on close and Tab trapped inside. It provides `confirmDialog()`,
  `promptDialog()`, a typed-confirm `dangerConfirm()` and a generic `modal()`. **Every** native
  `window.prompt()` / `window.confirm()` call site (session rename/delete in both the Sessions panel and the
  chat switcher, the workflow-run input, the run-tool args, and the admin schedule/user deletes) now routes
  through it; no native `prompt`/`confirm` remains in `packages/server/public/js/`. The run-tool flow renders
  a **schema-driven form** from each tool's parameter JSON-schema (now exposed by `GET /api/tools`) with
  typed string/number/integer/boolean/enum inputs, falling back to a JSON textarea when a tool has no schema.
  Destructive deletes are standardized through the modal with danger styling; high-risk deletes (MCP server,
  user) require typing the exact name to enable the danger button. `toast()` gained `success`/`error`/`info`
  variants and an optional **Undo** affordance (deleting a session is a soft-undo that holds the `DELETE`
  briefly) while keeping the legacy boolean signature. Pure logic (schema→field descriptors, value coercion,
  toast-variant model, result resolution) lives in `js/modal-helpers.js`. New `common.ok/cancel/undo`,
  `modal.*`, `tools.noSchemaHint/noArgs/deleteServer`, `sessions.deleted` and `users.deleteUser` strings added
  to both EN and DE catalogs. Covered by `tests/webui-interactions.test.ts` (36 tests). See GAPS §2k.
- **Web UI Phase 2 — chat conversation switcher, per-message actions, richer markdown, activity trace**
  (dependency-free, vanilla JS). The chat screen gains an in-place conversation switcher (🗂 popover that
  lists, continues/restores, renames and deletes recent sessions via the existing `/api/sessions`
  endpoints — no leaving Chat); per-reply hover actions (**Copy**, **Regenerate** the last user turn,
  **Edit & resend**); copy-code buttons injected into every fenced block; and a collapsible **Activity**
  strip per reply that lists tool calls (name → args → result), subagents and guardrails, with a nested
  "All events" expander over the raw streamed bus events. `markdown()` moved into a DOM-free
  `js/markdown.js` (re-exported by `core.js`) and now renders GitHub-style pipe tables (alignment,
  short-row padding, optional outer pipes) while staying XSS-safe — every cell escaped, http(s)-only
  links, no raw HTML; headings/code/bold/italics/lists preserved. The model/pattern/personality selects
  move out of the header into a ⚙ **Run settings** popover (current model shown as a compact pill, still
  bound to the Phase 1 shared settings store), the composer auto-grows and shows attachment thumbnails +
  sizes and a char hint, and a fresh chat shows an empty state with four example prompts. New `chat.*`
  strings added to both EN and DE catalogs. Covered by `tests/webui-chat.test.ts` (33 tests). See GAPS §2j.
- **Web UI Phase 1 — navigation grouping, mobile drawer, unified Settings** (dependency-free, vanilla JS).
  The flat ~28-link sidebar is now organised into five collapsible, labelled sections (Workspace / Build /
  Operate / Insights / Admin) with Account/Help/Settings pinned to the sidebar foot; open/closed state
  persists under `mercury.nav.<group>` (heavy Insights/Admin groups default-collapse), Admin is set off by
  a divider + label, and the active route's group auto-expands. A new mobile top app bar with a hamburger
  opens the sidebar as a slide-over drawer (overlay + backdrop, closes on selection), replacing the old
  `display:none` behaviour that hid navigation entirely below 760px, and wide tables now scroll
  horizontally inside a `.table-wrap` container. A new **Settings** panel consolidates theme, locale, voice
  toggles and chat model/pattern/personality defaults, all reading/writing a single shared, storage-injectable
  preference store (`js/settings.js`) over the same localStorage keys as the scattered controls (no
  duplicated state). Grouping logic is extracted into a pure, testable module (`js/nav-groups.js`). New
  `nav.groups.*`, `nav.settings` and `settings.*` strings added to both EN and DE catalogs. Covered by
  `tests/webui-navigation.test.ts` (19 tests). See GAPS §2i.

## [2.3.0] - 2026-11-29

### Added

- **`offer_download` file tool — real, clickable download links for agent-produced files.** A new
  builtin tool (toolset `files`) that takes a path inside the working directory and returns it as a
  genuine downloadable attachment via the existing `AttachmentStore` + `GET /api/attachments/:id`
  mechanism (the chat UI renders `attachments` as `/api/attachments/:id` links). A **directory** is
  packaged into a `.zip` automatically (host `zip`, recursive), so "give me the whole folder" works too.
  MIME is derived from the extension (`.zip` → `application/zip`). The default
  `attachments.allowedKinds` already permits kind `"other"`, so zip downloads work without weakening the
  upload allow-list or size cap; the tool still maps `attachment_kind`/`attachment_too_large` to clear
  `isError` messages. Covered by `tests/offer-download.test.ts` (6 tests).

### Fixed

- **Agent no longer fabricates dead `sandbox:/...` download links.** The system prompt now instructs the
  model never to invent download links (`sandbox:/...`, `file://...`, bare server paths) and to create the
  file with the file tools then call `offer_download`; `write_file`'s description points to it as well.

## [2.2.4] - 2026-11-29

### Fixed

- **Fail fast at runtime on a MALFORMED OpenRouter key (the 401 "Missing Authentication header" seen in
  the Web UI too).** The previous keyless guard (`ensureAuth`) only caught a *missing* key. A key that is
  *present but wrong-shaped* — most often an OpenRouter value missing its `sk-or-v1-` prefix, exported in a
  shell rc and **shadowing** the correct key in `~/.mercury/.env` — passed the guard and was sent upstream
  as a `Bearer` token, bouncing back as a cryptic `401 Missing Authentication header`. Because `mercury
  serve` (the Web UI) resolves the provider key through the exact same path, the failure appeared
  identically in the browser, not just in `mercury chat`. `OpenAICompatibleProvider.ensureAuth` now also
  rejects a malformed key (new exported `isKeyMalformed` / `KEY_FORMAT`, mirroring the `sk-or-v1-` + ≥ 40
  char rule already used by `scripts/mercury-setup.*`) with an actionable local error that names the
  prefix, the shadow-export cause, and the fix (remove/fix the export, then restart `mercury serve` or
  `mercury chat` from a new shell). Covered by 6 new cases in `tests/provider-missing-key.test.ts` (now 17).
- **Install/teardown scripts: harden OpenRouter API key handling against a shadowing shell export.**
  `scripts/mercury-setup.sh` and `scripts/mercury-setup.ps1` previously seeded the key straight from the
  inherited environment (`KEY="${OPENROUTER_API_KEY:-}"` / `$env:OPENROUTER_API_KEY`). Run in a shell
  that exports a *malformed* `OPENROUTER_API_KEY`, they skipped the hidden prompt, wrote the bad key to
  `~/.mercury/.env`, and reported success — yet at runtime an exported value **shadows** `~/.mercury/.env`
  (the loader never overrides an already-defined variable), so `mercury chat` still failed with
  `401 Missing Authentication header`. The setup scripts now (1) **detect and warn** when
  `OPENROUTER_API_KEY` is inherited from the environment and no longer silently reuse it — interactive
  runs still prompt, empty input falls back to the inherited value only if it validates, and unattended
  `--yes`/`-Yes` **refuses to write** a malformed inherited key and exits non-zero; (2) **validate** the
  `sk-or-v1-` prefix and a plausible length (≥ 40 chars) and warn before writing a non-conforming key;
  and (3) **trim surrounding whitespace/newlines** from the key. The teardown scripts
  (`mercury-teardown.sh` / `.ps1`) now **actively detect** a lingering `OPENROUTER_API_KEY` / `MERCURY_*`
  export (bash: current shell + `~/.zshrc` / `~/.bashrc` / `~/.bash_profile` / `~/.profile`; PowerShell:
  session + User/Machine scopes) instead of only printing a passive reminder.

### Added

- **`mercury budget` command — operator surface for the per-user / per-model token & cost budgets.**
  Previously the budget *rules* could only be declared in `config.yaml` (`budgets.rules`) or set
  programmatically, even though `BudgetService` already enforced them at request time. The new command
  exposes them: `budget list` (config rules `config_*` read-only + stored rules `bud_*`, each with
  current-period consumption vs. its cap; `--json`), `budget add` (`--user`/`--model` scope,
  `--period daily|monthly`, `--max-tokens`/`--max-cost` caps, with validation of a required cap,
  positive numbers and a valid period), `budget remove <id>` (alias `rm`, gated behind `--force`,
  refuses read-only `config_*` ids and errors on unknown ids), and `budget usage` (per-user
  current-period table with a TOTAL row; `--user`/`--days`; `--json`). Thin CLI over the existing
  `BudgetService` — no new storage and no second enforcement path. Added to the operator command
  registry and `mercury help`. A worked `budgets.rules` example was added to `mercury.example.yaml`, with
  documentation in `docs/GUIDE.md` §4.4 and the `docs/HANDBOOK.md` command-reference table.
- `tests/budget-cli.test.ts` (12 offline tests) covering help, empty/populated `list`, `add` of
  token-cap and cost-cap rules with persistence, the validation guards, `remove` with/without `--force`,
  the config read-only + unknown-id guards, and `usage` empty vs. after a recorded consumption.
- Four new cases in `tests/install-scripts.test.ts` (now 14) covering the key hardening: shadow-export
  warning, `sk-or-v1-` format validation, whitespace trim, unattended refuse-to-write, and the teardown
  environment detection (offline; scripts are still never executed).
- **Confirm-and-queue FIFO session turn queue.** A session now runs exactly one turn at a time: a turn
  submitted while the session is busy is enqueued FIFO and the caller gets an immediate *queued*
  acknowledgement with its 1-based position, instead of running concurrently against shared session
  history (the previous server behaviour) or blocking silently. When the running turn finishes the queue
  drains the next one, strictly in order, into the **same session** — so a follow-up that adds information
  to the in-flight request is handled as a continuation (the just-completed answer and tool results are
  already in context), not an isolated conversation. Queued (not-yet-started) turns can be listed and
  cancelled. Implemented once as a transport-agnostic `SessionQueue`
  (`packages/core/src/agent/session-queue.ts`) shared by every front-end via `CommandProcessor`:
  - **CLI / web chat:** the queued ack is returned from the turn handler, and a new `/queue
    [list|cancel <id>]` control command (which bypasses the queue so it works while a turn is running)
    lists and cancels queued turns.
  - **Web API:** `POST /api/chat` responses carry `queued: { id, position }` when a turn was enqueued
    (JSON response and the streaming `done` event); `GET /api/queue?sessionId=…` lists queued turns and
    `POST /api/queue/:id/cancel` cancels one. Non-admin callers are scoped to their own turns.
  - Covered by `tests/session-queue.test.ts` (9 tests: `SessionQueue` unit behaviour plus
    `CommandProcessor.handle` integration on a mock-LLM Mercury).

## [2.2.2] - 2026-11-28

### Fixed

- **Fail fast with an actionable error when a cloud LLM provider has no API key** — a configured
  cloud provider (e.g. `openrouter`, `openai`, `anthropic`) whose API key was missing from the
  environment and from `~/.mercury/.env` previously sent a request with no `Authorization` header,
  producing a cryptic upstream `401 ... Missing Authentication header`. Each cloud provider now
  checks its required key up front (`KEY_REQUIRED_ENV` + `ensureAuth()` in the OpenAI-compatible and
  Anthropic providers) and raises a `MercuryError` (`code: missing_api_key`, `help: models`) naming
  the exact environment variable to set. Empty-string keys from config or a shell export are
  normalized to "unset" via the new exported `resolveProviderApiKey()` helper in the LLM registry,
  so a stray `apiKey: ""` no longer defeats the `~/.mercury/.env` fallback. Affects both
  `mercury chat` and the server chat path.

### Added

- Regression tests `tests/provider-missing-key.test.ts` covering the missing-key guard across the
  OpenAI-compatible and Anthropic providers and the registry key-resolution helper.

## [2.2.1] - 2026-11-27

### Changed

- **Repository hygiene** — hardened `.gitignore` with generalized patterns for editor/OS/backup/temp
  junk (`.DS_Store`, `.vscode/`, `.idea/`, `*.swp`, `*~`, `*.bak*`, `*.orig`, `*.tmp`), `.nyc_output`,
  and run markers (`*.exit`, superseding the single `install.exit`). Grouped and commented the file by
  category. No tracked files were affected; provider templates under `examples/env/*.env` and
  `.env.example` remain tracked on purpose (only a literal `.env` is ignored).

### Added

- **Hands-free voice mode in the web chat UI (ChatLLM-style)** — the browser chat gained an automatic
  **read-aloud toggle** (🔊/🔇 in the chat header, persisted, OFF by default) that speaks each completed
  assistant reply, and a **hands-free mic** that prefers the browser's native speech-to-text with a clear
  "listening…" state and an optional **auto-send** toggle (🗣/🖐, persisted, OFF by default) so a spoken
  command sends itself. Built as **progressive enhancement**: `window.speechSynthesis` and
  `SpeechRecognition`/`webkitSpeechRecognition` are the primary, zero-setup path (UI language → `de-DE`/
  `en-US`), with the existing `POST /api/voice/speak` (piper) and `POST /api/voice/transcribe` (whisper)
  endpoints as the graceful fallback; the manual per-message 🔊 button stays. New testable module
  `packages/server/public/js/voice.js` (pure helpers: markdown→speakable text, language/voice resolution,
  capability + fallback-path selection, speaker/listener wrappers) consumed by `chat.js`, with **23
  offline unit tests** (`tests/voice-web.test.ts`) using fake browser globals (no real mic/speaker/DOM).
  New EN/DE i18n keys (`chat.readAloud*`, `chat.listening`, `chat.autoSend*`) keep catalog parity. See
  `docs/GAPS.md` §2c for the browser-support caveat and the untested DOM-wiring surface.

## [2.2.0] - 2026-11-27

### Added

- **Self-extending tools / dynamic tool synthesis (`mercury selfextend ...`)** — Mercury can now DRAFT a
  brand-new tool when a capability is repeatedly needed but no registered tool provides it. **High-risk, so
  DISABLED BY DEFAULT** behind the master `selfExtension.enabled = false` kill-switch (a hard, localized
  no-op on every surface while off). Pipeline, every step gated: threshold-based **gap detection** (a new
  `tool.miss` runtime event; actionable only after `missThreshold` misses, default 3) → **authoring** by an
  injected LLM runner (name + input schema + implementation + a **generated unit test** + a least-privilege
  **capability manifest**) → **validation before registration** (manifest policy deny-by-default → compile
  check → the generated unit test, all out-of-process, never `eval`) → **approval gating** (PENDING until a
  human approves, unless `autoApprove` is explicitly configured) → **sandboxed out-of-process execution** as
  a persisted polyglot tool folder (scrubbed env via `safeEnv()`, no network unless declared + host
  allow-listed, time/output caps) → **provenance + audit** (`.synth.json` per tool) → **persistence** across
  sessions. Surfaces: `mercury selfextend status|enable|disable|list|gaps|synthesize|approve|deny` (all
  `--json`), a Web UI **Self-Extend** admin panel, and API `GET /api/selfextend` /
  `POST /api/selfextend/toggle` / `POST /api/selfextend/:id/approve|deny`. New `selfExtension.*` config
  section, EN+DE help (`docs/help/selfextend.md`, `docs/help/de/selfextend.md`), and full EN/DE i18n for
  every user-facing string. Pure/injectable logic in `packages/core/src/synthesis/*` with real
  out-of-process compile/test runners in `packages/tools/src/synthesis/runners.ts`; covered by
  `tests/synthesis.test.ts`. **Honesty note:** the infrastructure is implemented and offline-tested
  (stubbed LLM + real local compile/test runners); real-LLM draft quality and full polyglot/Docker
  host-sandbox execution are NOT CI-verified and are experimental. See `docs/GAPS.md` §2b for the threat
  model.
- **`mercury timezone [show|set <zone>|clear]`** — an optional per-install override for the time zone the
  scheduler uses to evaluate cron and natural-language schedules. By default Mercury follows the host
  computer's zone; `timezone set Europe/Berlin` (or any IANA name) persists `scheduler.timezone` in the
  config, validates the name, and immediately recomputes every active cron job's next run; `timezone clear`
  removes the override and reverts to the host zone; `timezone show` (alias `tz`, `--json` supported)
  reports the effective zone, the host zone, the override, and the current local time. The scheduler reads
  this override at startup so it survives restarts.

### Fixed

- **Scheduler time zone follows the host computer** — the cron/natural-language scheduler evaluates
  times in the process's local time zone. Previously the VM clock was UTC, so `"every day at 5pm"`
  was scheduled as 17:00 UTC (shown as 18:00 to a CET operator). Mercury now simply inherits the
  machine's time zone: the host system zone is set via `timedatectl set-timezone`, and
  `deploy/mercury.service` pins **no** `TZ` so the service (and the CLI) always match the computer
  they run on. To change zones, set the machine's zone — e.g.
  `sudo timedatectl set-timezone Europe/Berlin` — and restart the service.

## [2.1.0] - 2026-11-27

### Added

- **Complete English + German internationalization (i18n).** Mercury now ships full EN/DE coverage for
  both its help manuals and its user-facing CLI/interface strings.
  - **Help manuals:** every topic under `docs/help/` has a complete German counterpart under
    `docs/help/de/` (42 topics each, in sync), including new topics for the `fallback` and `route`
    commands. The help system resolves `docs/help/<locale>/<topic>.md` and falls back to English.
  - **Message catalog:** the shared `locales/en.json` / `locales/de.json` catalogs (consumed by the web
    UI and now the CLI) are at **full key parity (475 keys each)** — the previously missing German
    `governance.*` and `models.*` economics keys were filled in, and a new `cli.*` namespace was added
    for the `fallback`, `route` and `hooks` commands in both languages.
  - **Language resolver:** `resolveLocale()` honours `MERCURY_LANG` → `MERCURY_LOCALE` → `config.locale`,
    normalises region tags (`de_DE` → `de`), and defaults to English. `MERCURY_LANG` is accepted as an
    alias of `MERCURY_LOCALE` in config loading.
  - The `fallback`, `route` and `hooks` command outputs are routed through the catalog, so they appear in
    German when German is selected (e.g. `MERCURY_LANG=de mercury fallback list`).
- **Documentation:** the setup guide (`docs/SETUP_GUIDE.md`) now explains how to define the fallback
  chain (`llm.fallback`) and the criteria/routing chain (`llm.routing`) in `~/.mercury/config.yaml`, with
  concrete YAML and CLI examples; `GUIDE.md`/`HANDBOOK.md` gained command-table rows and config-appendix
  entries for both features; version references were bumped to 2.1.0.

### Changed

- Version bumped to **2.1.0** across the monorepo (root and all `packages/*`), with internal workspace
  dependency ranges kept consistent. `mercury version` reports `mercury 2.1.0`.

## [2.0.0] - 2026-11-26

### Added

- **`mercury acp`** (Tier-3 gap #9) — an Agent Client Protocol server over stdio (newline-delimited
  JSON-RPC 2.0) that exposes the same agent and tool surface as the MCP server to external clients
  (editors/IDEs): `initialize`, `session/new|list|prompt` (streaming `session/update` notifications),
  `session/cancel`, and vendor `_mercury/tools/list|call`; plus `acp info|methods`.
- **`mercury moa`** (Tier-3 gap #10) — Mixture-of-Agents aggregation that fans a prompt across
  configured model slots and synthesizes an aggregated answer.
- **`mercury memory-graph` and `mercury journey`** (Tier-3 gap #11) — a read-only graph over the stored
  memory layers (facts, distilled skills, runs, sessions, knowledge sources) with `--json` and Graphviz
  `--dot` export, and a newest-first journey timeline over existing events; both with
  `--since`/`--until`/`--limit` scoping.
- **`mercury hooks`** (Tier-3 gap #12) — shell-script lifecycle hooks (`list|events|add|remove|run`) that
  run configured shell commands at real lifecycle events, routed through the existing approvals layer
  before any command is spawned, with lifecycle context passed as `MERCURY_*` env vars.
- **`mercury lsp`** (Tier-4 gap #17) — a Language Server Protocol server over stdio (JSON-RPC 2.0 with
  Content-Length framing) exposing Mercury's agent/tool surface to LSP editors: `initialize`,
  `shutdown`/`exit`, `textDocument/didOpen|didChange|didClose`, `workspace/executeCommand`, and vendor
  `_mercury/agent/prompt`, `_mercury/tools/list|call`; plus `lsp info|methods`.
- **Operator conveniences** (Tier-4 gap #20) — `mercury completion <bash|zsh|fish>`, `mercury logs`,
  `mercury prompt-size`, `mercury migrate status|up`, and `mercury console`.
- EN + DE help topics for every new command above, and comprehensive offline test coverage for all
  new features.

### Changed

- Version bumped to 2.0.0 across all workspace packages.

## [1.9.0] - 2026-11-26

### Added

- **`mercury security audit`** (Tier-1 gap #1) — a configuration and secrets security audit that
  inspects `~/.mercury` for world-readable permissions, plaintext secrets, insecure config values and
  risky MCP preset settings, grading findings by severity with `--json` and non-zero exit on failures.
- **Backup and import** (Tier-1 gap #2) — `mercury backup` creates a portable archive of configuration,
  sessions and secrets, and `mercury import` restores it, with collision handling and dry-run support.
- **`mercury sessions`** (Tier-1 gap #3) — list, show, rename, export and delete stored agent sessions.
- **Plugin lifecycle** (Tier-1 gap #4) — install, list, enable/disable and remove plugins with manifest
  validation and lifecycle hooks.
- **`mercury project`** (Tier-2 gap #5) — project-scoped configuration and context management.
- **`mercury secrets`** (Tier-2 gap #6) — manage named secrets (set, get, list, remove) with masked
  output and secure storage.
- **`mercury profile`** (Tier-2 gap #7) — named configuration profiles with switch, create, copy and
  delete, so multiple environments can be kept side by side.
- **`mercury insights`** (Tier-2 gap #8) — usage analytics summarizing commands, sessions and token
  usage with `--json` output.
- EN + DE help topics for every new command above.
- Comprehensive test coverage for all eight features (200+ new tests).

### Changed

- Bumped the root package and all seven workspace packages (`core`, `tools`, `mcp`, `gateway`,
  `runtime`, `server`, `cli`) to `1.9.0`.
- Updated `docs/GAPS.md` version references to `v1.9.0`.
- Upgraded the `vitest` dev dependency from `3.2.4` to `4.1.12`.

## [1.8.1] - 2026-11-25

### Changed

- Bumped the root package and all seven workspace packages (`core`, `tools`, `mcp`, `gateway`,
  `runtime`, `server`, `cli`) to `1.8.1`.
- Updated `docs/HANDBOOK.md` and `docs/GUIDE.md` version labels (headers, `mercury version` sample
  output, command tables and the "Version note" blocks) to the `1.8.1` release.

## [1.8.0] - 2026-11-25

### Added

- **14 optional MCP integration presets**, all **disabled by default**, on top of the five core
  presets (`filesystem`, `fetch`, `github`, `git`, `sqlite`). New presets: Google Calendar, CalDAV,
  Slack, Playwright, Puppeteer, Brave Search, Tavily, Redis, PostgreSQL, Discord, Microsoft Teams,
  Notion, Confluence and Obsidian. Every backing npm package was verified to resolve with
  `npm view <pkg> version` — no fabricated or placeholder names. Each preset records its honest
  provenance (`official` / `official-archived` / `community`) and the exact package it invokes, and
  carries **no secrets**: credentials are `${ENV_VAR}` placeholders resolved from the environment at
  connect time (put them in `~/.mercury/.env`).
- **Runtime toggling from the CLI.** `mercury mcp presets` now shows provenance, package, required
  env vars and on/off state (`--json` supported); `mercury mcp enable <name> [--name] [--connect]`
  writes a preset into `mcp.servers` as enabled; the new `mercury mcp disable <server>` sets
  `enabled: false` and disconnects while keeping the config entry; `mercury mcp status` lists
  connected and enabled servers.
- **Runtime toggling from the Web UI.** A new admin **Integrations** panel lists every preset with
  enable/disable buttons, provenance badges and a warning when a required env var is unset, backed by
  new `GET /api/integrations`, `POST /api/integrations/:name/enable` and
  `POST /api/integrations/:name/disable` endpoints.
- **EN + DE help** `integrations` topic documenting the catalog, enable/disable flow, provenance and
  required env vars; the `mcp` help topic was extended with the disable command and the
  disabled-by-default contract.
- **Wiring tests** (`tests/mcp-integrations.test.ts`) covering catalog completeness, provenance/pkg
  fields, required env vars, no hardcoded secrets, disabled-by-default, enable/disable round-trip
  through `ConfigSchema.parse`, `connectAll` skipping disabled servers (mocked transport — no real
  network), and per-server tool namespacing. Live connectivity requires real credentials and is out
  of CI scope.

### Changed

- MCP presets are now **disabled by default** (`server()` helper defaults `enabled: false`);
  enabling is always an explicit user action via CLI or Web UI.

## [1.7.0] - 2026-11-23

### Performance & throughput

The dominant chat latency over the HTTP API was **not** the LLM. Event-trace measurements of real chat
turns showed a 327s turn spending only 27s in LLM calls, and a 675s turn only 75s — the rest was gated
tool calls waiting on an approval that **no one could answer**. On the `web` platform (chat over the HTTP
API) there is no interactive approval handler, so every gated call fell into a `setTimeout` and waited the
**hard-coded 5-minute** timeout before auto-denying. That single dead wait, repeated per gated call, was the
bottleneck.

- **Approval fast-path (core fix).** The executor now knows whether an approval can realistically be
  answered on the run's platform (`ToolContext.approvalAnswerable`, backed by
  `ApprovalService.isAnswerable()` — an interactive handler is registered, or the platform is listed in
  `tools.approvals.apiAnswerablePlatforms`). When a gated call is **unanswerable** it no longer dead-waits;
  it applies the configured `tools.approvals.unattended` behaviour immediately:
  - `gate` (default) — the fast judgment gate decides SAFE non-dangerous / non-host / non-untrusted calls;
    host-access, dangerous and untrusted-content-derived calls are **DENIED** (never auto-allowed).
  - `deny` — deny every unanswerable approval-required call immediately (strictest).
  - `wait` — legacy behaviour: wait for an API resolver, then deny (now on a short, configurable timeout).
  Out of the box, chat over the API is fast and never stalls, while a genuine human-in-the-loop path is
  preserved whenever an interactive handler is present or the platform is declared API-answerable.
- **Default approval timeout slashed** from 5 minutes to **60s**, and made configurable via
  `tools.approvals.timeoutMs` (answerable path) and `tools.approvals.noHandlerTimeoutMs` (no-handler wait).
  Backward compatible: `new ApprovalService(bus, ms)` still accepts the old numeric timeout argument.
- **Smart-gate memoization + single-flight.** Identical gated calls within a run (same tool, risk, taint
  and arguments) now reuse one judgment decision instead of issuing a redundant LLM classification per
  call; concurrent identical calls are coalesced into a single in-flight judgment. Memo is per-run and
  bounded (oldest-evicted).

### Added

- **Admin-predetermined approval rules (`tools.approvals.rules`).** Because config is admin-controlled,
  an admin can now decide **in advance** which gated tools non-admins may run, instead of every call
  waiting for an interactive approval. Rules match by `tool` (glob), `toolset` and/or `risk`, are scoped by
  caller role via `appliesTo` (default `non-admin`), and are evaluated first-match-wins with a decision of
  `allow` (pre-authorize), `deny` (block), `gate` (let the fast gate decide) or `ask` (force human
  approval). The prompt-injection safety net is preserved: an `allow`/`gate` rule never blanket-authorizes
  an untrusted-content-derived sensitive call — it still defers to the gate.

### Tests

- New `tests/approvals-gating.test.ts` (normal behaviour) and `tests/approvals-perf.test.ts` (performance),
  all deterministic with a stubbed gate (no network/LLM): manual mode with a handler still honours the human
  decision; unanswerable requests resolve fast and never auto-allow risky/host/untrusted calls; auto/smart
  modes unchanged; the `unattended`, `timeoutMs`, `noHandlerTimeoutMs` and `apiAnswerablePlatforms` knobs are
  honoured; admin rules behave per spec; an unanswerable call resolves in milliseconds (not minutes); and the
  gate is memoized/coalesced (one judgment for identical calls).

### Notes

- The ~86 tool schemas / 20k–40k input tokens shipped per LLM request remain the next-largest lever on
  per-turn latency and cost. Trimming them safely (per-platform tool definitions, leaner JSON-schema) is
  tracked as follow-up work rather than changed hastily here, to avoid altering which tools are functionally
  available.

## [1.6.0] - 2026-11-23

### Added
- **Document-generation tools (`data` toolset).** The agent can now *produce* files to send back to the user, mirroring `image_generate`/`text_to_speech` (each saves via `ctx.services.attachments.save(...)` and returns the file as an attachment):
  - `document_generate` — turn Markdown or HTML source into **PDF**, **Word (.docx)**, **HTML**, **PowerPoint (.pptx)** or **Markdown (.md)**. Uses the host `pandoc` for md/html → docx/pptx/html/md; for PDF it prefers `libreoffice`/`soffice` (reliable without a LaTeX engine, via an intermediate .docx) and falls back to a pandoc PDF engine (weasyprint/wkhtmltopdf/latex). PPTX slides split on headings / `---`. Degrades gracefully with a clear "install pandoc/libreoffice" message when no engine is available.
  - `spreadsheet_generate` — build an **Excel (.xlsx)** workbook from structured input (a JSON array of objects or arrays, or CSV text, with an optional header), written as hand-authored OOXML and zipped with the host `zip` (no new npm dependencies). Numeric cells are stored as numbers, text as inline strings.
- **Office (OOXML) attachment support.** `.docx`/`.xlsx`/`.pptx` are now classified as `document` attachments, MIME-sniffed from their extension, and text-extracted via the host `unzip` (Word body, Excel shared/inline strings, PowerPoint slides in order), with graceful "install unzip" degradation. The `document_text` tool now reads these formats too (description updated).

## [1.5.2] - 2026-11-23

### Fixed
- **Chat image attachments were silently dropped for models whose vision capability came from a model profile.** When a model profile declared `vision: true` (e.g. `chatllm/route-llm`), that capability reached the router but not the provider's wire-format builder, which re-guessed capabilities from the bare model name (`route-llm` → `vision: false`) and replaced each image with the placeholder "image not visible to this model — no vision capability". The provider factory now accepts a capability-override closure from the registry so provider-side capabilities match the resolved model profile, and image parts are forwarded correctly. Added a regression test (`tests/providers.test.ts`).

## [1.5.1] - 2026-11-23

### Validated
- **Live test against real LLMs (2026-11-23).** The core agent loop was exercised end-to-end against real models via the Abacus RouteLLM endpoint (built-in OpenAI-compatible `chatllm` provider; models `route-llm`, `gpt-5.5`, `claude-sonnet-5`), with no mock. Verified live: multi-turn runs with real `write_file` + `terminal` tool execution; **self-distilling skills** auto-minting an approved skill from a run trace and reusing it on later runs; **routing-learning** stats accumulating real per-model cost/success; experience hints; reflection; memory writes; and token/cost accounting. Noted that auto-distillation/routing-learning accumulate under a services-on process (`mercury serve`), not one-shot `mercury chat`. Docs updated (`STATUS.md` §0, `README.md`, `docs/GUIDE.md`, `docs/COMPARISON.md`, `ANNOUNCEMENT.md`). The Jev engine, chat platforms, voice/STT-TTS, external MCP, Docker/SSH backends and deployment scripts remain un-exercised against real services.

## [1.5.0] - 2026-11-23

### Security
- Ownership checks on run-scoped endpoints (stop, feedback, replay, time-travel, state, events, trace, debug resume), approvals (owner or admin; admin-only approvals for host execution by non-admins), team runs, task budgets, schedules and verification records.
- Pairing approval requires `gateway.manage`; already linked identities are only moved with `relink`.
- Password change requires the current password and revokes earlier JWTs; disabling/demoting a user revokes their JWTs; last-admin guard; per-account login lockout (10 failures / 15 min → 429); API tokens expire after `auth.apiTokenMaxTtlDays` (default 365); atomic first-admin bootstrap.
- Host-execution gate (`tools.hostAccess.nonAdmin`, default `approve` = admin approval), scrubbed command environment (`tools.terminal.envPassthrough`), data-dir jail, extra command-risk patterns, ssh option-injection guard, hardened docker run flags, process-group kill on timeout/stop.
- SSRF guard covers RFC 6890 and IPv6-embedded IPv4, pins DNS, and re-validates redirects.
- WhatsApp/Facebook webhooks fail closed without `appSecret` (`allowUnsigned` for local testing); webchat requires long random visitor ids.
- HTTP hardening: CSP/XFO/nosniff headers, `no-store` for API/metrics/webhooks, attachments served as downloads unless inert media, generic 5xx bodies, `/health` reports the real version, `/metrics` gated (`observability.metricsToken`, loopback or admin).
- Proactive actions are tainted; reserved `__name__` schedules; auto playbooks are per user; automatic skill creation/refinement only for admin runs; spawner limits can only be tightened; MCP `readOnlyHint` honoured only for trusted servers; safe git sources for skill installs; add-in paths resolved with realpath; random local admin password; keyed (HMAC) audit chain (`audit.key`); budget rules for user `system` cap auxiliary calls.
- Auxiliary (system-principal) LLM calls made inside a user's agent/team run are checked against and charged to that user's budget; approval-gate decisions stay exempt.
- JSON-schema tools enforce `additionalProperties: false`, numeric bounds, string length and `maxItems` (also after hook rewrites).
- Tools that ignore cancellation are tracked as runaway (`tool.runaway` event + audit); new calls are refused while 2 are still running.
- `execute_code` can run in a locked-down container (`tools.executeCode.backend`: `auto` | `host` | `docker`; no network, no capabilities, read-only, nobody user).
- Opt-in automatic verification of completed top-level runs (`verification.autoVerify`).
- Polyglot tools can run in a locked-down container (`tools.polyglotBackend`: `auto` | `host` | `docker`; tool.json `image`, `network`, `workdir`).
- Polyglot tools whose folder is writable through the path jail are host-gated (`tools.hostAccess.nonAdmin`) and tamper-pinned (folder fingerprint at load; changed files → call refused).
- Host-specific `deploy/14444ce25a.conf` replaced by a generic `deploy/nginx.conf.example`.
- Deployment: systemd unit sandboxing, nginx no longer adds a shared-cache directive, docker-compose binds 127.0.0.1.

### Changed (tooling)
- `npm run typecheck` / `npm run lint` now also type-check the test suite (`tsconfig.tests.json`); 20 latent type errors in existing tests fixed.
- Removed unused variables/imports so `npm run lint` reports zero warnings.

### Changed (behaviour)
- Non-admin `terminal`/`process_start`/`execute_code` calls now need an admin's approval (set `tools.hostAccess.nonAdmin: allow` for the previous behaviour).
- Auxiliary usage triggered by a user's run now appears under that user (kind `auxiliary`) instead of `system`.
- With `tools.terminal.backend: docker`, `execute_code` now also runs in docker (`tools.executeCode.backend: host` restores host execution).
- `POST /api/schedules` without `when`/`task` returns 400 instead of 500.
- With `tools.terminal.backend: docker`, python/node polyglot tools (or tools with an `image`) now run in docker without network (`tools.polyglotBackend: host` restores host execution).
- Polyglot tools in folders inside a jail root (e.g. the bundled tools when Mercury runs from a checkout in its working directory) now count as host execution for non-admins and refuse to run after their files change until Mercury is restarted.

## [1.4.0] - 2026-11-22

### Added
- **Governed long-term memory & knowledge layer.** The existing memory subsystem is now policy-governed, PII-aware, retention-bounded, namespaced, and auditable. Writes and reads can be routed through the policy engine (`memory.governance.enforcePolicy`), PII is detected and either redacted or blocked (`memory.governance.pii.*`), facts are scoped to namespaces on top of the per-user scope, and retention limits (`memory.retention.ttlDays`, `memory.retention.maxItemsPerNamespace`) prune automatically. Every governed decision is recorded in a new queryable `memory_audit` ledger (in addition to the global audit bus). A new knowledge/RAG store ingests documents, chunks and embeds them, and recalls with full provenance via hybrid FTS+vector search; knowledge grounds `buildContext()` when `memory.knowledge.enabled`. Memory config is now a shareable bundle section, and evals can quantify memory lift. Governance is OFF/soft by default and all existing memory signatures remain backward-compatible.
- **Multi-agent orchestration (teams).** A new `teams` core module composes named, persisted teams of roles/agents with a strategy (coordinator→workers, pipeline, or debate). Teams delegate subtasks by reusing the spawner and blackboard, aggregate the results, and degrade gracefully when a member fails (one member failing never crashes the run). Runs are governed (per-run budget ceiling, optional approval gate, policy checks) and fully auditable; team definitions and run records are persisted. Disabled by default (`teams.enabled: false`).
- CLI: `mercury memory <remember|recall|forget|ns|knowledge add|knowledge search|audit>` and `mercury team <list|create|show|delete|run|runs>`.
- REST: auth-gated `/api/memory/{namespaces,audit,knowledge}` and `/api/teams/*` endpoints.
- Admin web panels for the knowledge/governance view and for teams.
- EN + DE i18n strings and EN + DE help topics for both features.


## [1.3.0] - 2026-11-21

### Added
- **Evaluation-driven self-improvement** (`packages/core/src/evals/`, harness on by default under
  `evals.enabled`; auto-tuning OFF by default under `evals.autotune.enabled`).
  - Closed eval cases are promoted from real (or 👍-rated) run traces into labeled cases capturing
    the input and the expected tools / output substrings / cost ceiling (`mercury.evals.promoteRun`).
  - A deterministic, scored regression gate runs a suite of cases and aggregates a weighted score
    over pass-rate, cost-per-task, intervention-rate and output-similarity (weights configurable
    under `evals.weights`). Scores are persisted (retention `evals.retainScores`) and trendable.
  - A governed auto-tuner proposes changes (model routing, pattern, temperature, skill
    promote/retire, prompt), measures each proposal against the suite, and keeps ONLY changes that
    improve the aggregate score by at least `evals.autotune.minImprovement` without breaking the
    per-task budget ceiling (`evals.costCeiling`) or touching governance-protected config
    (`security.*`, `governance.*`, `approvals.*`, `policies.*`). Proposals auto-apply only when both
    `evals.autotune.enabled` and `evals.autotune.autoApply` are set.
  - Accepted tunes are versioned and reversible: each records the previous values and can be reverted
    (`mercury.evals.revertTune`).
  - Facade `mercury.evals`, REST `/api/evals/*` (auth-gated), and an admin **Evaluations & Auto-tune**
    panel in the web UI (EN + DE i18n). Config under `evals`.
- **Sharable Agent Bundles** ("Mercury packs", `packages/core/src/bundles/`, on by default under
  `bundles.enabled`).
  - A single versioned, signed artifact bundles skills + workflows + personality + policy + MCP
    presets. Export the current config (any subset of sections) to a bundle file
    (`mercury.bundles.export` / `exportToFile`), and install it into another instance in one command
    or endpoint (`mercury.bundles.install`).
  - Integrity: bundles carry a format version and an HMAC-SHA256 signature; install verifies the
    signature (tamper detection) and checks version/compatibility before applying. Installs are
    idempotent (re-installing the same bundle digest is a no-op).
  - Governance: installing policy or MCP preset sections goes through the same approval/governance
    path (queued unless `bundles.autoApprovePolicy` / `bundles.autoApproveMcp`), never silently.
  - Facade `mercury.bundles`, CLI `mercury bundle export|inspect|install`, REST `/api/bundles/*`
    (auth-gated), and an admin **Agent Bundles** panel in the web UI (EN + DE i18n). Config under
    `bundles`.

### Changed
- Version bumped to 1.3.0 across all workspace packages.

## [1.2.0] - 2026-11-21

### Added
- **Self-distilling skills** (`packages/core/src/skills/`, off by default under `skills.distill.enabled`).
  - The agent distils reusable, *parameterized* skills from its own successful (or 👍-rated) run
    traces: the proven tool sequence is captured and concrete values are generalized into named
    parameters. Distillation triggers on run success and on positive (👍) feedback.
  - Governance: newly distilled skills land in a review queue (`status: proposed`) and must be
    approved before use, unless `skills.distill.autoApprove` is set. Skills are versioned; a
    sufficiently similar new trace updates the existing skill (dedup by `dedupMinSimilarity`)
    rather than creating a duplicate.
  - Promote/demote by evidence: approved skills accrue success-rate and average-cost stats and are
    auto-retired once they fall below `retireBelowSuccessRate` after at least `minRunsBeforeRetire`
    uses. A hard cap (`maxSkills`) prunes the oldest retired skills.
  - Reuse: when an incoming task matches an approved skill (≥ `matchMinSimilarity`), the proven
    path surfaces to the agent as a "proven skill" plan hint so it can execute the known-good
    procedure instead of re-deriving it.
  - REST `/api/distilled-skills` (list / `:id/approve` / `:id/retire`, auth-gated) and an admin
    **Distilled Skills** panel in the web UI (EN + DE i18n). Config under `skills.distill`.
- **Deterministic run replay & time-travel debugging** (`packages/core/src/timetravel/`, on by
  default under `replay.enabled`).
  - Every run's bus-event stream is persisted as a per-run trace (new `run_traces` table,
    migration #8) capturing input, seed, steps and lineage.
  - Time-travel: list traced runs, scrub the timeline, and inspect the reconstructed state
    (LLM/tool-call counts, cost, tokens, taint) at any step.
  - Fork & re-run: edit an input and "re-run from here" — a new linked run (`parent_run_id` +
    `from_step`) reuses the upstream prefix and deterministically recomputes everything downstream.
    Governance/approvals still apply on the recomputed portion.
  - Mercury facade `mercury.traces` (`getTrace`, `getStateAt`, `listTraces`, `replayFrom`), REST
    `GET /api/traces`, `GET /api/runs/:id/timetravel`, `GET /api/runs/:id/state?step=N`,
    `POST /api/runs/:id/replay {fromStep, edits}`, and an admin **Run Replay** panel in the web UI
    (EN + DE i18n). Config under `replay` (`enabled`, `retainTraces`, `persistDeltas`).

### Changed
- Scheduler: the task description field in the schedule edit form is now a multi-line textarea
  (easier to read and edit longer task instructions).

## [1.1.1] - 2026-11-21

### Added
- **Learning from runs** (`packages/core/src/learning/`, off by default under `learning.enabled`).
  - Experience hints: at run start the agent is given a short hint distilled from the most similar
    past *successful* run (graceful empty when nothing is similar enough).
  - Auto-tuned routing: observed success rates per (difficulty bucket, model) are fed back to the
    model router, which prefers a learned model only once there are enough samples and otherwise
    falls back to `router.economics`. Learning-adjusted decisions are flagged `adjustedByLearning`.
  - Failure playbooks: recurring error signatures and the remediation that later worked are
    persisted (new `learning_route_stats` and `learning_playbooks` tables, migration #6).
  - CLI `mercury learn <stats|hints|playbooks>`, read endpoints under `/api/learning*` (auth-gated),
    and an admin **Learning** panel in the web UI (EN + DE i18n).
- **Skill composition** (`packages/core/src/skills/composer.ts`): a skill can invoke other skills
  and tools as a small cached pipeline, with a hard depth limit and cycle detection (recursion
  guard) and a per-composition step budget. Exposed as the `skill_compose` tool. Config under
  `composition` (on by default; bounded cache).
- **Curated MCP presets** (`packages/mcp/src/presets.ts`): `filesystem`, `fetch`, `github`, `git`,
  `sqlite`, using env-var placeholders (no secrets). Discover/enable via
  `mercury mcp <presets|status|enable>`.
- **Gated web reader** (`web_read`): HTML-to-main-content extraction behind the existing SSRF guard
  and approval/policy/audit path; risk `moderate`, sensitive, untrusted output. Two interchangeable
  backends share the one extraction pipeline — the default **HTTP** backend (no JavaScript) and an
  opt-in **headless-browser** backend (`render=true`, or `tools.web.render`) that renders the live
  DOM through `tools.browser.backend` (playwright/cdp) for client-rendered pages, SSRF-validating the
  entry URL first and degrading to HTTP when no browser backend is installed.
- **Planner-executor workflow** (`planner-executor`): decomposes a task into several steps, executes
  them in order feeding results forward, re-plans once on failure, then synthesises — with
  configurable `minSteps`/`targetSteps`/`maxSteps` and a hard cap (config `workflows.planner`).
  Emits `workflow.step` per step so progress is observable. Addresses workflows terminating too
  quickly.

### Changed
- Help system: added a `learning` topic and documented the planner-executor template, MCP presets
  and the `web_read`/`skill_compose` tools, with matching German translations for the new/updated
  topics (and the previously-missing German UI nav/panel strings).
- Bumped all packages to 1.1.1.

## [1.0.1] - 2026-11-20

### Fixed
- **execute_code sandbox no longer crashes the server on a closed RPC pipe.** When a
  sandboxed script made a tool call and then exited (or was killed on timeout) before the
  parent wrote the reply back over the fd-3 socket, the write failed with `EPIPE`. The
  readline Interface over that socket re-emits the error on itself, so the unhandled
  `'error'` event took down the whole `mercury serve` process. Replies to the child are now
  written through a guarded helper that treats a closed/destroyed pipe as a no-op, and the
  readline Interface has its own error handler. Added `tests/sandbox.test.ts` with a
  regression test that reproduces the race.

## [1.0.0] - 2026-11-20

First stable major release, consolidating the five frontier-autonomy feature areas (economics & routing, governance & security, built-in verification, reliability engineering, proactive event triggers).

### Added
- **Economics & routing — spend the least money likely to succeed, with hard per-task budgets
  and a live cost-vs-value readout.** Builds on the existing model router and budgets subsystem;
  all config is backward-compatible (new keys default to sensible values).
  - **Cheapest-model-likely-to-succeed selection with local vs frontier lanes.** Each model
    profile gains a `lane` (`local` | `frontier` | `default`). The router infers a task's likely
    difficulty from cheap offline signals (`inferDifficulty`) and picks the cheapest model whose
    quality tier clears that bar (`selectCheapestSufficient`): routine tasks may use the near-zero-cost
    local lane, while harder tasks exclude local so real reasoning goes to frontier/default models.
    Configure under `router.economics` (`enabled`, `localLaneMaxDifficulty`, `qualityMargin`). The
    route decision now also reports the chosen `lane` and `qualityNeed`.
  - **Hard per-task budgets with halt/escalate on exceed.** A new `TaskBudgetService` enforces a
    cost/token ceiling scoped to a single task/run (distinct from the recurring per-user/per-model
    quotas). The `LLMService` checks the task budget before every model call; exceeding it throws a
    `TaskBudgetExceededError` and the task is halted or escalated per `budgets.perTask.onExceed`.
    Configure under `budgets.perTask` (`enabled`, `maxCost`, `maxTokens`, `onExceed`, `projectedSteps`).
  - **Running cost-vs-value estimate** exposed via `GET /api/tasks` / `GET /api/tasks/:id` and a new
    card in the **Models & budgets** Web UI panel: cost so far, projected final cost, configured task
    value, value/cost ratio, budget-used fraction and an over-budget flag.
- **Governance & security — least-privilege grants, policy-as-code, prompt-injection taint tracking
  and a replayable audit trail.** Extends the existing permissions, injection-defense and
  event-stream subsystems; disabled paths stay backward-compatible.
  - **Least-privilege per-task credential grants (no standing keys).** A new `GrantBroker` issues
    scoped, time-limited `Grant`s bound to a task; a sensitive capability is denied
    (`GrantDeniedError`) unless a live grant exists. Grants have a TTL (clamped to
    `security.grants.maxTtlMs`), optional use caps, and can be revoked individually or per task.
    Ephemeral credentials are minted against a grant and kept only in memory for its lifetime —
    never persisted — and vanish the instant the grant expires or is revoked. Tools opt in via a
    `capability` (and optional `capabilityScope`) declaration. API: `GET/POST /api/grants`,
    `DELETE /api/grants/:id`.
  - **Policy-as-code enforced before sensitive actions.** A new `PolicyCodeEngine` evaluates
    declarative rules (config-driven, with a built-in payment-cap and external-email rule set) that
    yield `allow` / `deny` / `approve`; the strictest effect wins. The tool executor blocks `deny`
    and forces an approval gate on `approve` — even in auto mode — before the action runs. Configure
    under `security.policies` (`builtins`, `paymentApprovalThreshold`, `currency`,
    `allowedEmailDomains`, custom `rules`). API: `GET /api/policies`, `POST /api/policies/test`.
  - **Prompt-injection taint tracking of tool outputs.** A new `TaintTracker` marks tool outputs
    that cross the trust boundary as tainted (scanning them with the existing injection scanner),
    propagates taint monotonically across a run, and maintains a value-level provenance graph.
    Policy rules can gate on taint (`whenTainted`) so a sensitive action driven by untrusted content
    is routed to approval or blocked.
  - **Replayable audit trail ("why did you do that?").** A new `buildTrace` turns a run's recorded
    event stream into an ordered, human-readable trace (per-step explanations plus run-level totals:
    cost, tokens, LLM/tool/decision counts, taint, duration). Exposed via `GET /api/runs/:id/trace`
    and a new **Governance** Web UI panel that also manages grants and tests policies.
- **Built-in verification — evidence-based completion checks with a confidence score and
  human-review escalation.** A new verification subsystem (`packages/core/src/verification/`) runs
  pluggable evidence checks after a task and decides, on evidence rather than optimism, whether the
  work is actually done. Backward-compatible: the subsystem is present by default but every check is
  opt-in per step, so existing flows are unchanged.
  - **Pluggable evidence checks** (`test`, `schema`, `assertion`, `critic`). `test` runs a real shell
    command and treats a zero exit as passing; `schema` validates output against a JSON schema;
    `assertion` checks substring/regex/predicate expectations; `critic` reuses the existing decision
    engine (`decisions.noul`) as an LLM judge — no mock. Each check yields a 0..1 confidence with a
    human-readable reason.
  - **Aggregate confidence + escalation.** The `Verifier` combines per-check confidences into a single
    0..1 score; when it falls below `verification.confidenceThreshold` the run is escalated for human
    review (persisted, not silently passed). API: `GET /api/verifications`, `GET /api/verifications/:id`,
    `POST /api/verify`, `GET /api/escalations`, `POST /api/escalations/:id/resolve`, and a new
    **Verification** Web UI panel. Config under `verification`.
- **Reliability engineering — record/replay regression, chaos fault injection and per-agent SLOs.**
  A new subsystem (`packages/core/src/reliability/{regression,chaos,slo}.ts`) that turns real runs
  into regression tests, injects controlled faults to prove graceful degradation, and tracks
  per-agent service-level objectives. All opt-in; chaos is **off by default**.
  - **Record / replay as regression tests.** `RunRecorder` snapshots a real run (input, tool calls,
    output, model) and `ReplayService` re-runs it through the live agent, diffing status, tool
    sequence and output similarity to flag regressions. API: `GET/POST /api/recordings`,
    `POST /api/recordings/:id/replay`, `DELETE /api/recordings/:id`; CLI `mercury reliability record|recordings|replay`.
  - **Chaos fault injection (off by default).** `ChaosController` deterministically (seedable) injects
    failures, timeouts and latency into the real tool-execution path, gated by a tool glob allowlist,
    to verify retries/circuit-breakers/sagas hold. Config under `reliability.chaos` (`enabled` defaults
    to `false`). API: `GET /api/chaos`; CLI `mercury reliability chaos`.
  - **Per-agent SLOs.** `SloService` computes success rate, intervention/escalation rate and
    cost-per-task per agent over a window from the real run history, flagging breaches against
    configured targets. API: `GET /api/slo`; CLI `mercury reliability slo`; new **Reliability** Web UI
    panel.
- **Proactive (but not annoying) — event triggers, interrupt-vs-defer timing and digest batching.**
  A new subsystem (`packages/core/src/proactive/`) that lets the agent react to real-world events
  (new email, failing CI build, …) through declarative rules, deciding when to interrupt the user
  immediately versus batch low-priority updates into a periodic digest. Disabled by default.
  - **Event-trigger framework with concrete, non-mocked sources.** Event sources produce events that
    declarative rules (source/kind glob + substring) map to an optional agent action and a base
    priority. `GatewayEmailSource` reacts to real inbound email via the existing gateway's
    `gateway.inbound` event; `WebhookSource` ingests generic webhook/CI events via
    `POST /api/proactive/events`.
  - **Interrupt-timing priority model.** `scorePriority` scores each event 0..1 (urgent/security/CI-fail
    signals raise it, newsletters/FYIs lower it); events at/above `proactive.interruptThreshold` notify
    immediately, the rest are deferred. A rule may force `interrupt` or `digest`.
  - **Digest batching via the scheduler.** Deferred low-priority events accumulate and are bundled into
    one digest delivered on a cron (`proactive.digestCron`), reusing the existing Scheduler rather than
    interrupting. API: `GET /api/proactive`, `POST /api/proactive/events|digest/flush|poll`; CLI
    `mercury proactive`; new **Proactive** Web UI panel. Config under `proactive`.
- **Three new native gateway adapters**, bringing the built-in total to 19:
  - **facebook** — Facebook Messenger, bidirectional. Inbound via the Meta Messenger webhook
    (GET verification handshake + HMAC-verified POSTs, `x-hub-signature-256`), outbound via the
    Graph Send API. Config: `pageId`, `token`, `verifyToken`, `appSecret`
    (`FACEBOOK_PAGE_ID` / `FACEBOOK_PAGE_TOKEN` / `FACEBOOK_VERIFY_TOKEN` / `FACEBOOK_APP_SECRET`).
  - **x** — X (Twitter) Direct Messages, bidirectional. Inbound via the Account Activity API
    (auto CRC challenge-response + `x-twitter-webhooks-signature` verification), outbound via
    API v2 DMs. Config: `consumerSecret`, `token`, `botUserId`
    (`X_CONSUMER_SECRET` / `X_BEARER_TOKEN` / `X_BOT_USER_ID`).
  - **linkedin** — LinkedIn, **outbound only** (publishes `PUBLIC` UGC shares via `POST /ugcPosts`);
    LinkedIn exposes no general inbound messaging webhook for standard apps. Config: `token`,
    `authorUrn` (`LINKEDIN_TOKEN` / `LINKEDIN_AUTHOR_URN`).
  - Added `hmacBase64()` and `verifyXSignature()` security helpers in `@mercury/core` to support
    the X CRC and webhook signature checks.

## [0.7.0] - 2026-11-20

### Added
- **Edit existing schedules — change the task, the time (`when`), the name, delivery or retry
  limit of a schedule you already created**, from both front-ends (the backend `scheduler.update()`
  and `PATCH /api/schedules/:id` already supported this; these changes expose it):
  - **CLI:** new `mercury schedule edit <id>` (alias `update`) subcommand. Pass any subset of
    `--when "..."`, `--name "..."`, `--task "..."` (task text can also be trailing words after the
    id), `--deliver platform:target`, `--max-retries N`. At least one field is required. Changing
    `--when` recomputes and prints the next run time.
  - **Web UI:** each row in the Scheduler panel has an **Edit** button that opens an inline editor
    with Name / When / Task prefilled; Save issues the `PATCH` and reloads the list.

### Changed
- **Scheduler "Run now" gives visible feedback in the web UI** — triggering a manual run now shows a
  toast and opens the schedule's History (which lists the new "running" entry), instead of appearing
  to do nothing.

### Fixed
- **Manual schedule runs are fire-and-forget on the server** — `POST /api/schedules/:id/run` returns
  immediately and the run executes in the background, so the request no longer blocks (previously the
  web "Run now" could appear frozen until the agent finished).
- **`web_search` tool falls back to the DuckDuckGo lite endpoint** when the primary HTML endpoint is
  rate-limited, and surfaces a clear rate-limit error instead of returning empty results.

## [0.6.0] - 2026-11-19

### Added
- **Named voice presets — swap the STT/TTS solution (offline or online) with one command.**
  Building on the swappable `SttPort` / `TtsPort` layer from 0.5.0, a new preset catalogue
  (`packages/core/src/voice/presets.ts`) ships ready-made, schema-validated configuration blocks
  for the common engines, so switching no longer requires knowing the individual
  `baseUrl` / `command` / `model` keys:
  - **STT:** `openai` (online, commercial cloud Whisper), `speaches` (offline, self-hosted
    faster-whisper, OpenAI-compatible), `whisper` (offline, local `whisper` / `whisper.cpp` CLI,
    no server).
  - **TTS:** `openai` (online, commercial), `openedai` (offline, self-hosted openedai-speech),
    `kokoro` (offline, self-hosted Kokoro-FastAPI), `piper` (offline, local Piper CLI),
    `edge-tts` (online, free edge-tts voices).
- **New `mercury voice` CLI command:**
  - `mercury voice presets` — list every STT and TTS preset with its offline/online and
    open-source/commercial tags.
  - `mercury voice use <stt|tts> <name>` — apply a preset; it writes the **entire** `voice.stt`
    or `voice.tts` block in one declarative reconfiguration, so no stale keys from the previous
    engine are left behind.
  - `mercury voice show` — print the current voice configuration.
- Each preset is validated against `ConfigSchema` in the test suite, so an applied preset is
  always a valid configuration.

### Changed
- Test suite expanded to **200 tests across 17 files** (added `tests/voicepresets.test.ts`).

## [0.5.0] - 2026-11-19

### Changed
- **Swappable STT/TTS providers (commercial ↔ open-source via one declarative config change).**
  The voice layer was refactored behind small `SttPort` / `TtsPort` abstractions
  (`packages/core/src/voice/ports.ts`) built by a config-driven factory (`voice/factory.ts`);
  `VoiceService` is now a thin facade with the same public API. The OpenAI path is now
  **OpenAI-compatible**: `voice.stt.baseUrl` / `voice.tts.baseUrl` (plus `apiKeyEnv`, `model`,
  `format`) let Mercury talk to any server implementing the `/audio/transcriptions` and
  `/audio/speech` routes — so switching from paid OpenAI to a self-hosted open-source server
  (e.g. faster-whisper-server / Speaches for STT, openedai-speech / Kokoro-FastAPI for TTS) is
  just `mercury config set voice.stt.baseUrl http://localhost:8000/v1`, no code change. The API
  key is required only for the real OpenAI host and optional for self-hosted endpoints.
- Fully-offline open-source paths remain first-class: STT via local `whisper` / `whisper.cpp`
  (`voice.stt.command`), TTS via `piper` or `edge-tts`.
- Config schema (`voice.stt` / `voice.tts`) extended additively with `baseUrl`, `apiKeyEnv`,
  `model`, `format`; existing configs keep working unchanged.
- Resolved the `mock` voice default inconsistency in the help docs. Mock STT/TTS providers are
  strictly test-only (gated on `MERCURY_ENABLE_MOCK=1`, never a production default).
- Test suite expanded to **195 tests across 16 files** (added `tests/voice.test.ts`).

## [0.4.0] - 2026-11-18

### Changed
- **Rate limiter is now SQLite-backed** instead of in-memory: a new `rate_limits` table (added via
  migration) holds per-client fixed-window counters in the same `mercury.db`, so limits persist
  across restarts and are shared across all requests in the process. Same window/limit semantics.
  Still single-host (cross-replica limiting would need an external store such as Redis/Postgres).
- **Lint rules hardened**: `@typescript-eslint/no-explicit-any` is now `error`, and
  `no-unused-expressions` disallows short-circuit and ternary statements
  (`{ allowShortCircuit: false, allowTernary: false }`). The only remaining `any` is a single
  commented `eslint-disable` on the existential `AnyTool` container type. `npx eslint .` exits 0.
- **esbuild postinstall warning silenced**: the root `package.json` pre-approves esbuild's build
  script (`"allowScripts": { "esbuild": true }`), so clean installs no longer warn on npm versions
  that gate build scripts.
- Expanded the unit-test suite from 174 to **185 tests across 15 files** (added
  `tests/ratelimit.test.ts` and `tests/help.test.ts`).

### Added
- **German help documentation**: full translations of all 16 help topics under `docs/help/de/`.
  The help system resolves `docs/help/<locale>/<topic>.md` from the effective `config.locale`
  (the same key that drives the German UI), falling back to the English topic when no translation
  exists.
- Documentation synced with the above (`STATUS.md`, `README.md`, `CONTRIBUTING.md`,
  `docs/GUIDE.md`, `docs/SECURITY.md`, `docs/COMPARISON.md`, `docs/ARCHITECTURE.md`,
  `docs/INSTALL_GUIDE.md`, `docs/QUICK.md`).

## [0.3.0] - 2026-11-18

### Added
- **Reliability & efficiency patterns** (`packages/core/src/reliability/`): a `CircuitBreaker`
  (closed/open/half-open with `CircuitOpenError`), a `Saga` orchestrator with compensating
  rollback, a `TtlCache` with expiry/clear, and `SingleFlight` request coalescing. Exponential
  backoff with bounded jitter is reused from the LLM layer. Documented in `docs/RELIABILITY.md`.
- **LLM Wiki subsystem** (ingest / query / lint): a retrieval-and-synthesis knowledge store
  exposed as `wiki_*` built-in tools and a `mercury wiki` CLI command, with re-ingest
  accumulation, deduplication and concurrent-query coalescing. Documented in `docs/WIKI.md`.
- **Declarative Add-In system** (`packages/core/src/addins/`): manifest-driven add-ins loaded
  from `~/.mercury/addins/`, with a path-traversal guard, malformed/missing-manifest skipping,
  and a `mercury addin` CLI. Documented in `docs/ADDINS.md`.
- **Per-agent / per-personality permission profiles**: an `effectivePolicy` strict-intersection
  merge enforced across model use, workflow runs, tool globs and token scope, with a
  `mercury perms` CLI. Documented in `docs/PERMISSIONS.md`.

### Changed
- Expanded the unit-test suite from 147 to 174 tests covering the reliability, wiki, add-in and
  permission subsystems.
- Documentation synced with the new features (`README.md`, `STATUS.md`, `docs/COMPARISON.md`,
  `docs/GUIDE.md`, `docs/ARCHITECTURE.md`, `docs/EXTENDING.md`, `docs/SECURITY.md`); regenerated
  `README.pdf` and `docs/GUIDE.pdf`.

## [0.2.0] - 2026-11-15

### Added
- Authentication/authorization audit coverage: successful and failed logins
  (`auth.login` / `auth.login_failed`, with a failure reason of `unknown_user`, `bad_password`
  or `account_disabled`), API token issuance and revocation (`token.issue` / `token.revoke`),
  and gateway pairing approvals and rejections (`pairing.approve` / `pairing.reject`). Events are
  recorded at the service layer, so both the HTTP API and the CLI are covered. Attempted passwords
  are never stored.
- Filtered, paginated audit queries: `AuditLog.query({ actor, action, target, since, until, limit,
  offset })` where `action` matches an exact value or a dotted prefix (e.g. `token` matches
  `token.issue` and `token.revoke`). Exposed over `GET /api/audit?...` (admin-only) with a `total`
  count, and via the new `mercury audit [list|verify]` CLI command.
- Self-evaluation harness and `mercury eval [--tag <t>] [--json]` command with a built-in
  deterministic benchmark (round-trip answers, explicit and natural-language tool dispatch,
  tool-result grounding, memory writes), reporting pass/score plus per-run token and cost accounting.
- Resilient provider calls: retryable errors retry with exponential backoff and bounded jitter
  (configurable `llm.retryBackoffMs` / `llm.retryJitter`); each retry emits a structured
  `llm.retry` event. Non-retryable errors fail fast; the cross-model fallback chain is unchanged.
- Token and estimated-cost accounting recorded to the usage ledger and emitted as events.
- `docs/COMPARISON.md` — honestly-scoped feature comparison with Hermes Agent.
- Standard repository files: `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `CHANGELOG.md`, root
  `SECURITY.md`, `.gitattributes`, `.editorconfig`, `.nvmrc`.
- Mercury Agent icon used across the web UI (favicon, login card, sidebar) and documentation.

### Changed
- User registration, updates and deletion (`user.register` / `user.update` / `user.delete`) are now
  audited at the service layer instead of only in the HTTP route handlers, so admin actions taken
  through the CLI (`mercury user add|role|delete`) and the `POST /api/users` admin route — previously
  unaudited — are now captured, each attributed to the operating principal. `user.update` records only
  the fields that actually changed.
- Test suite expanded from 49 to 90 tests across 9 files (all offline against the mock provider),
  including a dedicated `tests/audit.test.ts` for the authentication/authorization audit coverage.
- Documentation refreshed: README documentation index, PDFs regenerated with the embedded logo.

## [0.1.0] - 2026-11-13

### Added
- Initial public release of the Mercury monorepo: seven packages (`core`, `tools`, `mcp`,
  `gateway`, `runtime`, `server`, `cli`).
- Streaming agent loop with multiple reasoning patterns, subagents and run controls.
- LLM providers (OpenRouter, Ollama, LM Studio, OpenAI-compatible, Anthropic) with a model router
  and per-user/model budgets; optional **Jev** decision engine.
- Memory (working, episodic, semantic, procedural, user model, blackboard), reflection and skills.
- 76 built-in tools in toolsets, polyglot tools, and MCP client **and** server.
- YAML multi-agent workflows, a natural-language/cron scheduler, and 16 chat-platform gateways.
- Voice (STT/TTS), security controls (scrypt + JWT, RBAC, guardrails, path jail, SSRF guard,
  audit log), observability (event traces, replay, Prometheus `/metrics`) and a no-build web UI.
- MIT license.

[Unreleased]: https://github.com/ms1963/mercury_agent/compare/v3.6.0...HEAD
[3.6.0]: https://github.com/ms1963/mercury_agent/compare/v3.5.0...v3.6.0
[3.5.0]: https://github.com/ms1963/mercury_agent/compare/v3.4.0...v3.5.0
[3.4.0]: https://github.com/ms1963/mercury_agent/compare/v3.3.0...v3.4.0
[3.3.0]: https://github.com/ms1963/mercury_agent/compare/v3.2.2...v3.3.0
[3.2.2]: https://github.com/ms1963/mercury_agent/compare/v3.2.1...v3.2.2
[3.2.0]: https://github.com/ms1963/mercury_agent/compare/v3.1.5...v3.2.0
[3.1.2]: https://github.com/ms1963/mercury_agent/compare/v3.1.1...v3.1.2
[3.1.1]: https://github.com/ms1963/mercury_agent/compare/v3.1.0...v3.1.1
[3.1.0]: https://github.com/ms1963/mercury_agent/compare/v3.0.2...v3.1.0
[3.0.2]: https://github.com/ms1963/mercury_agent/compare/v3.0.1...v3.0.2
[1.0.1]: https://github.com/ms1963/mercury_agent/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/ms1963/mercury_agent/compare/v0.7.0...v1.0.0
[0.3.0]: https://github.com/ms1963/mercury_agent/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/ms1963/mercury_agent/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/ms1963/mercury_agent/releases/tag/v0.1.0
