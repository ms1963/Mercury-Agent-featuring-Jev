# Installation guide

This is the one place that describes how Mercury Agent is installed, set up for the first time, kept running, updated, moved and removed. It covers macOS, Windows, Linux, Docker and the source code.

What comes afterwards: the [user guide](USER_GUIDE.md) for working with Mercury, the [administration guide](ADMIN_GUIDE.md) for running it for several people, and the [integration guide](INTEGRATION_GUIDE.md) for connecting it with other programs.

## In short

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="diagrams/install-dark.svg">
  <img alt="Four steps: install, set up with mercury setup, start with mercury serve, check with mercury doctor" src="diagrams/install.svg" width="960">
</picture>

1. Install the program: [macOS](#macos), [Windows](#windows), [Debian or Ubuntu](#debian-and-ubuntu), [Fedora or Red Hat](#fedora-and-red-hat), [openSUSE](#opensuse), [any system with Node.js](#any-system-with-nodejs-npm), [Docker](#docker) or [the source code](#source-code).
2. Set it up: `mercury setup` creates your user and asks for a language model.
3. Start it: `mercury serve`, then open <http://localhost:3000>.
4. Check it: `mercury doctor` names everything that is missing.

The [install page](https://ms1963.github.io/Mercury-Agent-featuring-Jev/) shows only the commands for your system, with a button to copy them.

You type all commands into a terminal. On a Mac press Cmd and the space bar and type `Terminal`. On Windows open the start menu and type `PowerShell`.

## Which way suits you

| Way | Good for | Brings Node.js along | Update |
|---|---|---|---|
| Package manager | almost everybody | yes | with one command |
| npm | computers that already have Node.js | no | `mercury update` |
| Docker | servers, and when nothing should be installed on the computer | yes | `git pull` and build again |
| Setup script | installing, setting up and starting in one go | no | `mercury update` |
| Source code | people who change Mercury | no | `mercury update` or `git pull` |

## What you need

| What | When | Notes |
|---|---|---|
| Node.js 22.5 or newer | npm, setup script, source code | `node -v` shows your version. Package managers and Docker bring it along |
| Git | setup script, source code | also for skills and plugins from the internet |
| about 500 MB of disk space | always | a local language model needs several gigabytes more |
| a language model | before the first answer | from the internet with a key, or on your computer. Mercury has none of its own |

A database is not needed: Mercury keeps everything in one SQLite file in its data folder.

These programs are optional. Without them only the named feature is missing.

| Program | For |
|---|---|
| Docker | commands and programs that Mercury runs for you, separated from your computer. Without Docker they are refused, unless you allow them to run on the computer itself ([execution](#where-commands-run)) |
| Python 3 | Python programs that Mercury writes, and tools written in Python |
| ffmpeg | sound and video |
| Ollama or LM Studio | a language model on your own computer |

## Install

### macOS

You need [Homebrew](https://brew.sh).

```bash
brew tap ms1963/mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
brew install ms1963/mercury/mercury-agent
```

The same works on Linux with Homebrew.

### Windows

In PowerShell, with [Scoop](https://scoop.sh):

```powershell
scoop bucket add mercury https://github.com/ms1963/Mercury-Agent-featuring-Jev
scoop install mercury/mercury-agent
```

Or with winget:

```powershell
winget install --id ms1963.MercuryAgent
```

Microsoft checks every new package before winget offers it. As long as winget answers "No package found", use Scoop.

Both work without administrator rights and need Windows on x64. Open a new terminal afterwards. The files are not signed: in a terminal `mercury` starts at once, after a double click Windows asks whether you trust the file. The zip file is also part of every [release](https://github.com/ms1963/Mercury-Agent-featuring-Jev/releases/latest).

### Debian and Ubuntu

For Debian 12, Ubuntu 22.04 and newer, on x86-64 and ARM64:

```bash
sudo install -d -m 0755 /etc/apt/keyrings
sudo curl -fsSL -o /etc/apt/keyrings/mercury-agent.asc https://ms1963.github.io/Mercury-Agent-featuring-Jev/mercury-agent.asc
echo "deb [signed-by=/etc/apt/keyrings/mercury-agent.asc] https://ms1963.github.io/Mercury-Agent-featuring-Jev/apt stable main" | sudo tee /etc/apt/sources.list.d/mercury-agent.list
sudo apt update
sudo apt install mercury-agent
```

### Fedora and Red Hat

For current Fedora, and Red Hat Enterprise Linux, Rocky Linux and AlmaLinux 9 and newer:

```bash
sudo curl -fsSL -o /etc/yum.repos.d/mercury-agent.repo https://ms1963.github.io/Mercury-Agent-featuring-Jev/rpm/mercury-agent.repo
sudo dnf install mercury-agent
```

### openSUSE

```bash
sudo zypper addrepo https://ms1963.github.io/Mercury-Agent-featuring-Jev/rpm/mercury-agent.repo
sudo zypper install mercury-agent
```

The Linux packages are signed. The fingerprint of the key is on the install page.

### Any system with Node.js: npm

```bash
npm install -g mercury-agent-jev
```

To try Mercury without installing it: `npx mercury-agent-jev serve`.

When npm answers `EACCES`, its folder belongs to the administrator. Move it to your own folder once, then install again:

```bash
npm config set prefix ~/.npm-global
export PATH="$HOME/.npm-global/bin:$PATH"      # put this line into ~/.zshrc or ~/.bashrc as well
```

**A computer without internet access.** The npm package is attached to every release as a file. Download it elsewhere, copy it over and run `npm install -g ./mercury-agent-jev-<version>.tgz`. The packages it depends on must be in the npm cache or in a mirror that the computer can reach.

### Docker

You need the folder with the source code, because the image is built from it:

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
echo 'OPENROUTER_API_KEY=<your key>' > .env
docker compose up -d
```

Open <http://localhost:3000>. The first account you register becomes the administrator.

| What | How |
|---|---|
| Keys | `docker-compose.yml` passes on `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and `OPENROUTER_API_KEY`. Add others below `environment` |
| Data | in the volume `mercury-data`, in the container the folder `/data`. It stays when the container is replaced |
| Address | only this computer can reach it (`127.0.0.1:3000`). For others put a [reverse proxy](ADMIN_GUIDE.md#https-and-reverse-proxy) in front |
| Commands | `docker compose exec mercury node packages/cli/dist/bin.js doctor` |
| See what happens | `docker compose logs -f` |
| Stop | `docker compose down` |
| Execution | commands of the agent run inside this container, because it is already separated from your computer |
| Voice without the internet | `docker compose --profile voice up -d --build mercury-voice` builds a larger image with ffmpeg, Whisper and Piper |
| Other base image | `docker build --build-arg NODE_IMAGE=<image> .` |

### Setup script

The script asks for the language model, the decision engine, voice and the administrator, builds Mercury in `~/mercury` and starts it with your computer:

```bash
curl -fsSLO https://raw.githubusercontent.com/ms1963/Mercury-Agent-featuring-Jev/main/scripts/mercury-setup.sh
bash mercury-setup.sh
```

On Windows it is `scripts/mercury-setup.ps1`, with the options `-Provider`, `-Model`, `-Jev`, `-NoJev`, `-Voice`, `-NoVoice`, `-AdminUser`, `-AdminPass`, `-Dir`, `-NoDeploy` and `-Yes`.

| Option | Variable | Meaning |
|---|---|---|
| `--provider openrouter\|ollama` | `MERCURY_PROVIDER` | where the language model comes from |
| `--model <name>` | `MERCURY_MODEL` | language model |
| `--jev`, `--no-jev` | `MERCURY_JEV` | decision engine |
| `--voice`, `--no-voice` | `MERCURY_VOICE` | speech recognition and voice on this computer |
| `--admin-user <name>`, `--admin-pass <password>` | `MERCURY_ADMIN_USER`, `MERCURY_ADMIN_PASS` | administrator |
| `--dir <folder>` | `MERCURY_DIR` | where the source code goes |
| `--no-deploy` | — | do not start it with the computer |
| `--system` | — | Linux: a service of the system instead of your user |
| `--yes` | — | ask nothing |

The key comes from `OPENROUTER_API_KEY`, the address of Ollama from `MERCURY_OLLAMA_BASE`, another copy of the source code from `MERCURY_REPO`.

### Source code

```bash
git clone https://github.com/ms1963/Mercury-Agent-featuring-Jev.git mercury && cd mercury
npm install
npm run build
npm link                    # makes the command mercury available everywhere
```

Without `npm link` write `node packages/cli/dist/bin.js` instead of `mercury`. In one line, into the folder `~/.mercury-src`:

```bash
curl -fsSL https://raw.githubusercontent.com/ms1963/Mercury-Agent-featuring-Jev/main/install.sh | sh
```

How to work on Mercury itself is in the [developer guide](DEVELOPER_GUIDE.md).

## First setup

```bash
mercury setup
```

It asks for three things: your user, the language model, and where commands run. You can start it again at any time to change them.

Without questions, for scripts:

```bash
mercury setup --username admin --password '<password>' --provider ollama --model ollama/llama3.1 --execution isolated
```

You can also leave out the setup, start `mercury serve` and register in the browser. The first account becomes the administrator. Administrators choose the language model in the panel **LLM**.

### Choose a language model

| Provider | What you need | Command |
|---|---|---|
| OpenRouter | key from <https://openrouter.ai/keys>, many models with one key | `mercury model openrouter/openai/gpt-4o-mini` |
| Abacus.AI ChatLLM | key from your ChatLLM account | `mercury model chatllm/route-llm` |
| OpenAI | key | `mercury model openai/gpt-4o-mini` |
| Anthropic | key | `mercury model anthropic/claude-sonnet-4-5` |
| Ollama | the program [Ollama](https://ollama.com), no key, stays on your computer | see below |
| LM Studio | the program [LM Studio](https://lmstudio.ai), no key, stays on your computer | see below |
| Another service | address and key | [integration guide](INTEGRATION_GUIDE.md#language-models) |

**With a key.** The setup does not ask for it. Put it into the file `.env` in the data folder, one line for each provider:

```bash
echo 'OPENROUTER_API_KEY=<your key>' >> ~/.mercury/.env
```

The names are `OPENROUTER_API_KEY`, `CHATLLM_API_KEY` (or `ABACUS_API_KEY`), `OPENAI_API_KEY` and `ANTHROPIC_API_KEY`. Mercury switches a provider on as soon as it finds its key. A key never belongs into `config.yaml`.

A key for OpenRouter also switches on Jev, a small model for decisions such as "is this message a trick?". Mercury works without it. More in the [administration guide](ADMIN_GUIDE.md#decision-engine).

**On your computer, with Ollama:**

```bash
ollama pull llama3.1
mercury config set llm.providers.ollama '{"type":"ollama","enabled":true}'
mercury model ollama/llama3.1
```

**On your computer, with LM Studio.** Load a model there and start its server, then:

```bash
mercury config set llm.providers.lmstudio '{"type":"lmstudio","enabled":true}'
mercury model lmstudio/<name of the model in LM Studio>
```

### Where commands run

Mercury can run commands and programs for you. The setup asks where:

| Choice | What it means |
|---|---|
| `isolated` (usual) | in a Docker container that sees only the working folder. While Docker is not running, Mercury refuses to run commands |
| `host` | directly on your computer, with your rights |

Change it later with `mercury setup --execution host` or `--execution isolated`.

## Start and check

```bash
mercury serve               # web interface, API, schedules and chat platforms, on port 3000
mercury serve --port 8080   # when port 3000 is taken
```

Open <http://localhost:3000> and sign in. Ctrl+C ends the server. For the terminal alone you need no server: `mercury chat "Hello"`.

```bash
mercury doctor              # checks Node.js, data folder, users, language model, Docker, Python, ffmpeg, Git
mercury decisions check     # asks the language model and the decision engine for real
```

To see whether the program itself works, without any language model: `MERCURY_ENABLE_MOCK=1 mercury chat "hello"` answers `Echo: hello`. This variable is for tests only.

## Start with the computer

| Installed with | Command | Restart | Output |
|---|---|---|---|
| Homebrew | `brew services start mercury-agent` | `brew services restart mercury-agent` | `log/mercury-agent.log` in the folder that `brew --prefix` names plus `/var` |
| apt, dnf, zypper | `systemctl --user enable --now mercury-agent` | `systemctl --user restart mercury-agent` | `journalctl --user -u mercury-agent -f` |
| Setup script on a Mac | done by the script | `launchctl kickstart -k gui/$(id -u)/com.mercury.agent` | `~/.mercury/logs` |
| Setup script on Linux | done by the script | `systemctl --user restart mercury` | `journalctl --user -u mercury -f` |
| Setup script on Windows | done by the script, as a scheduled task | end the task and start it again | — |
| Docker | `docker compose up -d` | `docker compose restart` | `docker compose logs -f` |

On Linux `loginctl enable-linger` lets it run while you are not signed in.

With npm, winget or Scoop you start `mercury serve` yourself, or let the task scheduler of your system do it at sign-in.

For a server that others use, run Mercury as a user of its own with a service of the system. How to do this, with HTTPS and a hardened service file, is in the [administration guide](ADMIN_GUIDE.md#run-mercury-on-a-server).

## Where everything is

Settings, keys, conversations and memory are in one folder, the data folder:

| System | Folder |
|---|---|
| macOS, Linux | `~/.mercury` |
| Windows | `%USERPROFILE%\.mercury` |
| Docker | `/data` in the container, volume `mercury-data` |

`MERCURY_HOME` names another folder. The most important files are `config.yaml` (settings), `.env` (keys) and `mercury.db` (everything else). All files are listed in the [data reference](reference/DATA.md). Updating and removing the program never touches this folder.

## Update

`mercury update` works for every installation. It updates Homebrew, npm and source code by itself and shows the right command for the others. Afterwards restart a running server. In the web interface the same is under **Settings**, **Updates**; there Mercury also restarts itself.

| Installed with | Update |
|---|---|
| Homebrew, npm, source code | `mercury update` |
| winget | `winget upgrade --id ms1963.MercuryAgent` |
| Scoop | `scoop update mercury-agent` |
| apt | `sudo apt update && sudo apt install --only-upgrade mercury-agent` |
| dnf | `sudo dnf upgrade --refresh mercury-agent` |
| zypper | `sudo zypper refresh && sudo zypper update mercury-agent` |
| Docker | `git pull && docker compose up -d --build` |

`mercury update --check` only looks whether there is something newer. The database is brought up to date at the next start. A backup before the update costs one command: `mercury backup`.

Every detail, going back to an older version, the restart in each case and what to do when an update fails: [updating Mercury](help/updates.md).

## Move to another computer

1. On the old computer: `mercury backup --include-secrets --out mercury.mbak`. The file contains your keys, so treat it like a password.
2. Install Mercury on the new computer and copy the file over.
3. `mercury import mercury.mbak`. If Mercury was already set up there, add `--force`; the data that is there is saved first.

More in the [backup topic](help/backup.md). From Hermes Agent, `mercury import-agent ~/.hermes` takes over memories, profile and skills.

## Remove

| Installed with | Remove the program |
|---|---|
| Homebrew | `brew services stop mercury-agent`, then `brew uninstall mercury-agent` |
| winget | `winget uninstall --id ms1963.MercuryAgent` |
| Scoop | `scoop uninstall mercury-agent` |
| apt | `sudo apt remove mercury-agent` |
| dnf | `sudo dnf remove mercury-agent` |
| zypper | `sudo zypper remove mercury-agent` |
| npm | `npm uninstall -g mercury-agent-jev` |
| Docker | `docker compose down`; with `-v` the data is deleted as well |
| Setup script | `scripts/mercury-teardown.sh`, on Windows `scripts/mercury-teardown.ps1` |

Your data stays in the data folder. Delete that folder to remove it as well. Three scripts in the source code do this for you; `--backup` saves the data first:

| Script | What it deletes |
|---|---|
| `scripts/mercury-uninstall.sh` | program and data of a normal installation, after asking |
| `scripts/mercury-teardown.sh` | service, source code, npm package, data, profiles, and **backup files** named `mercury-*.mbak`. Move backups you want to keep elsewhere first |
| `scripts/mercury-wipe-all.sh` | every trace of Mercury it can find. It only lists them until you add `--run` |

## When something does not work

Start with `mercury doctor`.

| What you see | Reason | What to do |
|---|---|---|
| `mercury: command not found` | the terminal was open before the installation, or npm's folder is not in the path | open a new terminal; for npm see [above](#any-system-with-nodejs-npm) |
| a message about `node:sqlite` | Node.js is too old | install Node.js 22.5 or newer, or use a package manager |
| "SQLite is an experimental feature" | a note of Node.js | nothing, it does no harm |
| the port is in use | another program, or Mercury runs already | `mercury serve --port 8080` |
| no answer, or "no provider" | no language model is set up | [choose one](#choose-a-language-model), then restart |
| `401` or `403` from the provider | the key is missing, wrong or without credit | check the line in `~/.mercury/.env`, then restart; a corrected value counts only after that |
| model not found | the name is wrong | `mercury model` lists the models Mercury knows; names are written `provider/model` |
| a command was refused because Docker is not running | [execution](#where-commands-run) is `isolated` | start Docker, or `mercury setup --execution host` |
| Ollama does not answer | it is not running | start Ollama; `ollama list` shows its models |
| winget: "No package found" | Microsoft has not checked the package yet | use Scoop |
| the web page stays empty after an update | the browser still has the old files | reload with Ctrl+Shift+R, on a Mac Cmd+Shift+R |
| the update fails | different reasons | [updating Mercury](help/updates.md#troubleshooting) |
| tasks run at the wrong hour | another time zone | `mercury timezone set Europe/Berlin` |

Still stuck? `mercury logs` shows what happened lately. Problems with a server for several people are in the [administration guide](ADMIN_GUIDE.md#troubleshooting). Report an error at <https://github.com/ms1963/Mercury-Agent-featuring-Jev/issues>, with the output of `mercury doctor`.
