# Tools

<!-- Written by scripts/gen-reference.mjs from packages/tools/src. Change it there, not here. -->

The 127 built-in tools in 25 toolsets, with their arguments. The model calls them by itself. Tools from MCP servers, plugins and your own tools come on top: [integration guide](../INTEGRATION_GUIDE.md#mcp-servers), [developer guide](../DEVELOPER_GUIDE.md#extend-mercury).

Whether a tool may run at all, and whether it asks first, depends on its light, the rules and the user: [security](../SECURITY.md#what-an-agent-may-do). `mercury tools list` shows the light of every tool, `mercury tools state <tool> red` sets one. A program can call a tool without a model with `POST /api/tools/:name/run` ([HTTP API](HTTP_API.md)).

The risk is `safe` (reads or calculates), `moderate` (changes something that can be taken back, or goes to the internet) or `dangerous`.

## Toolsets

| Toolset | Tools | Names |
|---|---|---|
| [Files](#files-files) `files` | 20 | `read_file`, `write_file`, `edit_file`, `list_dir`, `search_files`, `find_files`, `file_info`, `delete_file`, `move_file`, `make_dir`, `offer_download`, `multi_edit`, `apply_patch`, `run_checks`, `diagnostics`, `checkpoint_list`, `checkpoint_restore`, `repo_map`, `code_lookup`, `code_rename` |
| [Terminal](#terminal-terminal) `terminal` | 1 | `terminal` |
| [Processes](#processes-process) `process` | 4 | `process_start`, `process_list`, `process_output`, `process_kill` |
| [Web](#web-web) `web` | 6 | `web_search`, `web_fetch`, `http_request`, `rss_read`, `weather`, `web_read` |
| [Browser](#browser-browser) `browser` | 6 | `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_back`, `browser_screenshot` |
| [Code](#code-code) `code` | 1 | `execute_code` |
| [Git](#git-git) `git` | 7 | `git_status`, `git_diff`, `git_commit`, `git_branch`, `git_worktree`, `git_log`, `git_blame` |
| [Code hosting](#code-hosting-forge) `forge` | 8 | `git_push`, `pr_create`, `pr_view`, `pr_comments`, `pr_reply`, `ci_status`, `ci_logs`, `issue_view` |
| [Documentation of packages](#documentation-of-packages-docs) `docs` | 2 | `docs_lookup`, `package_info` |
| [Notebooks](#notebooks-notebook) `notebook` | 2 | `notebook_edit`, `notebook_run` |
| [Media](#media-media) `media` | 13 | `view_image`, `image_generate`, `generate_image`, `text_to_speech`, `speech_to_text`, `describe_image`, `show_molecule`, `show_image`, `play_video`, `play_audio`, `open_image`, `open_audio`, `open_video` |
| [Databases](#databases-database) `database` | 1 | `db_query` |
| [Small helpers](#small-helpers-utility) `utility` | 11 | `calculator`, `current_time`, `date_calc`, `unit_convert`, `regex_extract`, `text_diff`, `text_stats`, `hash_text`, `base64`, `uuid`, `todo` |
| [Data](#data-data) `data` | 9 | `json_query`, `csv_parse`, `yaml_convert`, `sqlite_query`, `archive`, `document_text`, `document_generate`, `spreadsheet_generate`, `generate_pptx` |
| [System](#system-system) `system` | 1 | `system_info` |
| [Memory](#memory-memory) `memory` | 7 | `memory`, `memory_store`, `memory_recall`, `memory_forget`, `knowledge_ingest`, `session_search`, `user_profile` |
| [Skills](#skills-skills) `skills` | 6 | `skills_list`, `skill_view`, `skill_manage`, `skill_install`, `skill_compose`, `extend_yourself` |
| [Agents and workflows](#agents-and-workflows-agents) `agents` | 4 | `delegate_task`, `run_workflow`, `list_workflows`, `ask_user` |
| [Schedules](#schedules-schedule) `schedule` | 3 | `schedule_create`, `schedule_list`, `schedule_manage` |
| [Messages](#messages-messaging) `messaging` | 2 | `send_message`, `list_platforms` |
| [Decisions](#decisions-decisions) `decisions` | 3 | `decide_choice`, `decide_noul`, `decide_score` |
| [Vector search](#vector-search-vector) `vector` | 2 | `vector_index`, `vector_search` |
| [Wiki](#wiki-wiki) `wiki` | 3 | `wiki_ingest`, `wiki_query`, `wiki_lint` |
| [Documents](#documents-documents) `documents` | 2 | `document_read`, `document_write` |
| [Commands](#commands-exec) `exec` | 3 | `run_python`, `run_shell_script`, `run_application` |

## Files (files)

### `read_file`

Read a text file. Optionally pass offset (1-based line) and limit (number of lines). A long file comes in parts: the answer names the offset of the next one.

Risk `safe`; its result counts as text from outside; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |
| `offset` | number | First line (1-based) |
| `limit` | number | Max lines |

### `write_file`

Create or overwrite a text file (or append with append=true). Creates parent folders. To hand the finished file to the user as a real, clickable download link, call offer_download with its path afterwards.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |
| `content` (needed) | text | Full file content |
| `append` | `true`, `false` | Append instead of overwrite |

### `edit_file`

Replace an exact text fragment in a file (patch). old_text must match exactly once unless replace_all=true.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |
| `old_text` (needed) | text | Exact text to replace |
| `new_text` (needed) | text | Replacement text |
| `replace_all` | `true`, `false` | Replace every occurrence |

### `list_dir`

List files and folders in a directory (recursive=true lists all files below it, without node_modules, .git and what .gitignore lists).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` | text | Directory (default: workdir) |
| `recursive` | `true`, `false` | List recursively |
| `include_ignored` | `true`, `false` | With recursive: also files that .gitignore lists |

### `search_files`

Search file contents with a JavaScript regular expression (like grep). Returns path:line: text. Leaves out node_modules, dist and what .gitignore lists.

Risk `safe`; its result counts as text from outside; at most 47 s.

| Argument | Values | Meaning |
|---|---|---|
| `pattern` (needed) | text | Regular expression |
| `path` | text | Directory or file (default: the whole workspace) |
| `glob` | text | Only files matching this glob, e.g. **/*.{ts,tsx} or *.py |
| `ignore_case` | `true`, `false` | Case-insensitive |
| `max_results` | number | Max matches (default 100) |
| `include_ignored` | `true`, `false` | Also search files that .gitignore lists |

### `find_files`

Find files by glob pattern, e.g. "**/*.md", "src/*.{ts,tsx}" or a file name. Leaves out node_modules, dist and what .gitignore lists.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `glob` (needed) | text | Glob pattern |
| `path` | text | Base directory |
| `include_ignored` | `true`, `false` | Also find files that .gitignore lists |

### `file_info`

Get size, type and modification time of a file or folder.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path |

### `delete_file`

Delete a file (snapshotted, so it can be restored with /rollback). Folders are not deleted.

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; can ask by itself.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |

### `move_file`

Move or rename a file.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `from` (needed) | text | Source path |
| `to` (needed) | text | Destination path |

### `make_dir`

Create a directory (including parents).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Directory path |

### `offer_download`

Give the user a file as a REAL, clickable download link; a directory is packaged into a .zip. This is the ONLY correct way to hand over a file: never write a link to a made-up path such as sandbox:/..., file://... or a bare server path.

Risk `safe`; at most 180 s.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path of the file or directory to offer (inside the working dir) |
| `name` | text | Download filename (default: the file/dir name; directories get a .zip suffix) |

### `multi_edit`

Apply several exact-string edits to ONE file, in order, all or nothing. The rules of edit_file hold for each: read the file first; old_string must match once, or set replace_all. Use this instead of several edit_file calls to one file.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |
| `edits` (needed) | list of entries | Ordered list of edits to apply to the file |

### `apply_patch`

Apply a patch to several files, all or nothing: if any hunk does not match the current files, nothing is written and you see what was expected. Format: "*** Begin Patch" / "*** Update File: p" with @@ hunks of " "/"-"/"+" lines / "*** Add File: p" with "+" lines / "*** Delete File: p" / "*** Move File: a -> b" / "*** End Patch".

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `patch` (needed) | text | The patch text (Codex envelope) |

### `run_checks`

Run the project's checks (typecheck, lint, test, build, format) and return PASS/FAIL for each. The commands come from .mercury/checks.json, else from the build files of the project (package.json, pyproject.toml, Cargo.toml, go.mod, pom.xml, build.gradle, Makefile). Pass kinds to run a subset, test_filter to narrow the tests.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `kinds` | list of texts | Which checks to run (default: all detected) |
| `paths` | list of texts | Limit scope to these paths where the tool supports it |
| `test_filter` | text | Filter passed to the test runner (e.g. a test name or file) |

### `diagnostics`

Errors of the given files without running a test, as "file:line:col severity code message". TypeScript is checked with the project's own tsc; Python, JavaScript, Go, Rust, C, C++ and Java by their language server, where there is one. Without paths: the whole TypeScript project, or else the files this conversation changed.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `paths` | list of texts | Files to look at (default: whole project) |
| `severity` | `error`, `warning`, `info` | Only show this severity |

### `checkpoint_list`

List the filesystem checkpoints for this session (id, time, and the files each one can restore), newest first. Use with checkpoint_restore to undo edits.

Risk `safe`.

No arguments.

### `checkpoint_restore`

Restore files to a checkpoint (from checkpoint_list), also uncommitted and non-git files. The current state is checkpointed first, so a restore can be undone.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `checkpoint_id` (needed) | text | Checkpoint id (from checkpoint_list) |
| `paths` | list of texts | Restore only these files (default: all in the checkpoint) |

### `repo_map`

A compact map of the workspace: the top-level definitions of each source file (classes, functions, exported consts, types, methods). TypeScript/JavaScript and Python get signatures; other source files are listed by name. Use it to orient yourself in an unfamiliar codebase.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `paths` | list of texts | Limit the map to these files/directories (default: whole workspace) |
| `focus` | text | Rank files whose path contains this substring first |
| `max_tokens` | number | Approximate output budget in tokens (default 2000) |

### `code_lookup`

Ask the language server of the project about a name: "definition" (with its source), "references" (every use), "callers" (which functions call it), "implementations", "type" (signature and documentation), "symbols" (what a file defines, or where in the project something with this name is). It understands the code, so it tells apart things with the same name that search_files mixes up. Name the symbol ("save" or "Store.save"); add path, and line, when several have this name. TypeScript, JavaScript and Python, and Go, Rust, C, C++ and Java where their server is installed.

Risk `safe`; its result counts as text from outside; result up to 24,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `operation` (needed) | `definition`, `references`, `callers`, `implementations`, `type`, `symbols` | What you want to know |
| `symbol` | text | The name; for "symbols" with a path not needed |
| `path` | text | A file in which the name is |
| `line` | number | The line in this file (1-based) |

### `code_rename`

Rename a function, class, variable, method, type or field everywhere in the project, with the help of the language server: definition and every real use, not other things with the same name. All files change together or none. Better than search and replace. Run the checks afterwards.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `symbol` (needed) | text | The name now, e.g. "save" or "Store.save" |
| `new_name` (needed) | text | The new name |
| `path` | text | A file in which the name is, when several things have it |
| `line` | number | The line in this file (1-based) |

## Terminal (terminal)

### `terminal`

Run a shell command and return stdout/stderr/exit code. Use process_start for long-running servers.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `command` (needed) | text | Shell command |
| `cwd` | text | Working directory |
| `timeout_s` | number | Timeout in seconds (default 60, at most 600; builds and tests need more than the default) |

## Processes (process)

### `process_start`

Start a long-running background command (e.g. a dev server). Returns a process id.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself.

| Argument | Values | Meaning |
|---|---|---|
| `command` (needed) | text | Shell command |
| `cwd` | text | Working directory |

### `process_list`

List background processes started by you.

Risk `safe`.

No arguments.

### `process_output`

Read the latest output of a background process.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `id` (needed) | text | Process id |
| `tail` | number | Characters from the end (default 4000) |

### `process_kill`

Stop a background process.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `id` (needed) | text | Process id |
| `signal` | `TERM` | Signal |

## Web (web)

### `web_search`

Search the web. Returns titles, URLs and snippets. For several searches give them all as "queries" in ONE call (up to 10, run side by side) instead of calling the tool again and again or looping in a script.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `query` | text | Search query |
| `queries` | list of texts | Several search queries at once (up to 10); results come back per query |
| `max_results` | number | Number of results per query (default 5) |

### `web_fetch`

Fetch a web page and return readable text (format=text), raw HTML (html) or the list of links (links). For several pages give them all as "urls" in ONE call (up to 10, fetched side by side).

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `url` | text | URL |
| `urls` | list of texts | Several URLs at once (up to 10) |
| `format` | `text`, `html`, `links` | Output format |
| `max_chars` | number | Max characters of the whole answer (default 20000; shared by all pages) |

### `http_request`

Make an HTTP request (GET/POST/PUT/PATCH/DELETE) to an API and return status, headers and body. Loopback hosts (localhost / 127.0.0.1 / ::1) are reachable by default — use this to test a dev server you started locally; other private-network hosts still require tools.web.allowPrivateNetworks. Any non-GET request requires approval.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; can ask by itself; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `url` (needed) | text | URL |
| `method` | `GET`, `POST`, `PUT`, `PATCH`, `DELETE` | HTTP method |
| `headers` | entries | Request headers |
| `body` | text | Request body |

### `rss_read`

Read an RSS or Atom feed and list the latest items.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `url` (needed) | text | Feed URL |
| `max_items` | number | Max items (default 10) |

### `weather`

Current weather and 3-day forecast for a place (Open-Meteo, no API key).

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `location` (needed) | text | City or place name |

### `web_read`

Open a web page (gated, requires approval) and return its readable main content — title and article text, boilerplate removed. For several pages give them all as "urls" in ONE call (up to 10, read side by side, one approval for the list). Set render=true to run a headless browser (executes JavaScript) for JS-heavy pages, otherwise plain HTTP is used. Optionally includes the page links.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; can ask by itself; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `url` | text | Page URL to read |
| `urls` | list of texts | Several page URLs at once (up to 10) |
| `include_links` | `true`, `false` | Also list the page links |
| `max_chars` | number | Max characters of the whole answer (default 20000; shared by all pages) |
| `render` | `true`, `false` | Render with a headless browser (executes JavaScript) before extracting — for JS-heavy pages. Defaults to tools.web.render. |

## Browser (browser)

### `browser_navigate`

Open a URL in the browser and return a text snapshot with numbered interactive elements.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `url` (needed) | text | URL to open |

### `browser_snapshot`

Return the current page snapshot again.

Risk `safe`; its result counts as text from outside.

No arguments.

### `browser_click`

Click the interactive element with the given [number] from the snapshot.

Risk `moderate`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `ref` (needed) | number | Element number |

### `browser_type`

Type text into an input element; submit=true presses Enter.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `ref` (needed) | number | Element number |
| `text` (needed) | text | Text to type |
| `submit` | `true`, `false` | Press Enter afterwards |

### `browser_back`

Go back to the previous page.

Risk `safe`; its result counts as text from outside.

No arguments.

### `browser_screenshot`

Take a full-page screenshot (playwright backend) and attach it.

Risk `safe`.

No arguments.

## Code (code)

### `execute_code`

Run a Python or JavaScript script that can call other tools programmatically: Python `call_tool("web_search", query="x")`, JS `await callTool("read_file", {path: "a.txt"})`. Use it to batch many tool calls or process data. Print results to stdout.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `code` (needed) | text | Script source |
| `language` | `python`, `javascript` | Language (default python) |

## Git (git)

### `git_status`

Show git status (branch and changed files) of a repository.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` | text | Repository path |

### `git_diff`

Show the git diff of uncommitted (or staged) changes.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` | text | Repository path |
| `staged` | `true`, `false` | Staged changes only |
| `file` | text | Limit to file |

### `git_commit`

Stage files (default: all changes) and create a commit. Files with secrets that git does not know yet (.env, keys) are left out unless you name them.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` | text | Repository path |
| `message` (needed) | text | Commit message |
| `files` | list of texts | Files to stage |

### `git_branch`

Manage git branches: list (current marked with "*"), create (does not switch to it), switch, delete (safe delete; refuses the current branch).

Risk `moderate`; needs a grant when `security.grants.enabled` is on; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `create`, `switch`, `list`, `delete` | What to do |
| `name` | text | Branch name (required for create/switch/delete) |
| `from` | text | Base ref the new branch starts from (create only; default: current HEAD) |
| `path` | text | Repository path (default: workspace) |

### `git_worktree`

Manage git worktrees (checkouts of the same repo in separate directories). action=list shows existing worktrees; add creates a worktree at "path" (optionally checking out/creating "branch"); remove deletes the worktree at "path". Paths are confined to the workspace. Returns OK/ERROR.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `add`, `remove`, `list` | What to do |
| `path` | text | Worktree directory (required for add/remove) |
| `branch` | text | Branch to check out or create in the new worktree (add only) |
| `repo` | text | Repository path (default: workspace) |

### `git_log`

Show recent commits, one line each: "<hash>  <date>  <author>  <subject>".

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `paths` | list of texts | Limit history to these files/directories |
| `limit` | number | Max commits (default 20) |
| `grep` | text | Only commits whose message matches this substring |
| `repo` | text | Repository path (default: workspace) |

### `git_blame`

Show who last changed each line of a range, and when: "L<n>  <hash>  <date>  <author>  <code>".

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File to blame |
| `start_line` (needed) | number | First line (1-based, inclusive) |
| `end_line` (needed) | number | Last line (1-based, inclusive) |
| `repo` | text | Repository path (default: workspace) |

## Code hosting (forge)

### `git_push`

Push the commits of the current branch to its remote "origin". Requires approval. Never overwrites work of others.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `path` | text | Repository path (default: workspace) |

### `pr_create`

Open a GitHub pull request from the current branch. Requires approval. Does NOT merge anything.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `title` (needed) | text | PR title |
| `body` | text | PR description (markdown) |
| `base` | text | Base branch to merge into (default: repo default branch) |
| `draft` | `true`, `false` | Open as a draft PR |
| `path` | text | Repository path (default: workspace) |

### `pr_view`

Show a GitHub pull request: title, state, author, branches and body. Pass number, or omit it to view the PR for the current branch. Read-only.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `number` | number | PR number (default: PR for the current branch) |
| `path` | text | Repository path |

### `pr_comments`

List review and issue comments on a GitHub pull request.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `number` (needed) | number | PR number |
| `unresolved_only` | `true`, `false` | Only unresolved review threads |
| `path` | text | Repository path |

### `pr_reply`

Reply to a specific review comment on a GitHub pull request. Requires approval. Pass the PR number, the review comment_id to reply to, and the reply body.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `number` (needed) | number | PR number |
| `comment_id` (needed) | number | Review comment id to reply to |
| `body` (needed) | text | Reply text |
| `path` | text | Repository path |

### `ci_status`

Show CI status (checks / workflow runs) for a git ref or a pull request. Pass ref (branch/sha, default: current branch) or pr (number). Read-only.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `ref` | text | Branch or commit sha (default: current branch) |
| `pr` | number | PR number |
| `path` | text | Repository path |

### `ci_logs`

Show the logs of a GitHub Actions run (run_id from ci_status). Without the gh CLI only a summary of the failed jobs is available.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `run_id` (needed) | number | Workflow run id |
| `failed_only` | `true`, `false` | Only failed steps |
| `path` | text | Repository path |

### `issue_view`

Show a GitHub issue: title, state, author, labels and body. Read-only.

Risk `safe`; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `number` (needed) | number | Issue number |
| `path` | text | Repository path |

## Documentation of packages (docs)

### `docs_lookup`

Look up documentation for an npm package: description, links, available versions and the part of the README about "topic". Without "version" it takes the one pinned in the lockfile of the project.

Risk `safe`; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides.

| Argument | Values | Meaning |
|---|---|---|
| `library` (needed) | text | Package/library name (npm) |
| `version` | text | Specific version (default: version pinned in the project, else latest) |
| `topic` | text | Topic/section to focus the README excerpt on |
| `path` | text | Project path for lockfile resolution (default: workspace) |

### `package_info`

Look up a package on npm, PyPI or crates.io: latest or requested version, description, deprecation, license, links and recent versions.

Risk `safe`; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `ecosystem` (needed) | `npm`, `pypi`, `cargo` | Package registry |
| `name` (needed) | text | Package/crate name |
| `version` | text | Specific version (default: latest) |

## Notebooks (notebook)

### `notebook_edit`

Edit a Jupyter notebook (.ipynb) cell. action=replace changes a cell's source and/or cell_type; insert adds a new cell at cell_index (shifting the rest); delete removes the cell at cell_index. The notebook JSON is parsed and only the targeted cell changes — all other cells, their metadata and the notebook nbformat/metadata are preserved. Requires the file to have been read first (read-before-write guard); the previous content is checkpointed. Returns OK/ERROR; never throws.

Risk `moderate`; needs a grant when `security.grants.enabled` is on.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Notebook (.ipynb) path |
| `cell_index` (needed) | number | Zero-based cell index (for insert, the position to insert at) |
| `action` (needed) | `replace`, `insert`, `delete` | Cell operation |
| `source` | text | New cell source (replace/insert) |
| `cell_type` | `code`, `markdown`, `raw` | Cell type (replace/insert; default code on insert) |

### `notebook_run`

Execute a Jupyter notebook via `jupyter nbconvert --execute` (runs its code), writing results back in place, and return a summary of cell outputs (truncated). Optionally target a single cell with cell_index. Returns a clear ERROR (never throws) if jupyter is not installed. Executes arbitrary code — requires approval and is excluded from read-only plan mode.

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Notebook (.ipynb) path |
| `cell_index` | number | Execute only this cell (default: whole notebook) |
| `timeout_s` | number | Per-cell execution timeout in seconds (default 60) |

## Media (media)

### `view_image`

Look at an image file of the workspace (screenshot, diagram, mockup). A model that can see gets the image itself; the format, size in pixels and bytes are always returned.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Image file path (inside the workspace) |

### `image_generate`

Generate an image from a text prompt. The image is attached to the reply.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `prompt` (needed) | text | Image description |
| `size` | `1024x1024`, `1792x1024`, `1024x1792` | Size |

### `generate_image`

Generate an image from a text prompt using OpenAI gpt-image-1 and attach it to the reply. Requires an OpenAI API key, resolved via ${SECRET:openai_api_key} (or the OPENAI_API_KEY env var). Use this when the user asks you to CREATE/DRAW/RENDER a new image; use show_image to find an existing photo and show_molecule for chemical structures.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `prompt` (needed) | text | What the image should depict (be specific about subject, style, composition) |
| `size` | `1024x1024`, `1536x1024`, `1024x1536`, `auto` | Image size (default "1024x1024") |
| `filename` | text | Base filename without extension (default "generated-image") |

### `text_to_speech`

Convert text to speech audio and attach it (voice reply).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Text to speak |
| `voice` | text | Voice name |

### `speech_to_text`

Transcribe an uploaded audio attachment.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `attachment_id` (needed) | text | Attachment id |

### `describe_image`

Ask a vision-capable model about an uploaded image attachment.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `attachment_id` (needed) | text | Attachment id |
| `question` | text | What to look for |

### `show_molecule`

Show the chemical structure of a molecule by name (e.g. "caffeine", "aspirin"). Fetches a real 2D (or 3D) structure image from PubChem and a short description. Use this when the user asks to SEE a molecule/compound. Include the returned ```media block verbatim in your reply so the structure renders inline.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `name` (needed) | text | Compound name, e.g. "caffeine" |
| `dimension` | `2d`, `3d` | Structure view (default 2d) |

### `show_image`

Find a real image on the web and show it inline. Use this when the user explicitly asks to SEE a picture/photo of something (set animated=true for a GIF/animation). For chemical structures use show_molecule instead. The image is proxied and attached; include the returned ```media block verbatim in your reply.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `query` (needed) | text | What to show, e.g. "red panda" |
| `animated` | `true`, `false` | Prefer an animated GIF |

### `play_video`

Find a video on the web (e.g. "latest Matthew Berman episode") and embed a YouTube player inline. Use this when the user explicitly asks to WATCH/play a video. Include the returned ```media block verbatim in your reply.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `query` (needed) | text | What to play, e.g. "latest Matthew Berman video" |

### `play_audio`

Find a song/track or other audio (e.g. "Satisfaction by The Rolling Stones") and embed a playable player inline, optionally starting at start_seconds. Use this when the user asks to HEAR/play audio or music. Mercury never streams raw copyrighted audio — it locates the official track and returns an embedded player to press play. Include the returned ```media block verbatim in your reply.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `query` (needed) | text | What to play, e.g. "Satisfaction Rolling Stones" |
| `start_seconds` | number | Start offset in seconds |

### `open_image`

Show a LOCAL image file from the workspace inline (and open it with the OS image viewer when a desktop is available). Supports png, jpg, jpeg, gif, webp, bmp, svg. For images on the web use show_image instead. Include the returned ```media block verbatim in your reply so the image renders.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path to a local image file inside the workspace |

### `open_audio`

Play a LOCAL audio file from the workspace inline (and open it with the OS audio player when a desktop is available). Supports mp3, wav, ogg, flac, m4a, aac. For music on the web use play_audio instead. Include the returned ```media block verbatim in your reply so the player renders.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path to a local audio file inside the workspace |

### `open_video`

Play a LOCAL video file from the workspace inline (and open it with the OS video player when a desktop is available). Supports mp4, webm, mov, mkv, ogv. For videos on the web use play_video instead. Include the returned ```media block verbatim in your reply so the player renders.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path to a local video file inside the workspace |

## Databases (database)

### `db_query`

Run a SQL query against a SQLite database (connection = file path or sqlite:… — uses the sqlite3 CLI) or PostgreSQL (connection = postgres://… or postgresql://… — uses the psql CLI). read_only defaults to true and REJECTS obvious mutating statements (INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE/…); set read_only=false (requires approval) to allow writes. "limit" caps rows for a bare SELECT. Returns an ERROR (never throws) when the required CLI is not installed. No database driver is bundled.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `connection` (needed) | text | SQLite file path / sqlite:… , or postgres://… / postgresql://… connection string |
| `sql` (needed) | text | SQL statement to execute |
| `read_only` | `true`, `false` | Reject mutating statements (default true) |
| `limit` | number | Max rows to return for a bare SELECT |

## Small helpers (utility)

### `calculator`

Evaluate an arithmetic expression exactly, e.g. "(3+4)*2^3", "sqrt(2)", "17 % 5".

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `expression` (needed) | text | Expression |

### `current_time`

Current date and time, optionally in an IANA time zone (e.g. Europe/Berlin).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `timezone` | text | IANA time zone |

### `date_calc`

Date arithmetic: add N days/weeks/months/years to a date, or compute days between date and until.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `date` | text | Start date (ISO, default today) |
| `add` | number | Amount to add (negative to subtract) |
| `unit` | `days`, `weeks`, `months`, `years` | Unit |
| `until` | text | Second date for a difference |

### `unit_convert`

Convert between units (length, mass, volume, time, data, temperature C/F/K).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `value` (needed) | number | Value |
| `from` (needed) | text | From unit, e.g. km |
| `to` (needed) | text | To unit, e.g. mi |

### `regex_extract`

Extract all regex matches (with capture groups) from text.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Input text |
| `pattern` (needed) | text | Regular expression |
| `flags` | text | Flags, e.g. "i" |

### `text_diff`

Line-by-line diff of two texts (- removed, + added).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `a` (needed) | text | Original text |
| `b` (needed) | text | New text |

### `text_stats`

Count characters, words, lines and estimated tokens of a text.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Text |

### `hash_text`

Hash text with sha256 (default), sha1, sha512 or md5.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Text |
| `algorithm` | `sha256`, `sha1`, `sha512`, `md5` | Algorithm |

### `base64`

Base64 encode or decode text.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Input |
| `mode` (needed) | `encode`, `decode` | Mode |

### `uuid`

Generate random UUIDs.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `count` | number | How many (default 1) |

### `todo`

Manage a task list for the current session: add items, mark one done (1-based index), list or clear.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `add`, `done`, `list`, `clear` | Action |
| `items` | list of texts | Items to add |
| `index` | number | Item number for done |

## Data (data)

### `json_query`

Extract a value from JSON (inline or a file) with a path like "items[0].name".

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `json` | text | JSON text |
| `file` | text | JSON file path |
| `path` | text | Path, e.g. data.items[2].id |

### `csv_parse`

Parse CSV (inline or file) into JSON objects using the header row. Also reports column names and row count.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `csv` | text | CSV text |
| `file` | text | CSV file path |
| `delimiter` | text | Delimiter (default ,) |
| `limit` | number | Max rows returned (default 50) |

### `yaml_convert`

Convert YAML to JSON or JSON to YAML.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `text` (needed) | text | Input text |
| `to` (needed) | `json`, `yaml` | Target format |

### `sqlite_query`

Run SQL against a SQLite database file in the workspace. Read-only unless write=true.

Risk `moderate`; can ask by itself.

| Argument | Values | Meaning |
|---|---|---|
| `file` (needed) | text | Database file |
| `sql` (needed) | text | SQL statement |
| `write` | `true`, `false` | Allow modifications |

### `archive`

Create, extract or list .tar.gz / .zip archives (uses tar/unzip/zip).

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `create`, `extract`, `list` | Action |
| `archive` (needed) | text | Archive path |
| `files` | list of texts | Files to add (create) |
| `dest` | text | Destination folder (extract) |

### `document_text`

Extract text from a document (PDF via pdftotext, Word .docx, Excel .xlsx, PowerPoint .pptx, HTML, plain text).

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | File path |

### `document_generate`

Generate a document file from Markdown or HTML source and attach it to the reply. Output formats: pdf, docx (Word), html, pptx (PowerPoint — splits on headings / "---" slide breaks), md. PDF/DOCX/PPTX use host pandoc (+ libreoffice for PDF).

Risk `safe`; at most 300 s.

| Argument | Values | Meaning |
|---|---|---|
| `content` (needed) | text | Document source text (Markdown by default, or HTML if from="html") |
| `to` (needed) | `pdf`, `docx`, `html`, `pptx`, `md` | Output format |
| `from` | `markdown`, `html` | Source format (default markdown) |
| `filename` | text | Base filename without extension (default "document") |

### `spreadsheet_generate`

Generate an Excel .xlsx spreadsheet from structured data and attach it to the reply. Provide either rows (a JSON array of objects or of arrays) or csv (CSV text). Optional header (column names) and sheet_name.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `rows` | text | JSON array: array of objects (keys → columns) or array of row arrays |
| `csv` | text | CSV text (alternative to rows) |
| `header` | list of texts | Optional explicit header row |
| `sheet_name` | text | Worksheet name (default "Sheet1") |
| `filename` | text | Base filename without extension (default "spreadsheet") |

### `generate_pptx`

Generate a valid PowerPoint (.pptx) from a structured outline using python-pptx and attach it to the reply. Takes a title plus a JSON `slides` array ([{title, bullets:[...], notes?}]); populates the title + body placeholders, applies the Mercury brand theme, and VALIDATES the output by re-parsing it (slide count + non-empty text) before returning. Use this instead of document_generate(to="pptx") for reliable, non-empty decks.

Risk `safe`; at most 300 s.

| Argument | Values | Meaning |
|---|---|---|
| `title` (needed) | text | Deck title (shown on the title slide) |
| `slides` (needed) | text | JSON array of content slides: [{"title": "...", "bullets": ["...", "..."], "notes": "optional speaker notes"}] |
| `subtitle` | text | Optional subtitle/author line for the title slide |
| `author` | text | Optional author (used as the title-slide subtitle when subtitle is absent) |
| `filename` | text | Base filename without extension (default "presentation") |
| `theme` | `mercury`, `light`, `dark` | Brand theme (default "mercury") |
| `minTextLen` | number | Minimum total characters of slide text required for the deck to be considered valid (default 1) |

## System (system)

### `system_info`

Host information: OS, CPU, memory, uptime, Node version.

Risk `safe`.

No arguments.

## Memory (memory)

### `memory`

Curated persistent memory that is always in your prompt. target=memory (MEMORY.md: environment facts, conventions, lessons) or user (USER.md: who the user is, preferences). Keep entries short; the files are size-bounded and the oldest entries are dropped.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `add`, `replace`, `remove`, `view` | Action |
| `target` | `memory`, `user` | Which file (default memory) |
| `content` | text | Entry text (add/replace) |
| `match` | text | Text identifying the entry to remove/replace |

### `memory_store`

Store a fact/lesson/preference/note in long-term memory (searchable later with memory_recall).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `content` (needed) | text | What to remember |
| `kind` | `fact`, `lesson`, `preference`, `note` | Kind |
| `tags` | list of texts | Tags |
| `importance` | number | 0..1 |

### `memory_recall`

Search long-term memory (hybrid keyword + semantic) for relevant facts.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `query` (needed) | text | What to look for |
| `k` | number | Max results (default 5) |

### `memory_forget`

Delete long-term memories by id or matching text.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `id_or_text` (needed) | text | Memory id or text |

### `knowledge_ingest`

Ingest a document file (PDF/DOCX/XLSX/PPTX/MD/TXT/JSON/CSV/HTML) into the knowledge store: text is extracted, chunked with provenance and indexed for grounded recall (knowledge is searched automatically and via memory_recall/searchKnowledge). Provide path (inside the path jail). Re-ingesting a file of the same name/uri replaces its old chunks. Image/audio/video and malformed/scanned files are rejected, never ingested as placeholder text.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path to the document file to ingest (inside the path jail) |
| `title` | text | Optional display title (defaults to the filename) |
| `uri` | text | Optional source URI; also used as the idempotency key |
| `tags` | list of texts | Tags |
| `ns` | text | Optional namespace |

### `session_search`

Full-text search over your past conversations with this user; summarize=true returns an LLM summary of what was found.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `query` (needed) | text | Search terms |
| `limit` | number | Max hits (default 8) |
| `summarize` | `true`, `false` | Summarize results |

### `user_profile`

View or update the dialectic user model (inferred traits and preferences of the user).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `view`, `observe`, `remove` | Action |
| `text` | text | Observation (observe) or trait text (remove) |

## Skills (skills)

### `skills_list`

List available skills (name + description). With query, return the best matching skills.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `query` | text | Optional search query |

### `skill_view`

Load the full instructions of a skill (or one of its supporting files). Do this before following a skill.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `name` (needed) | text | Skill name |
| `file` | text | Optional supporting file inside the skill folder |

### `skill_manage`

Create a new skill or improve an existing one (procedural memory). Write the body as a reusable procedure: When to use, Steps, Pitfalls, Verification. Create skills after solving non-trivial tasks.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `action` (needed) | `create`, `update` | Action |
| `name` (needed) | text | Skill name (lowercase-with-dashes) |
| `description` | text | One sentence: when to use it |
| `body` | text | Markdown instructions |
| `tags` | list of texts | Tags |

### `skill_install`

Install skills from a local folder or a git URL (admin only).

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; can ask by itself.

| Argument | Values | Meaning |
|---|---|---|
| `source` (needed) | text | Folder path or git URL |
| `subdir` | text | Sub-folder inside the repo |

### `skill_compose`

Run a composed skill: an ordered pipeline of tool calls and nested sub-skills. Each step is {tool, args} to call a tool, or {skill, steps, inputs} to run a nested sub-skill. Intermediate results are cached; recursion is depth- and cycle-guarded. Every tool step still goes through normal policy/approval.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `skill` (needed) | text | Name for this composition (used for caching and cycle detection) |
| `steps` (needed) | list of entries | Ordered pipeline steps |
| `inputs` | entries | Static inputs for the composition (part of its cache key) |

### `extend_yourself`

Give yourself a new, permanent tool. Use it when the user asks for a new tool or asks you to extend yourself, when a request cannot be done with the tools you have, or when you would have to write the same kind of throwaway program again and again. The tool is written, tested in a sandbox and can be called right after this call returns (within the same answer), unless a permission or approval is missing. Do not use it for a one-off task that existing tools or one short program can do, and do not write a stand-alone script when the user asked for a tool.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; at most 900 s.

| Argument | Values | Meaning |
|---|---|---|
| `need` (needed) | text | What the tool does, in one sentence, general enough to be used again. Example: "Detect the language of a source file and compile it, for Python, TypeScript, Go, Rust, C and C++" |
| `details` | text | Precise requirements: which inputs, what it returns, important cases, limits, which programs or web addresses it uses |
| `examples` | list of texts | Real requests that the tool should handle, in the words of the user |
| `build_now` | `true`, `false` | false = only note the need for later. Default true |

## Agents and workflows (agents)

### `delegate_task`

Delegate work to isolated subagents with fresh context. Pass one goal, or tasks=[...] to run several in parallel. role explore, implement, review or test-triage sets a role prompt and default toolsets ("explore" and "review" are read-oriented); any other text is used as guidance. A subagent knows only what you give it and returns only its final summary: give each goal full context. In code mode, several subagents that change files work in a copy of the project each, and their changes are merged when they end; run the checks afterwards.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `goal` | text | Task for a single subagent |
| `context` | text | Background information the subagent needs |
| `role` | text | Role preset: explore \| implement \| review \| test-triage (or free-text role guidance) |
| `toolsets` | list of texts | Restrict the subagent to these toolsets |
| `tools` | list of texts | Alias for toolsets |
| `workdir` | text | Working directory for the subagent (within the workspace) |
| `budget` | number | Max tool-loop iterations for the subagent |
| `own_copy` | `true`, `false` | Whether each subagent that changes files gets a copy of the project of its own. Default: only in code mode, for several of them |
| `tasks` | list of entries | Multiple tasks run in parallel |

### `run_workflow`

Run a multi-agent workflow (pipeline, coordinator-worker, debate, map-reduce, ...) by name, or "auto" to let the router pick one.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `workflow` (needed) | text | Workflow name or "auto" |
| `input` (needed) | text | Input for the workflow |

### `list_workflows`

List available workflow definitions and template types.

Risk `safe`.

No arguments.

### `ask_user`

Ask the user when you are blocked by something you cannot settle from the conversation, the files or a reasonable default (a missing credential, an irreversible choice). STOP after calling this and wait for the reply in their next message; do not guess the answer. Use sparingly.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `question` (needed) | text | The single, specific question to ask the user |
| `options` | list of texts | Optional list of suggested answers/choices |

## Schedules (schedule)

### `schedule_create`

Schedule a recurring or one-time task. when: natural language ("every weekday at 9am", "every 2 hours", "in 10 minutes", "tomorrow at 8") or cron. Times count in the time zone of the scheduler; pass timezone when the user means another one. deliver_to: "platform:target" (e.g. "telegram:12345"); defaults to the current chat.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `when` (needed) | text | When to run |
| `task` (needed) | text | Prompt to run (may reference a skill: "use skill X to ...") |
| `name` | text | Short name |
| `deliver_to` | text | platform:target |
| `timezone` | text | IANA time zone for the times in "when", e.g. Europe/Berlin |

### `schedule_list`

List your scheduled jobs.

Risk `safe`.

No arguments.

### `schedule_manage`

Pause, resume, delete, edit (when/task/timezone) or immediately run a scheduled job.

Risk `moderate`.

| Argument | Values | Meaning |
|---|---|---|
| `id` (needed) | text | Job id |
| `action` (needed) | `pause`, `resume`, `delete`, `run_now`, `edit` | Action |
| `when` | text | New schedule (edit) |
| `task` | text | New task (edit) |
| `timezone` | text | New IANA time zone (edit); "default" = that of the scheduler |

## Messages (messaging)

### `send_message`

Send a message through a connected messaging platform (telegram, discord, slack, email, ...). target = chat id / channel / address.

Risk `moderate`; needs a grant when `security.grants.enabled` is on; can ask by itself.

| Argument | Values | Meaning |
|---|---|---|
| `platform` (needed) | text | Platform name |
| `target` (needed) | text | Chat/channel/address |
| `text` (needed) | text | Message text |

### `list_platforms`

List messaging platforms that can be used with send_message.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `limit` | number | unused |

## Decisions (decisions)

### `decide_choice`

Make a calibrated choice between options. options = {key: "criterion describing when to pick it"}. Returns the chosen key with confidence.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `state` (needed) | text | Facts/situation to decide on |
| `instructions` (needed) | text | The question |
| `options` (needed) | entries | Map of option key → criterion |

### `decide_noul`

Yes/no judgment with calibrated confidence (e.g. "Is this answer complete?").

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `state` (needed) | text | Facts/situation |
| `instructions` (needed) | text | Yes/no question |

### `decide_score`

Grade something on an ordered scale. levels = ["poor", "ok", "good", "excellent"] (low → high).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `state` (needed) | text | What to grade |
| `instructions` (needed) | text | Grading question |
| `levels` (needed) | list of texts | Ordered levels, low to high |

## Vector search (vector)

### `vector_index`

Add text snippets to a named in-memory vector collection for semantic search (session-scoped scratch index).

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `collection` (needed) | text | Collection name |
| `texts` (needed) | list of texts | Snippets to index |

### `vector_search`

Semantic search in a vector collection created with vector_index.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `collection` (needed) | text | Collection name |
| `query` (needed) | text | Query |
| `k` | number | Results (default 5) |

## Wiki (wiki)

### `wiki_ingest`

Ingest a source into the LLM Wiki: the source is stored immutably under raw/, then the LLM synthesises new cross-linked markdown pages or adds what is new to existing ones, and the index is updated. A long source is read in parts to its end. Nothing is removed from a page: a changed statement keeps its former wording in brackets. Provide either text (literal content) or path (a text file to read). Optionally name the stored source and give synthesis guidance.

Risk `moderate`; at most 3600 s.

| Argument | Values | Meaning |
|---|---|---|
| `text` | text | Literal source text to ingest |
| `path` | text | Path to a source file to ingest (inside the path jail) |
| `name` | text | Filename to store the source under in raw/ |
| `instruction` | text | Optional guidance for how to synthesise the page(s) |

### `wiki_query`

Answer a question from the LLM Wiki: finds the pages that belong to it, in any language, and answers from them, citing the underlying raw source files.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `question` (needed) | text | The question to answer from the wiki |
| `k` | number | Max pages to consult (default 6) |

### `wiki_lint`

Run quality checks over the LLM Wiki: orphan pages, broken internal links, stub/gap pages, stale pages (a source file changed after it was read) and (LLM-assisted) contradictions. delta only checks pages touched since the last lint; no_llm skips the contradiction check.

Risk `safe`.

| Argument | Values | Meaning |
|---|---|---|
| `delta` | `true`, `false` | Only check pages changed since the last lint |
| `no_llm` | `true`, `false` | Skip the LLM contradiction check |

## Documents (documents)

### `document_read`

Read and analyse a document file inside the workspace. Supports Word (.docx), Markdown (.md), plain text (.txt), PDF (.pdf) and HTML (.html). Returns the extracted text plus a short analysis (word/line count and a heading outline when present). Set analyze=false to return just the raw extracted text.

Risk `safe`; its result counts as text from outside.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Path to the document inside the workspace |
| `analyze` | `true`, `false` | Include an analysis summary (default true) |
| `max_chars` | number | Max characters of body text to return (default 20000) |

### `document_write`

Create and save a document file ON DISK inside the workspace, from Markdown or HTML source. The output format is chosen by the file extension: .docx (Word), .md (Markdown), .txt (plain text), .pdf (PDF) or .html (HTML). Unlike document_generate (which returns an attachment), this writes to the given path. docx/pdf/html use host pandoc (+ libreoffice for PDF).

Risk `moderate`; needs a grant when `security.grants.enabled` is on; at most 300 s.

| Argument | Values | Meaning |
|---|---|---|
| `path` (needed) | text | Destination path inside the workspace, e.g. "notes/report.docx" |
| `content` (needed) | text | Document source (Markdown by default, or HTML when from="html") |
| `from` | `markdown`, `html` | Source format (default markdown) |
| `overwrite` | `true`, `false` | Overwrite an existing file (default false) |

## Commands (exec)

### `run_python`

Run a Python program on the host and return stdout/stderr/exit code. Provide inline `code` OR a `path` to a .py file inside the workspace. Optional args, cwd, stdin and timeout_s. DANGEROUS: runs arbitrary code on the host.

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `code` | text | Inline Python source to run (alternative to path) |
| `path` | text | Path to a .py file inside the workspace (alternative to code) |
| `args` | list of texts | Command-line arguments passed to the program |
| `cwd` | text | Working directory (inside the path jail) |
| `timeout_s` | number | Timeout in seconds (default 60, max 600) |
| `stdin` | text | Text written to the program stdin |

### `run_shell_script`

Run a shell script on the host with a chosen interpreter (bash, sh, pwsh/powershell) and return stdout/stderr/exit code. Provide inline `script` OR a `path` to a script file inside the workspace. DANGEROUS: runs arbitrary shell commands on the host.

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `script` | text | Inline script source to run (alternative to path) |
| `path` | text | Path to a script file inside the workspace (alternative to script) |
| `interpreter` | `bash`, `sh`, `pwsh`, `powershell` | Interpreter (default bash) |
| `args` | list of texts | Arguments passed to the script |
| `cwd` | text | Working directory (inside the path jail) |
| `timeout_s` | number | Timeout in seconds (default 60, max 600) |
| `stdin` | text | Text written to the script stdin |

### `run_application`

Launch a host application / executable with arguments and return stdout/stderr/exit code. `app` is the executable name (resolved on PATH) or a path inside the workspace. DANGEROUS: runs arbitrary programs on the host.

Risk `dangerous`; needs a grant when `security.grants.enabled` is on; works on this computer: for people who are not administrators `tools.hostAccess.nonAdmin` decides; can ask by itself; result up to 32,000 characters.

| Argument | Values | Meaning |
|---|---|---|
| `app` (needed) | text | Executable name (on PATH) or path inside the workspace |
| `args` | list of texts | Command-line arguments |
| `cwd` | text | Working directory (inside the path jail) |
| `timeout_s` | number | Timeout in seconds (default 60, max 600) |
| `stdin` | text | Text written to the program stdin |
