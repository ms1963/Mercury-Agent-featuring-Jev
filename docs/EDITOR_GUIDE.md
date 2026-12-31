# Editor guide

How to use Mercury Agent as a code agent inside your editor. You write what you want in a chat panel of the editor. Mercury reads the open project, changes files, runs the tests and tells you what it did. The editor shows its questions and the changed lines.

This works in every editor that speaks the [Agent Client Protocol](https://agentclientprotocol.com), in short ACP. This page describes Zed, VS Code, the JetBrains IDEs, Neovim and Emacs step by step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/editor-dark.svg">
  <img alt="The editor starts Mercury with mercury acp serve. Messages, questions and changed lines go back and forth. Both work on the same project folder. Mercury uses your data folder with keys, models and memory, and a language model in the internet or on your computer." src="diagrams/editor.svg" width="960">
</picture>

## In short

1. [Prepare Mercury](#before-you-start): install it on the computer with the project, choose a model, decide where commands run.
2. Tell the editor to start `mercury` with the arguments `acp serve`. You do not need `mercury serve` for this.
3. Open the project in the editor, start a conversation with Mercury and [give it a first task](#the-first-task).

| Editor | You need | Changed lines in the question |
|---|---|---|
| [Zed](#zed) | nothing else | yes |
| [VS Code](#vs-code) | the extension ACP Client | no, afterwards in Source Control |
| [JetBrains IDEs](#jetbrains-ides) | the plugin AI Assistant | not tried |
| [Neovim](#neovim) | the plugin CodeCompanion | yes, with `gv` |
| [Emacs](#emacs) | the package agent-shell | yes |
| [Another editor](#another-editor) | support for ACP | depends on the editor |

If you have no preference, take Zed: it needs one setting, and it shows the most.

## Before you start

Do these steps once, in a terminal:

1. **Install Mercury** on the computer that has the project folder: [installation guide](INSTALL_GUIDE.md#install).
2. **Set it up** with `mercury setup` and choose a [language model](INSTALL_GUIDE.md#choose-a-language-model). Large models do much better work on code, see [which one](help/code-mode.md#choosing-the-model).
3. **Put the key into the file** `~/.mercury/.env`, not only into the terminal. An editor that you start from the dock or the start menu does not know the variables of your terminal.
4. **Decide where commands run.** Usually they run in a Docker container, so Docker must be running. Without Docker, Mercury can still read and change files, but it refuses commands. `mercury setup --execution host` runs them directly on your computer, with your rights.
5. **Try it:** `mercury chat "Hello"` must give an answer.

The editor and the terminal use the same data folder. Models, keys, memory and settings are therefore the same everywhere.

**When the editor does not find Mercury,** give it the full path instead of `mercury`. This command shows the path:

| System | Command |
|---|---|
| macOS, Linux | `which mercury` |
| Windows, in PowerShell | `where.exe mercury` |

In a settings file write each `\` of a Windows path twice, for example `C:\\Users\\ann\\scoop\\shims\\mercury.exe`.

## Zed

1. Press Ctrl+Shift+P, on a Mac Cmd+Shift+P. Type `agent: open settings` and press Enter.
2. Open **External Agents**, press **Add Agent** and choose **Add Custom Agent**. Zed opens your settings file.
3. Make the entry look like this and save the file:

   ```json
   {
     "agent_servers": {
       "Mercury": { "type": "custom", "command": "mercury", "args": ["acp", "serve"] }
     }
   }
   ```

   The file may already contain other settings. Then add only the part `"agent_servers"`. Keep `"type": "custom"`: without it Zed forgets the command as soon as you choose a mode or a model.
4. Open your project folder, then the agent panel. Press **+** and choose **Mercury**.

   ![The menu behind the plus sign in Zed with the entry Mercury](screenshots/editor-zed-new.png)

Two menus below the message box set the mode and the model. Zed remembers your choice for new conversations.

Before a change you see the lines and decide with a click: **Allow once**, **Allow all file changes** or **Reject**. The red square next to the model stops the work. On Linux the shortcuts next to the answers may do something else while the cursor is in the message box.

![Mercury in Zed asks before it changes a file and shows the lines](screenshots/code-mode-zed.png)

When Mercury is done, **Edits** above the message box lists the changed files. A click on a file shows the old and the new lines. **Keep All** keeps the changes, **Reject All** brings the old files back.

![The finished work in Zed: the steps, the task list and the changed file](screenshots/code-mode-zed-diff.png)

More about agents in Zed: [External Agents](https://zed.dev/docs/ai/external-agents).

## VS Code

VS Code needs the extension **ACP Client** (`formulahendry.acp-client`). It is made by a volunteer, not by Microsoft or the Mercury project, and it is young. The chat panel that VS Code brings along (Copilot) is something else and does not know Mercury.

1. Open **Extensions**, search for `ACP Client` and install it.
2. Press Ctrl+Shift+P, on a Mac Cmd+Shift+P, and choose **Preferences: Open User Settings (JSON)**. Add:

   ```json
   {
     "acp.agents": {
       "Mercury": { "command": "mercury", "args": ["acp", "serve"] }
     }
   }
   ```
3. Open your project folder.
4. Click the icon **ACP** in the bar on the left. Point at **Mercury** in the list **Agents** and press the plug to connect.
5. Write your message in **Chat**.

![Mercury in VS Code: the answer on the left, the changed lines marked in the file on the right](screenshots/editor-vscode.png)

- The menus for the mode and the model are above the message box.
- A question appears as a list at the top of the window. It names the file or the command, but **it does not show the changed lines**. Look at them afterwards under **Source Control**, or write `/changes`.
- Leave the setting `acp.autoApprovePermissions` on `ask`. With another value the extension answers for you.

More about the extension: [ACP Client](https://marketplace.visualstudio.com/items?itemName=formulahendry.acp-client).

## JetBrains IDEs

This is for IntelliJ IDEA, PyCharm, WebStorm and the others with the plugin **AI Assistant**. You do not need a subscription for JetBrains AI. We have not run this ourselves; the steps follow the [help pages of JetBrains](https://www.jetbrains.com/help/ai-assistant/acp.html).

1. Open the tool window **AI Chat**.
2. Open the menu at its top right and choose **Add Custom Agent**. The IDE opens the file `~/.jetbrains/acp.json`.
3. Write this into the file, with the [full path](#before-you-start) of your `mercury`:

   ```json
   {
     "default_mcp_settings": {},
     "agent_servers": {
       "Mercury": { "command": "/full/path/to/mercury", "args": ["acp", "serve"] }
     }
   }
   ```
4. Choose **Mercury** in the list of agents in AI Chat. If it is missing, restart the IDE.

JetBrains does not support such agents inside the Windows Subsystem for Linux. In a company the administrator may have switched off agents of your own.

## Neovim

You need Neovim 0.12 or newer and the plugin [CodeCompanion](https://codecompanion.olimorris.dev). Install it with your plugin manager, for example with lazy.nvim:

```lua
{ "olimorris/codecompanion.nvim", dependencies = { "nvim-lua/plenary.nvim" } }
```

CodeCompanion does not know Mercury by name. Give it this setup:

```lua
require("codecompanion").setup({
  adapters = {
    acp = {
      mercury = function()
        return require("codecompanion.adapters").extend("goose", {
          name = "mercury",
          formatted_name = "Mercury",
          commands = { default = { "mercury", "acp", "serve" } },
        })
      end,
    },
  },
  interactions = { chat = { adapter = "mercury" } },
})
```

"goose" is another agent that starts in the same way. Mercury takes over its entry; you do not need goose.

Start Neovim in the project folder and open the chat with `:CodeCompanionChat`.

![Mercury in Neovim asks before it changes a file](screenshots/editor-neovim.png)

| You want to | Type |
|---|---|
| send the message | Enter in normal mode, or Ctrl+S |
| see the changed lines of a question | `gv` |
| allow it once | `g2` |
| allow all file changes | `g1` |
| reject it | `g3` |
| change the mode or the model | `/acp_session_options` |
| use a command of Mercury | a backslash instead of the slash: `\changes` |

Boxes instead of icons mean that your terminal has no [Nerd Font](https://www.nerdfonts.com). Everything works without it.

## Emacs

You need Emacs 29.1 or newer and the package [agent-shell](https://github.com/xenodium/agent-shell) from MELPA: `M-x package-install`, then `agent-shell`. Add to your init file:

```elisp
(require 'agent-shell)

(defun mercury-agent ()
  "Start Mercury in agent-shell."
  (interactive)
  (agent-shell-start
   :config (agent-shell-make-agent-config
            :identifier 'mercury
            :mode-line-name "Mercury"
            :buffer-name "Mercury"
            :shell-prompt "Mercury> "
            :shell-prompt-regexp "Mercury> "
            :client-maker (lambda (buffer)
                            (acp-make-client :command "mercury"
                                             :command-params '("acp" "serve")
                                             :context-buffer buffer)))))
```

Open a file of the project and type `M-x mercury-agent`. Emacs offers a new conversation and the earlier ones of this folder.

![Mercury in Emacs asks before it changes a file and shows the lines in red and green](screenshots/editor-emacs.png)

| You want to | Type |
|---|---|
| allow it once | `y` |
| allow all file changes | `!` |
| reject it, or stop the work | `C-c C-c` |
| change the mode | `C-c C-m` |
| change the model | `C-c C-v` |

The package writes each conversation into the folder `.agent-shell/` of the project. Add this folder to your `.gitignore`.

## Another editor

Many more programs speak ACP. The project keeps a [list](https://agentclientprotocol.com/get-started/clients). Each of them asks for the same two things:

| Setting | Value |
|---|---|
| command | `mercury`, or its full path |
| arguments | `acp` and `serve` |

An editor without ACP can still use Mercury: open its terminal in the project folder and start `mercury code`. It has the same modes and shows the same questions ([code mode](help/code-mode.md)).

If you write an extension yourself, you find all messages in the topic [acp](help/acp.md).

## The first task

Open a project that is under git and has tests. Save your files. Then try these three messages, one after the other.

**1. Let Mercury look around.** Set the mode **Plan** and write:

> Explain what this project does and how its tests are run.

In this mode Mercury reads and answers, but changes nothing.

**2. Give it a task.** Set the mode **Ask** and write what is wrong and how you notice it:

> The total of the cart ignores the number of pieces. Fix it, and add a test for it.

Mercury reads the files and shows you each change before it is made. Then it asks before it runs a command such as `npm test`. The last line of the answer says whether the checks passed, for example "Checked: tests passed".

**3. Look at the result.** Write `/changes` for a list of the changed files, or use the view of your editor. If you do not like the result, `/rollback` takes the last change back. If you do, let Mercury save it:

> Commit this with a short message.

Mercury commits only on your computer. It sends nothing to GitHub unless you ask for it.

## Working with it

**How much Mercury does alone** is the mode. **Plan** changes nothing, **Ask** shows every change and every command first, **Auto** works alone and asks only for risky steps, **Chat** is a normal conversation. New conversations start with **Ask**. All details: [code mode](help/code-mode.md).

**Commands.** Type `/` to see what the editor offers. The most useful ones for code:

| Command | What it does |
|---|---|
| `/changes` | lists the files that Mercury changed; with the name of a file it shows the lines |
| `/changes undo <file>` | takes the changes of one file back |
| `/rollback` | takes the last change of files back |
| `/undo` | removes the last question and answer from the conversation; files stay as they are |
| `/model` | shows or changes the model |
| `/compress` | shortens a long conversation |

**Rules for your project.** Put a file `AGENTS.md` into the project folder and write down what always counts: how to build, how to test, what not to touch. Mercury reads it in every conversation about this folder. It also reads `CLAUDE.md` and `.cursorrules`.

**Save before you send.** Some tools of Mercury change files directly on the disk. They do not see text that you have not saved.

**Better answers for large projects.** `mercury language-servers install typescript python go rust` lets Mercury find definitions and errors exactly.

**Earlier conversations.** An editor can reopen the conversations that began in an editor, if it offers that. Those from the web interface and the terminal stay there.

**Another user.** Mercury works as the first administrator of its installation. For somebody else write `["acp", "serve", "--user", "<name>"]` as arguments.

## When something does not work

First ask Mercury itself, without an editor. On macOS and Linux:

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1}}' | mercury acp serve
```

It must print one line that contains `"name":"mercury"` and end. If it does, Mercury is fine and the mistake is in the settings of the editor.

| What you see | Reason | What to do |
|---|---|---|
| the agent does not start, "not found", `ENOENT` | the editor does not know where `mercury` is | write the [full path](#before-you-start) as command |
| on Windows, only with Mercury from npm: it does not start | npm installs a script, and some editors start only programs | command `node`, arguments the path of `mercury-agent-jev\bin\mercury.js` below the folder that `npm root -g` shows, then `acp` and `serve` |
| "No LLM model is available" | no model is chosen, or the key is missing | `mercury setup`; the key belongs in `~/.mercury/.env`. Then restart the editor |
| `401` or `403` | the key is wrong or without credit | correct it in `~/.mercury/.env`, then restart the editor |
| "unknown user" | the name after `--user` does not exist | `mercury user list` shows the names |
| commands are refused | Docker is not running | start Docker, or `mercury setup --execution host` |
| Zed: "not registered" | `"type": "custom"` is missing | add it to the entry |
| Mercury does not see your latest text | the file is not saved | save it and ask again |
| Mercury changes files without a question | the mode is **Auto**, or you allowed all file changes | set the mode to **Ask**, or start a new conversation |

The editors keep a record of what they exchanged with Mercury:

| Editor | Where |
|---|---|
| Zed | `dev: open acp logs` in the command palette |
| VS Code | **ACP: Show Log** and **ACP: Show Protocol Traffic** in the command palette |
| JetBrains | **Get ACP Logs** in the menu of AI Chat |

Such a record can contain your code. Read it before you send it to anybody. `mercury logs` shows what Mercury noted itself.

## What was tried

| Editor | Tried | How |
|---|---|---|
| Zed 1.33.0 | yes, on Linux | a small repair with a stand-in for the model, and one with each of two real models |
| VS Code 1.151.1, ACP Client 0.2.0 | yes, on Linux | the same repair with a stand-in for the model |
| Neovim 0.13.0, CodeCompanion | yes, on Linux | the same repair with a stand-in for the model |
| Emacs 29.3, agent-shell | yes, on Linux | the same repair with a stand-in for the model |
| JetBrains IDEs | no | only from their documentation |
| macOS and Windows | no | the settings are the same, the paths differ |

The repair had all steps of a normal task: read two files, ask, change a file, ask, run the tests, answer. A stand-in gives prepared answers, so it shows that the connection works, not how good a model is. If something is different on your computer, please report it at <https://github.com/ms1963/Mercury-Agent-featuring-Jev/issues>.
