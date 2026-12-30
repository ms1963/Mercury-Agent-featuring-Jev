# Code mode

A conversation about a project folder can work in code mode. Mercury then gets instructions for programming, only
the tools it needs for that, and rules about what it may do without asking you.

## The modes

| Mode | What happens |
|---|---|
| Plan | Mercury reads the project, runs its checks and answers with a plan. It changes nothing. |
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

## When Mercury asks

A question about a file shows the lines that would change. You can approve this one, allow all changes of files, or
deny. A question about a command shows the command; "Always allow npm test" covers every command that begins like that. Risky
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
files git ignores, `node_modules` and build results, files with secrets, programs that keep running in the background,
and folders with more than 10,000 files or 200 MB.

## Settings

Under `tools.codeMode`: `default` (`ask`, `plan`, `auto` or `off`), `extraTools` (tools or whole toolsets to add, for
example `[browser]`), `finishCheck` (`false` turns the reminder off), `approvalTimeoutMs` (how long a question waits,
default 15 minutes) and `shellUndo` (`enabled`, `maxFiles`, `maxMb`). The folder itself is explained in `mercury help project-folders`.
