# Code mode

A conversation about a project folder can work in code mode. Mercury then gets instructions for programming, only
the tools it needs for that, and rules about what it may do without asking you.

## The modes

| Mode | What happens |
|---|---|
| Plan | Mercury reads the project, runs its checks and answers with a plan. It changes nothing itself; the checks are scripts of the project and may write. |
| Ask | Reading and checks run directly. You see every change and every other command first and decide. |
| Auto | Mercury works on its own. It asks for risky commands and before anything leaves the folder, for example `git push`, a pull request or `npm publish`. |
| Chat | A normal conversation with all tools and the general rules. |

New conversations in the web interface and in an editor start with Ask. The rules of your installation stay in
force in every mode: a tool that is blocked stays blocked, and a tool that always needs approval still needs it.

## Choosing a mode

- **Web interface**: choose a project folder. The button next to it shows the mode and changes it, also while Mercury is working.
- **Any chat**: `/code plan`, `/code ask`, `/code auto`, `/code off`. `/code` alone shows the current mode.
- **Command line**: `mercury code` starts in the current folder and asks. `mercury code --plan`, `mercury code --auto`, `mercury code --folder <dir>`. With a message, `mercury code "fix the failing test" --auto` does one task and ends.
- **Editor**: an editor connected over ACP, for example Zed, shows the modes in its own menu. How to connect it: `mercury help acp`.

## Choosing the model

You decide which model does the work. What you choose for a conversation or a message always counts. Without a choice
Mercury takes the model set for project folders (`tools.projectFolders.model`), or else its default model.

- **Web interface**: the name of the model stands above the conversation. A click on it opens the list.
- **Any chat**: `/model` shows the model in use and the list, `/model <provider/model>` changes it, `/model auto` goes back to the usual one.
- **Command line**: `mercury code --model <provider/model>`. In a running conversation `/model` changes it.
- **Editor**: the menu next to the mode, in Zed below the message box.

With `auto` the router picks a model for every message. In a project folder the model set for folders takes its place,
because work on a program goes better when one model does all of it.

**Which one?** Three models did 28 repairs from Mercury's own history, one attempt each, through Abacus (December 2026):

| Model | Solved | Median time | Cost compared |
|---|---|---|---|
| `claude-sonnet-5-6` | 28 of 28 | 101 s | 1 |
| `gpt-6.2-sol` | 28 of 28 | 76 s | not measured |
| `route-llm` (chooses by itself) | 22 of 28 | 84 s | depends on its choice |

`gpt-6.2-sol` was measured again with version 6.8.1, where 91% of its input came from the prompt cache instead of 16%. What Abacus charges for
such input is not in its answers; before, the model cost about three times as much as `claude-sonnet-5-6`.

A large model with a good prompt cache is worth it here. The numbers say something about this kind of work, not about every project.

## When Mercury asks

A question about a file shows the lines that would change. You can approve this one, allow all changes of files, or
deny. A question about a command shows the command; "Always allow npm test" covers every command that begins like that,
but "Always allow git push" does not cover `--force` or `--delete`. Risky
commands and commands that use a path outside the folder are only ever allowed word for word. What you allow counts for
this conversation in this folder, and ends when you choose another folder or switch to Chat.

In Telegram and other messengers answer `approve 7f3a` or `approve 7f3a always`. When nobody can answer, as in a
scheduled run, the call is refused.

## Checks after a change

Mercury notes which files it changed and which checks ran afterwards. When it wants to finish with unchecked changes,
it is told to run the checks first. Under the answer you see the result: checked and passed, failed, or not checked.

"Activity" above the answer lists the steps in words, with the file or command. A click on a step shows its result.

## Taking changes back

`/rollback` takes back changes of files, also those made by a command such as `sed -i` or a formatter. Not covered: the git history,
files git ignores, `node_modules` and build results, files with secrets, links, a change of the rights alone, programs that keep running in the background,
and folders with more than 10,000 files or 200 MB.

## Seeing what changed

Under an answer stands how many files it changed. A click shows the lines, file by file, and "Take back" undoes one file. In
the terminal, in an editor and in chat apps `/changes` lists them, `/changes <file>` shows the lines and
`/changes undo <file>` takes a file back.

## Your own model for code

`/model code <provider/model>` sets the model for all your work on code, `/model code auto` goes back to the one of this
Mercury. `mercury model --code` does the same in the terminal, and the run settings (the gear) in the web interface. Every
user has an own one. A model chosen for one conversation still wins.

**A model on your own computer:** start Ollama with enough room for text, `OLLAMA_CONTEXT_LENGTH=32768 ollama serve`, get a
model that can use tools, `ollama pull qwen3-coder:30b`, switch the provider on with `mercury setup --provider ollama --model ollama/qwen3-coder:30b`,
and choose it: `mercury model --code ollama/qwen3-coder:30b`. LM Studio and other servers with an OpenAI-compatible address work the same way. Small
models make more mistakes; Mercury says so when you choose one below 20 billion parameters.

## Language servers

With a language server Mercury finds definitions and uses exactly, renames across files, and sees errors right after an
edit. `mercury language-servers` shows which ones are here. `mercury language-servers install typescript python go rust`
installs these four; Java (jdtls) and C/C++ (clangd) are used when they are installed. Off with
`tools.codeMode.languageServers.enabled false`.

## Several subagents at once

When Mercury gives writing tasks to two or more subagents, each works in its own copy of the project, your unsaved commits
included. Afterwards the changes are merged. Where two of them changed the same lines, nothing is overwritten: Mercury gets
both versions and decides. Settings: `tools.codeMode.ownCopies` (`enabled`, `maxFiles`, `maxMb`).

## Settings

Under `tools.codeMode`: `default` (`ask`, `plan`, `auto` or `off`), `extraTools` (tools or whole toolsets to add, for
example `[browser]`), `finishCheck` (`false` turns the reminder off), `approvalTimeoutMs` (how long a question waits,
default 15 minutes) and `shellUndo` (`enabled`, `maxFiles`, `maxMb`). The folder itself is explained in `mercury help project-folders`.
