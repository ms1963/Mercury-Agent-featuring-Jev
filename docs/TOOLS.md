# Built-in Tools

<!-- GENERATED FILE — do not edit by hand.
     Regenerate with: node scripts/gen-tools-doc.mjs -->

Mercury ships **127 built-in tools**, registered automatically at startup
(`registerBuiltinTools()` in `packages/tools/src/index.ts`). These are compiled
TypeScript, not files on disk — the `tools/` directory at the repository root holds
only *example* external tools (Go / JS / Python) that show how to add your own.

The agent is given the tools allowed by the active toolsets and policy; see
[docs/EXTENDING.md](EXTENDING.md) to add your own, and [docs/SECURITY.md](SECURITY.md)
for approvals, the path jail and the SSRF guard that govern tool use.

## Summary

| Toolset | Count |
| --- | ---: |
| Agents & workflows | 4 |
| Browser automation | 6 |
| Code & sandbox | 1 |
| Code hosting & CI | 8 |
| Data | 9 |
| Database | 1 |
| Decisions & reasoning | 3 |
| Documentation | 2 |
| documents | 2 |
| Execution | 3 |
| Files | 20 |
| Git | 7 |
| Media | 13 |
| Memory | 7 |
| Messaging | 2 |
| Notebooks | 2 |
| Processes | 4 |
| Scheduler | 3 |
| Skills | 6 |
| System | 1 |
| Terminal & processes | 1 |
| Utility | 11 |
| Vector search | 2 |
| Web | 6 |
| Wiki | 3 |
| **Total** | **127** |

## Agents & workflows

| Tool | Description |
| --- | --- |
| `ask_user` | Ask the user when you are blocked by something you cannot settle from the conversation, the files or a reasonable default (a missing credential, an irreversible choice). STOP after calling this and wait for the reply in their next message; do not guess the answer. Use sparingly. |
| `delegate_task` | Delegate work to isolated subagents with fresh context. Pass one goal, or tasks=[...] to run several in parallel. role explore, implement, review or test-triage sets a role prompt and default toolsets ("explore" and "review" are read-oriented); any other text is used as guidance. A subagent knows only what you give it and returns only its final summary: give each goal full context. In code mode, several subagents that change files work in a copy of the project each, and their changes are merged when they end; run the checks afterwards. |
| `list_workflows` | List available workflow definitions and template types. |
| `run_workflow` | Run a multi-agent workflow (pipeline, coordinator-worker, debate, map-reduce, ...) by name, or "auto" to let the router pick one. |

## Browser automation

| Tool | Description |
| --- | --- |
| `browser_back` | Go back to the previous page. |
| `browser_click` | Click the interactive element with the given [number] from the snapshot. |
| `browser_navigate` | Open a URL in the browser and return a text snapshot with numbered interactive elements. |
| `browser_screenshot` | Take a full-page screenshot (playwright backend) and attach it. |
| `browser_snapshot` | Return the current page snapshot again. |
| `browser_type` | Type text into an input element; submit=true presses Enter. |

## Code & sandbox

| Tool | Description |
| --- | --- |
| `execute_code` | Run a Python or JavaScript script that can call other tools programmatically: Python `call_tool("web_search", query="x")`, JS `await callTool("read_file", {path: "a.txt"})`. Use it to batch many tool calls or process data. Print results to stdout. |

## Code hosting & CI

