# Shipyard

Project management inside your Obsidian vault. Shipyard is an Obsidian plugin
that builds on what Obsidian already has — notes, canvas, graph, daily notes,
the Kanban file format and the Excalidraw plugin — and adds projects, boards,
a calendar, engineering diagrams and coding agents that work on all of it.

Everything is a plain file. A project is four files to start with:

```
Projects/Weather Station/
  Weather Station.md                 the project note (domain, colour, GitHub repo, links)
  Board.md                           tasks, in the Obsidian Kanban format
  Map.canvas                         the project map, an Obsidian canvas
  Diagrams/Block diagram.excalidraw.md
```

## What Shipyard adds to Obsidian

| Obsidian has | Shipyard adds |
| --- | --- |
| Folders and notes | **Projects**: a note with `shipyard: project` and a folder. A domain pack (software, frontend, backend, electrical, mechanical, embedded, data, general) sets the board columns, note sections, tag icons, diagram icons and agent advice. |
| Canvas | **Maps**: board tasks on a canvas show live chips (column, due date, tags, a tick box). `comm:` cards talk to coding agents in place; `idea:`, `risk:`, `decision:`… cards colour themselves; “Turn into a task” and “Draw as diagram” on any card. |
| Graph | Opened on the project note from the project page. |
| Daily notes | A **calendar** of due tasks around them: drag tasks between days, click a day to open its daily note. |
| Kanban file format | A **board view** for the same files (drag and drop, checklists, notes, GitHub refs). The Kanban plugin keeps working on them too. |
| Excalidraw plugin | **Icon libraries** for electrical (resistors, MOSFETs, op-amps, ICs…), mechanical (gears, bearings, springs…), software, backend and frontend; colours; starter diagrams per domain; agents that draw with bound arrows and labels. |

**Permission levels**: a ```` ```shipyard-permissions ```` block in any note
draws roles that contain each other (viewer inside user inside admin) as
nested rings. Click a ring to see everything that level can do, switch to a
who-can-do-what table, save it as SVG or draw it in Excalidraw. Software,
frontend and backend projects start with one in their project note.

```shipyard-permissions
title: Who can do what
viewer: see projects, see boards
user: create and edit tasks, comment
admin: manage members, delete projects, change billing
```

The **project page** gathers it all in tabs: Overview, Board, Calendar, Map,
Diagrams, Notes, Code (a local folder or the GitHub repository, rendered with
Obsidian's code highlighting) and GitHub (issues, pull requests, commits —
“Add as task” and “Ask agent” on each).

Google Docs, Sheets and Slides can be linked to a project or imported as
Markdown notes.

## Agents (from Agent Canvas)

Shipyard includes everything the Agent Canvas plugin did and uses that
workflow across the plugin:

- **On a map**: write a card starting with `comm:`, connect it to cards or
  notes for context and press ✉ (or Ctrl/Cmd+Enter). The agent answers in the
  card, or in a thread note when you prefer longer replies.
- **Anywhere else**: “Ask agent” on a task, a project, a code file, a GitHub
  issue or any file. The conversation is a note; if the project has a map,
  it appears there next to what it is about.
- **Tools**: a local MCP server (127.0.0.1, token-protected) gives agents
  `project_*`, `board_read`, `task_add`, `task_update`, `tasks_due`,
  `canvas_*`, `permissions_diagram`, `diagram_icons`, `diagram_create`, `diagram_read`,
  `diagram_add`, `note_write`, `decision_record` and `thread_*` tools.
- **Access**: per project or map, choose the code folder, extra folders and
  permission (read only, plan, edit, full).

Claude Code, Codex and Gemini are set up by default; any command-line agent
can be added in settings. “Copy MCP setup command” connects agents you start
yourself in a terminal.

If you used Agent Canvas, Shipyard brings over its settings and conversations
the first time it starts. Turn Agent Canvas off afterwards (both use the same
MCP port).

## Skills for coding agents

`skills/` holds two agent skills in the open Agent Skills format:

- `shipyard` — how to read and change projects, boards, maps and diagrams.
- `permission-levels` — find roles in a codebase, check that they really
  nest, and draw them as rings (SVG, Excalidraw, Obsidian Excalidraw) or a
  table. It ships a dependency-free Node script, so it works without Obsidian.

```
sh skills/install.sh            # Claude Code (~/.claude/skills) and Codex/Gemini CLI (~/.agents/skills)
sh skills/install.sh --gemini   # also ~/.gemini/skills
sh skills/install.sh --project ~/code/my-app   # into one repository instead
sh skills/install.sh --link     # symlink, so git pull keeps them current
```

On Windows, copy each folder in `skills/` into `%USERPROFILE%\.claude\skills`
and `%USERPROFILE%\.agents\skills`.

## Install

Shipyard is desktop only (it runs agents and reads code folders).

1. `npm install && npm run build`
2. Copy `main.js`, `manifest.json` and `styles.css` into
   `<vault>/.obsidian/plugins/shipyard/`.
3. Enable **Shipyard** in Settings → Community plugins. For diagrams, also
   install **Excalidraw**.
4. Run **Shipyard: New project** or click the ship in the ribbon.

## Commands

New project · Open Shipyard · Open project… · Add a task… · Open calendar ·
Open project map · Open project graph · Switch between board and Markdown ·
Insert permission levels · Draw the permission levels in this note as a
diagram · New Excalidraw diagram · Insert icon into diagram · Colour selected diagram
elements · Draw this map as a diagram · Turn the selected map card into a task ·
Ask an agent… · Send message to agent (Ctrl/Cmd+Enter) · Agent access for this
map or project · Apply semantic colours · Insert colour legend · Link or import
a Google Doc · Copy MCP setup command.

## Development

```
npm run dev        # rebuild main.js on change
npm run build      # typecheck and production build
npm test           # vitest: board, task, canvas, diagram, chat and import tests
npm run lint
```

Source layout: `src/model` (file formats and vault index), `src/agent`
(threads, MCP server, canvas badges), `src/excalidraw` (icons, diagram
builder, starters), `src/views` (home, project, board, calendar),
`src/modals`. The `skills/shipyard` folder is an agent skill describing the
file formats.
