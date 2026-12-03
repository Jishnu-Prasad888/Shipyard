---
name: shipyard
description: Read and edit Shipyard projects, Kanban boards, tasks, canvases and notes in an Obsidian vault (the diagram-first Markdown project manager). Use when the user asks to look at, plan, create, update, move, triage or report on their Shipyard projects, boards or tasks, e.g. "what's overdue", "add these tasks to the Website board", "move X to Done", "put the plan on the map", "write up the status of project Y".
---

# Shipyard

Shipyard keeps everything as plain files in a vault folder (often an Obsidian
vault). There is no database and no CLI: read and edit the files directly.
The desktop app watches the folder and shows changes immediately.

```
<vault>/
  <Project>/
    <Project>.md     the project (front matter: shipyard: project)
    Board.md         columns and tasks (Obsidian Kanban format)
    Map.canvas       the diagram (JSON Canvas format)
    <Task note>.md   only for tasks whose notes outgrew the card
```

Read `references/format.md` before writing anything: it has the exact syntax
for boards, task lines and canvases, and the rules that keep files readable by
both Shipyard and Obsidian.

## Finding things

- Projects: folders containing `<folder name>.md` whose front matter has
  `shipyard: project`. Find them with
  `grep -rl --include='*.md' '^shipyard: project' <vault>`.
- Boards: `.md` files whose front matter contains `kanban-plugin:`.
- Tasks: checklist lines (`- [ ] …`) directly under a `## Column` heading in a
  board. Indented lines under a task are its subtasks and short notes.
- Dates: `@{YYYY-MM-DD}` on a task line (also `📅 YYYY-MM-DD`). Overdue means
  the date is before today and the task is unticked and not in a column marked
  `**Complete**`.
- Dated checklist lines in ordinary notes also count as tasks.
- Skip `.obsidian/`, `.shipyard/`, `.trash/` and `.git/`.

## Changing things

1. Read the whole file first; change only the lines you mean to.
2. Keep the board's front matter, `**Complete**` markers, the `***` archive
   section and the `%% kanban:settings %%` block exactly as they are.
3. Moving a task = cutting its line **and its indented lines** and pasting
   them under another heading. Moving into a `**Complete**` column ticks it.
4. Never remove a trailing `^block-id` from a task: canvases point at it.
5. New project: create the folder, `<Name>/<Name>.md` with
   `shipyard: project`, `Board.md` and `Map.canvas` (templates in
   `references/format.md`).
6. Write files whole (read, edit in memory, write back) rather than appending,
   and keep UTF-8 with `\n` line endings.

## Reporting

When summarising a project, read its `<Project>.md` (description, GitHub repo,
links), its boards (counts per column, overdue and upcoming dates) and the
canvas text cards for the plan. Name tasks by their title without the
`#tags`, `@{dates}` and `^ids`.
