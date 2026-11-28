---
name: shipyard
description: Manage projects, Kanban boards, tasks, subtasks, deadlines and notes in a Shipyard folder (the local-first Markdown project manager). Use when the user asks to look at, plan, create, update, move, triage or report on their Shipyard workspaces, projects, boards or tasks, e.g. "what's overdue", "add these tasks to the Sprint board", "move X to Done", "write up the status of project Y".
---

# Shipyard

Shipyard keeps everything in a folder of plain Markdown files, one per record:

```
workspace ─┬─ sub-workspace ...
           └─ project ── board ─┬─ column ── task ── subtask
                                └─ status (board-specific task statuses)
```

Projects with no workspace show under **Unassigned Projects**. Tasks carry a
title, Markdown notes, an optional deadline, a status, tags and subtasks.

## How to work with it

Use the `shipyard-cli` command (installed by the Shipyard repo's
`scripts/install-cli.sh`). If it isn't on the PATH, run the copy bundled with
this skill instead: `python3 scripts/shipyard.py` (same commands; Python 3.8+,
no dependencies). Every write goes through Shipyard's own storage engine
(`shipyard-serve`): atomic writes, correct timestamps, cascading deletes.
Prefer it over editing files by hand.

### 1. Check which data you're on

```bash
shipyard-cli where
```

With no options it uses **the folder the Shipyard app opened last** (or the
share it last connected to), as saved in the app's settings. `where` names the
folder: if the user started the app on a different one (`--data`, portable
mode), pass `--folder`. It starts a private server on 127.0.0.1 for each
command and stops it afterwards. Nothing else to set up. Other cases:

- A specific folder: `shipyard-cli --folder /path/to/folder …` (or
  `SHIPYARD_DATA=/path/to/folder`).
- A share on another machine: `--url 192.168.1.20:7420 --token …` (or
  `SHIPYARD_URL` / `SHIPYARD_TOKEN`); ask the user for the address and token.
- A brand-new, empty data folder: `shipyard-cli init /path/to/folder`.

The desktop app can stay open on the same folder: it picks up changed files
when a view is reopened. If `shipyard-serve` can't be found, the error says how
to install it; as a last resort read and edit the files directly following
`references/format.md` (reading is always safe; for writes, follow that file's
rules exactly).

### 2. Look before you change

```bash
S=shipyard-cli               # or: S="python3 scripts/shipyard.py"
$S tree                     # workspaces › projects › boards, with ids
$S board "Sprint Board"     # columns and their tasks, in order
$S task task-36847f1b36c2   # one task: notes, subtasks, column
$S find "login"             # search names, descriptions and notes
$S due --days 7             # overdue and upcoming tasks
```

Add `--json` (before or after the command) for machine-readable output.
Names are matched exactly and case-insensitively; when a name is ambiguous
the client lists the matching ids. Use the id then. Column names are only
unique within a board, so pass `--board` with a column name, or use its id.

### 3. Make changes

```bash
$S add-workspace "Clients"                       # --parent for a sub-workspace
$S add-project "Website" --workspace "Clients" --description "Relaunch in Q1"
$S add-board "Sprint 1" --project "Website"      # columns: To Do, In Progress, Done
$S add-board "Bugs" --project "Website" --columns "New,Triaged,Fixing,Fixed"
$S add-column "Blocked" --board "Sprint 1"

$S add-task "Design hero section" --board "Sprint 1" --column "To Do" \
   --deadline 2026-12-05 --status "In Progress" --tag Design \
   --subtask "Wireframe" --subtask "Review with marketing" \
   --notes $'## Goal\n\nA clearer first screen.'
$S update-task <task-id> --append-notes "Agreed copy with marketing."
$S update-task <task-id> --deadline none --add-tag Urgent --remove-tag Design
$S move-task <task-id> --column "Done" --status Done   # --position 0 = top
$S add-subtask <task-id> "Write tests"
$S check <subtask-id>                                  # --undo to uncheck

$S update project "Website" --data '{"name": "Website 2.0", "workspace": "Clients"}'
$S update board "Sprint 1" --data '{"name": "Sprint 2", "project": "Website"}'
$S delete task <id> --yes
```

Long text (`--notes`, `--append-notes`, `--description`, `--data`) can be
`-` to read stdin, or `@file.md` to read a file that exists (other text that
starts with `@` is kept as is; write `@@` for a literal leading `@`).
Deadlines are `YYYY-MM-DD` (stored as the end of that day, local time). Statuses: `To Do`, `In Progress` and `Done` are built in; any other
name is created as a status on that board.

For anything not covered, `$S raw <operation> --table <t> --id <id> --data '<json>'`
sends a query directly. Operations: `findAll`, `findById`, `create`, `update`,
`delete`, `getBoardWithDetails`, `getProjectsWithWorkspaces`.

## Rules

- **Read before writing.** Look at the board or task first so you work from
  current ids and don't create duplicates (`find` before `add-task`).
- **Deletes cascade and can't be undone.** Deleting a workspace deletes its
  sub-workspaces (its projects become Unassigned); a project deletes its boards;
  a board deletes its columns, statuses and tasks; a column deletes its tasks; a
  task deletes its subtasks. Always confirm with the user first, naming what will
  go, then pass `--yes`. Prefer moving tasks to a Done column over deleting them.
- **Bulk changes:** say what you're about to do (how many tasks, which board)
  before doing it, unless the user already spelled it out.
- **Notes are Markdown.** Headings, lists, `- [ ]` checklists, code, links and
  images work, plus `++underline++`, `==highlight==` and `[[Wiki Link]]`. Use
  `--append-notes` to add to notes without losing what's there.
- **Don't expose tokens.** Remote shares are plain HTTP with a bearer token;
  don't print or store a token anywhere it wasn't already.
- **Report what changed**, with names and ids, so the user can find it in the app.
  Open views refresh when the user next opens them.

## Typical requests

- *"What's on my plate this week?"* → `due --days 7` (`--days 0` = today and
  overdue; tasks with status Done or in a column named Done are left out),
  group by board, call out overdue items first.
- *"Plan out feature X"* → `tree` to find the project, create or pick a board,
  add tasks with subtasks and deadlines, then show the result with `board`.
- *"Status report for project Y"* → `tree --json` for its boards, `board --json`
  for each, then summarise tasks per column, overdue items and blockers.
- *"Triage the bugs board"* → `board`, propose tags, statuses and order, apply
  after the user agrees, using `update-task` and `move-task --position`.

See `references/format.md` for every record's fields and the on-disk format.