| Tool | Description |
| --- | --- |
| `ci_logs` | Show the logs of a GitHub Actions run (run_id from ci_status). Without the gh CLI only a summary of the failed jobs is available. |
| `ci_status` | Show CI status (checks / workflow runs) for a git ref or a pull request. Pass ref (branch/sha, default:  |
| `git_push` | Push the commits of the current branch to its remote "origin". Requires approval. Never overwrites work of others. |
| `issue_view` | Show a GitHub issue: title, state, author, labels and body. Read-only. |
| `pr_comments` | List review and issue comments on a GitHub pull request. |
| `pr_create` | Open a GitHub pull request from the current branch. Requires approval. Does NOT merge anything. |
| `pr_reply` | Reply to a specific review comment on a GitHub pull request. Requires approval. Pass the PR number, the  |
| `pr_view` | Show a GitHub pull request: title, state, author, branches and body. Pass number, or omit it to view  |

## Data

| Tool | Description |
| --- | --- |
| `archive` | Create, extract or list .tar.gz / .zip archives (uses tar/unzip/zip). |
| `csv_parse` | Parse CSV (inline or file) into JSON objects using the header row. Also reports column names and row count. |
| `document_generate` | Generate a document file from Markdown or HTML source and attach it to the reply. Output formats: pdf, docx (Word), html, pptx (PowerPoint — splits on headings / "---" slide breaks), md. PDF/DOCX/PPTX use host pandoc (+ libreoffice for PDF). |
| `document_text` | Extract text from a document (PDF via pdftotext, Word .docx, Excel .xlsx, PowerPoint .pptx, HTML, plain text). |
| `generate_pptx` | Generate a valid PowerPoint (.pptx) from a structured outline using python-pptx and attach it to the reply. Takes a title plus a JSON `slides` array ([{title, bullets:[...], notes?}]); populates the title + body placeholders, applies the Mercury brand theme, and VALIDATES the output by re-parsing it (slide count + non-empty text) before returning. Use this instead of document_generate(to="pptx") for reliable, non-empty decks. |
| `json_query` | Extract a value from JSON (inline or a file) with a path like "items[0].name". |
| `spreadsheet_generate` | Generate an Excel .xlsx spreadsheet from structured data and attach it to the reply. Provide either rows (a JSON array of objects or of arrays) or csv (CSV text). Optional header (column names) and sheet_name. |
| `sqlite_query` | Run SQL against a SQLite database file in the workspace. Read-only unless write=true. |
| `yaml_convert` | Convert YAML to JSON or JSON to YAML. |

## Database

| Tool | Description |
| --- | --- |
| `db_query` | Run a SQL query against a SQLite database (connection = file path or sqlite:… — uses the sqlite3 CLI) or  |

## Decisions & reasoning

| Tool | Description |
| --- | --- |
| `decide_choice` | Make a calibrated choice between options. options = {key: "criterion describing when to pick it"}. Returns the chosen key with confidence. |
| `decide_noul` | Yes/no judgment with calibrated confidence (e.g. "Is this answer complete?"). |
| `decide_score` | Grade something on an ordered scale. levels = ["poor", "ok", "good", "excellent"] (low → high). |

## Documentation

| Tool | Description |
| --- | --- |
| `docs_lookup` | Look up documentation for an npm package: description, links, available versions and the part of the README about "topic". Without "version" it takes the one pinned in the lockfile of the project. |
| `package_info` | Look up a package on npm, PyPI or crates.io: latest or requested version, description, deprecation, license, links and recent versions. |

## documents

| Tool | Description |
| --- | --- |
| `document_read` | Read and analyse a document file inside the workspace. Supports Word (.docx), Markdown (.md), plain text (.txt),  |
| `document_write` | Create and save a document file ON DISK inside the workspace, from Markdown or HTML source. The output format  |

## Execution

| Tool | Description |
| --- | --- |
| `run_application` | Launch a host application / executable with arguments and return stdout/stderr/exit code. `app` is the  |
| `run_python` | Run a Python program on the host and return stdout/stderr/exit code. Provide inline `code` OR a `path` to a .py  |
| `run_shell_script` | Run a shell script on the host with a chosen interpreter (bash, sh, pwsh/powershell) and return  |

## Files

| Tool | Description |
| --- | --- |
| `apply_patch` | Apply a patch to several files, all or nothing: if any hunk does not match the current files, nothing is written and you see what was expected. Format: "*** Begin Patch" / "*** Update File: p" with @@ hunks of " "/"-"/"+" lines / "*** Add File: p" with "+" lines / "*** Delete File: p" / "*** Move File: a -> b" / "*** End Patch". |
| `checkpoint_list` | List the filesystem checkpoints for this session (id, time, and the files each one can restore), newest first. Use with checkpoint_restore to undo edits. |
| `checkpoint_restore` | Restore files to a checkpoint (from checkpoint_list), also uncommitted and non-git files. The current state is checkpointed first, so a restore can be undone. |
| `code_lookup` | Ask the language server of the project about a name: "definition" (with its source), "references" (every use), "callers" (which functions call it), "implementations", "type" (signature and documentation), "symbols" (what a file defines, or where in the project something with this name is).  |
| `code_rename` | Rename a function, class, variable, method, type or field everywhere in the project, with the help of the language server: definition and every real use, not other things with the same name. All files change together or none. Better than search and replace. Run the checks afterwards. |
| `delete_file` | Delete a file (snapshotted, so it can be restored with /rollback). Folders are not deleted. |
| `diagnostics` | Errors of the given files without running a test, as "file:line:col severity code message". TypeScript is checked with the project's own tsc; Python, JavaScript, Go, Rust, C, C++ and Java by their language server, where there is one. Without paths: the whole TypeScript project, or else the files this conversation changed. |
| `edit_file` | Replace an exact text fragment in a file (patch). old_text must match exactly once unless replace_all=true. |
| `file_info` | Get size, type and modification time of a file or folder. |
| `find_files` | Find files by glob pattern, e.g. "**/*.md", "src/*.{ts,tsx}" or a file name. Leaves out node_modules, dist and what .gitignore lists. |
| `list_dir` | List files and folders in a directory (recursive=true lists all files below it, without node_modules, .git and what .gitignore lists). |
| `make_dir` | Create a directory (including parents). |
| `move_file` | Move or rename a file. |
| `multi_edit` | Apply several exact-string edits to ONE file, in order, all or nothing. The rules of edit_file hold for each: read the file first; old_string must match once, or set replace_all. Use this instead of several edit_file calls to one file. |
| `offer_download` | Give the user a file as a REAL, clickable download link; a directory is packaged into a .zip. This is the ONLY correct way to hand over a file: never write a link to a made-up path such as sandbox:/..., file://... or a bare server path. |
| `read_file` | Read a text file. Optionally pass offset (1-based line) and limit (number of lines). A long file comes in parts: the answer names the offset of the next one. |
| `repo_map` | A compact map of the workspace: the top-level definitions of each source file (classes, functions, exported consts, types, methods). TypeScript/JavaScript and Python get signatures; other source files are listed by name. Use it to orient yourself in an unfamiliar codebase. |
| `run_checks` | Run the project's checks (typecheck, lint, test, build, format) and return PASS/FAIL for each. The commands come from .mercury/checks.json, else from the build files of the project (package.json, pyproject.toml, Cargo.toml, go.mod, pom.xml, build.gradle, Makefile). Pass kinds to run a subset, test_filter to narrow the tests. |
| `search_files` | Search file contents with a JavaScript regular expression (like grep). Returns path:line: text. Leaves out node_modules, dist and what  |
| `write_file` | Create or overwrite a text file (or append with append=true). Creates parent folders.  |

## Git

| Tool | Description |
| --- | --- |
| `git_blame` | Show who last changed each line of a range, and when: "L<n>  <hash>  <date>  <author>  <code>". |
| `git_branch` | Manage git branches: list (current marked with "*"), create (does not switch to it), switch, delete (safe delete; refuses the current branch). |
| `git_commit` | Stage files (default: all changes) and create a commit. |
| `git_diff` | Show the git diff of uncommitted (or staged) changes. |
| `git_log` | Show recent commits, one line each: "<hash>  <date>  <author>  <subject>". |
| `git_status` | Show git status (branch and changed files) of a repository. |
| `git_worktree` | Manage git worktrees (checkouts of the same repo in separate directories). action=list shows existing  |

## Media

| Tool | Description |
| --- | --- |
| `describe_image` | Ask a vision-capable model about an uploaded image attachment. |
| `generate_image` | Generate an image from a text prompt using OpenAI gpt-image-1 and attach it to the reply. Requires an OpenAI API key, resolved via ${SECRET:openai_api_key} (or the OPENAI_API_KEY env var). Use this when the user asks you to CREATE/DRAW/RENDER a new image; use show_image to find an existing photo and show_molecule for chemical structures. |
| `image_generate` | Generate an image from a text prompt. The image is attached to the reply. |
| `open_audio` | Play a LOCAL audio file from the workspace inline (and open it with the OS audio player when a desktop is available).  |
| `open_image` | Show a LOCAL image file from the workspace inline (and open it with the OS image viewer when a desktop is available).  |
| `open_video` | Play a LOCAL video file from the workspace inline (and open it with the OS video player when a desktop is available).  |
| `play_audio` | Find a song/track or other audio (e.g. "Satisfaction by The Rolling Stones") and embed a playable player inline,  |
| `play_video` | Find a video on the web (e.g. "latest Matthew Berman episode") and embed a YouTube player inline. Use this when  |
| `show_image` | Find a real image on the web and show it inline. Use this when the user explicitly asks to SEE a picture/photo  |
| `show_molecule` | Show the chemical structure of a molecule by name (e.g. "caffeine", "aspirin"). Fetches a real 2D (or 3D)  |
| `speech_to_text` | Transcribe an uploaded audio attachment. |
| `text_to_speech` | Convert text to speech audio and attach it (voice reply). |
| `view_image` | Look at an image file of the workspace (screenshot, diagram, mockup). A model that can see gets the image itself; the format, size in pixels and bytes are always returned. |

## Memory

| Tool | Description |
| --- | --- |
| `knowledge_ingest` | Ingest a document file (PDF/DOCX/XLSX/PPTX/MD/TXT/JSON/CSV/HTML) into the knowledge store: text is extracted, chunked with provenance and indexed for grounded recall (knowledge is searched automatically and via memory_recall/searchKnowledge). Provide path (inside the path jail). Re-ingesting a file of the same name/uri replaces its old chunks. Image/audio/video and malformed/scanned files are rejected, never ingested as placeholder text. |
| `memory` | Curated persistent memory that is always in your prompt. target=memory (MEMORY.md: environment facts, conventions, lessons) or user (USER.md: who the user is, preferences). Keep entries short; the files are size-bounded and the oldest entries are dropped. |
| `memory_forget` | Delete long-term memories by id or matching text. |
| `memory_recall` | Search long-term memory (hybrid keyword + semantic) for relevant facts. |
| `memory_store` | Store a fact/lesson/preference/note in long-term memory (searchable later with memory_recall). |
| `session_search` | Full-text search over your past conversations with this user; summarize=true returns an LLM summary of what was found. |
| `user_profile` | View or update the dialectic user model (inferred traits and preferences of the user). |

## Messaging

| Tool | Description |
| --- | --- |
| `list_platforms` | List messaging platforms that can be used with send_message. |
| `send_message` | Send a message through a connected messaging platform (telegram, discord, slack, email, ...). target = chat id / channel / address. |

## Notebooks

| Tool | Description |
| --- | --- |
| `notebook_edit` | Edit a Jupyter notebook (.ipynb) cell. action=replace changes a cell's source and/or cell_type;  |
| `notebook_run` | Execute a Jupyter notebook via `jupyter nbconvert --execute` (runs its code), writing results back in  |

## Processes

| Tool | Description |
| --- | --- |
| `process_kill` | Stop a background process. |
| `process_list` | List background processes started by you. |
| `process_output` | Read the latest output of a background process. |
| `process_start` | Start a long-running background command (e.g. a dev server). Returns a process id. |

## Scheduler

| Tool | Description |
| --- | --- |
| `schedule_create` | Schedule a recurring or one-time task. when: natural language ("every weekday at 9am", "every 2 hours", "in 10 minutes", "tomorrow at 8") or cron. deliver_to: "platform:target" (e.g. "telegram:12345"); defaults to the current chat. |
| `schedule_list` | List your scheduled jobs. |
| `schedule_manage` | Pause, resume, delete, edit (when/task) or immediately run a scheduled job. |

## Skills

| Tool | Description |
| --- | --- |
| `extend_yourself` | Give yourself a new, permanent tool. Use it when the user asks for a new tool or asks you to extend yourself, when a request cannot be done with the tools you have, or when you would have to write the same kind of throwaway program again and again. The tool is written, tested in a sandbox and can be called right after this call returns (within the same answer), unless a permission or approval is missing. Do not use it for a one-off task that existing tools or one short program can do, and do not write a stand-alone script when the user asked for a tool. |
| `skill_compose` | Run a composed skill: an ordered pipeline of tool calls and nested sub-skills. Each step is {tool, args} to call a tool, or {skill, steps, inputs} to run a nested sub-skill. Intermediate results are cached; recursion is depth- and cycle-guarded. Every tool step still goes through normal policy/approval. |
| `skill_install` | Install skills from a local folder or a git URL (admin only). |
| `skill_manage` | Create a new skill or improve an existing one (procedural memory). Write the body as a reusable procedure: When to use, Steps, Pitfalls, Verification. Create skills after solving non-trivial tasks. |
| `skill_view` | Load the full instructions of a skill (or one of its supporting files). Do this before following a skill. |
| `skills_list` | List available skills (name + description). With query, return the best matching skills. |

## System

| Tool | Description |
| --- | --- |
| `system_info` | Host information: OS, CPU, memory, uptime, Node version. |

## Terminal & processes

| Tool | Description |
| --- | --- |
| `terminal` | Run a shell command and return stdout/stderr/exit code. Use process_start for long-running servers. |

## Utility

| Tool | Description |
| --- | --- |
| `base64` | Base64 encode or decode text. |
| `calculator` | Evaluate an arithmetic expression exactly, e.g. "(3+4)*2^3", "sqrt(2)", "17 % 5". |
| `current_time` | Current date and time, optionally in an IANA time zone (e.g. Europe/Berlin). |
| `date_calc` | Date arithmetic: add N days/weeks/months/years to a date, or compute days between date and until. |
| `hash_text` | Hash text with sha256 (default), sha1, sha512 or md5. |
| `regex_extract` | Extract all regex matches (with capture groups) from text. |
| `text_diff` | Line-by-line diff of two texts (- removed, + added). |
| `text_stats` | Count characters, words, lines and estimated tokens of a text. |
| `todo` | Manage a task list for the current session: add items, mark one done (1-based index), list or clear. |
| `unit_convert` | Convert between units (length, mass, volume, time, data, temperature C/F/K). |
| `uuid` | Generate random UUIDs. |

## Vector search

| Tool | Description |
| --- | --- |
| `vector_index` | Add text snippets to a named in-memory vector collection for semantic search (session-scoped scratch index). |
| `vector_search` | Semantic search in a vector collection created with vector_index. |

## Web

| Tool | Description |
| --- | --- |
| `http_request` | Make an HTTP request (GET/POST/PUT/PATCH/DELETE) to an API and return status, headers and body.  |
| `rss_read` | Read an RSS or Atom feed and list the latest items. |
| `weather` | Current weather and 3-day forecast for a place (Open-Meteo, no API key). |
| `web_fetch` | Fetch a web page and return readable text (format=text), raw HTML (html) or the list of links (links).  |
| `web_read` | Open a web page (gated, requires approval) and return its readable main content — title and article text, boilerplate removed.  |
| `web_search` | Search the web. Returns titles, URLs and snippets. For several searches give them all as "queries" in ONE call  |

## Wiki

| Tool | Description |
| --- | --- |
| `wiki_ingest` | Ingest a source into the LLM Wiki: the source is stored immutably under raw/, then the LLM synthesises new cross-linked markdown pages or adds what is new to existing ones, and the index is updated. A long source is read in parts to its end. Nothing is removed from a page: a changed statement keeps its former wording in brackets. Provide either text (literal content) or path (a text file to read). Optionally name the stored source and give synthesis guidance. |
| `wiki_lint` | Run quality checks over the LLM Wiki: orphan pages, broken internal links, stub/gap pages, stale pages (a source file changed after it was read) and (LLM-assisted) contradictions. delta only checks pages touched since the last lint; no_llm skips the contradiction check. |
| `wiki_query` | Answer a question from the LLM Wiki: finds the pages that belong to it, in any language, and answers from them, citing the underlying raw source files. |

