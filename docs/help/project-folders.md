# Project folders

A conversation can work in one folder. File tools, commands, checks and git then all see the same files, so
Mercury can read a program, change it, build it, run its tests and commit the result.

## In the web interface

Choose **Project** next to the message box. Create an empty folder, or give the https address of a git
repository to copy it. The conversation remembers its folder. In any chat `/folder` lists your folders,
`/folder <name>` switches, `/folder new <name>` or `/folder new <address>` creates one, `/folder none` leaves it.

The button next to the folder says what Mercury may do without asking: Plan, Ask or Auto. `mercury help code-mode`
explains it.

The folders lie in your own workspace on the server. Commands, checks and git run in a container that sees only
the chosen folder and files you attached. It has git, Node.js, Python and a C compiler. Packages installed there
stay for that folder. A private repository can be copied from GitHub by an admin when the server has a token
(`GH_TOKEN`). Ask for a download to get the whole folder as a zip file.

**Commits.** `/folder author Ann Lee <ann@example.org>` sets whom your commits name; without it they name Mercury Agent.

**Push.** An admin can say "push this": Mercury asks, then sends the branch to GitHub with the token of the server (`GH_TOKEN`).
The token never reaches the folder or its container, and work of others is never overwritten.

## On the command line and in an editor

`mercury code` works on the project in the current folder and asks before changes. `mercury chat` inside a software
project works in the current folder too; `--folder <dir>` names another one and
`--no-folder` none. An editor connected over ACP uses the folder it has open. Commands run in a Linux container on
that folder, where `.git` can only be read; checks and git run on your computer. On a Mac or Windows computer
`npm install` in the container therefore installs Linux programs. With `tools.terminal.backend: local` commands
run directly on your computer.

## First use and settings

The first command builds the image of the container once. That needs Docker, access to Docker Hub and the Debian
package servers, and about 900 MB. Settings are under `tools.projectFolders`: `image` (your own image instead of
`auto`), `memory`, `cpus`, `maxIterations` (steps per message, default 100) and `model`, the model
for conversations with a folder. Other chats keep theirs, and a model you choose yourself always counts: see
"Choosing the model" in `mercury help code-mode`.
