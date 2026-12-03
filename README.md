# Shipyard

Shipyard is a diagram-first project manager that lives inside an Obsidian vault. Every project is a folder of plain files: a note that describes it, a Kanban board and a canvas map. Open the same folder in Obsidian, VS Code or any editor and everything is still there and readable.

- **Map first.** Each project opens on its canvas: tasks, notes, GitHub issues, Google Docs and sticky cards on an infinite board, connected with arrows and grouped into areas. Tick a task on the map and the board updates.
- **Board, calendar, graph.** The same tasks show as Kanban columns and on a month or week calendar, where dragging a task to a day sets its date. The graph shows how notes link across the vault.
- **Notes and code.** Markdown notes with `[[wiki links]]`, backlinks and properties. Read a project's code from a folder on your computer or straight from GitHub, with syntax highlighting.
- **GitHub and Google Docs.** Connect a repository to see issues, pull requests, commits and files, and turn an issue into a task with one click. Mention `#12` or `owner/repo#12` in a task to link it. Google Docs, Sheets and Slides open in the app and can be imported as Markdown notes.
- **Few files.** A project with 50 tasks is about four files.

## What a vault looks like

```text
My vault/
  Website relaunch/
    Website relaunch.md    the project: description, colour, GitHub repo, links
    Board.md               every column and task (Obsidian Kanban format)
    Map.canvas             the diagram (Obsidian Canvas / JSON Canvas format)
    Page templates.md      only for tasks whose notes outgrew the card
  Notes/
    Weekly review.md
  .shipyard/               only created when sync is turned on
```

A **project** is any folder holding a note with the folder's name and `shipyard: project` in its front matter:

```markdown
---
shipyard: project
color: '5'
github: acme/website
code: /home/me/src/website
links:
  - title: Brand guidelines
    url: https://docs.google.com/document/d/…/edit
---

Rebuild the marketing site on the new design system.
```

A **board** is a Markdown file in the [Obsidian Kanban](https://github.com/mgmeyers/obsidian-kanban) plugin's format. Columns are headings and cards are checklist items. Subtasks and short notes are indented under their card:

```markdown
---

kanban-plugin: board

---

## In progress

- [ ] Homepage design review #design @{2026-12-05} ^design1
	- [x] Hero options
	- [ ] Footer
- [ ] Build page templates @{2026-12-09} [[Page templates]]

## Done

**Complete**
- [x] Kick-off with marketing
```

- Due dates are written `@{YYYY-MM-DD}` (`📅 YYYY-MM-DD` and `due:: YYYY-MM-DD` are read too), times `@@{HH:mm}`, tags `#tag`.
- When a card's notes grow past a few lines, Shipyard moves them into a note next to the board and links it from the card (`[[Page templates]]`). Everything else stays in the one board file.
- A `^block-id` is added to a card only when it is placed on a canvas, so the canvas can point to it.
- Checklist lines with a date in any note (`- [ ] Call the bank 📅 2026-12-05`) show on the calendar.

A **map** is a `.canvas` file in the open [JSON Canvas](https://jsoncanvas.org) format, so it opens in Obsidian Canvas. Tasks on a map are file nodes pointing at their card (`Board.md#^design1`).

Lines Shipyard doesn't understand are kept as they are. Settings per device (theme, GitHub token, sync details) are stored in the app's config folder, not in the vault.

## Using it

| | |
|---|---|
| Search files, tasks and commands | `Ctrl K` |
| Open a file | `Ctrl P` |
| New note | `Ctrl N` |
| Switch a note between writing and reading | `Ctrl E` |
| Back / forward | `Alt ←` / `Alt →`, or the mouse side buttons |
| Close tab | `Ctrl W` |
| Canvas: new card | double-click empty space |
| Canvas: connect | drag from the dot on a card's edge; drop on empty space to make a connected card |
| Canvas: pan / zoom | drag empty space or scroll / `Ctrl` + scroll |
| Canvas: select several | `Shift`-drag, or `Shift`-click |
| Canvas: undo, redo, duplicate | `Ctrl Z`, `Ctrl Shift Z`, `Ctrl D` |

The default look is **Pebbles**, taken from the [Pebbles](https://github.com/Jishnu-Prasad888/Pebbles) Obsidian theme: forest green with frosted-glass panes. Pick a picture from your vault to show behind the glass in **Settings › Look**, or switch to Harbor light/dark, Blueprint, Riso or Dusk.

Drag a file from the sidebar or a card from a board onto a canvas to place it there. Paste a link onto a canvas to add it as a link card.

## Sync and sharing

The vault is just files, so git, Obsidian Sync or Syncthing work. Shipyard also has three built-in options (**Settings**):

- **Shipyard server**: the Go server in [`server/`](server/) keeps a change feed per vault in PostgreSQL, with Redis (optional) caching each vault's latest change. Set `DATABASE_URL`, `SHIPYARD_TOKEN` and optionally `REDIS_ADDR`, then enter its address and token in Settings.
- **Firebase**: enter a Firebase web app's config. Files are stored in Firestore under `shipyard_vaults/<vault id>/files`; files over 700 KB are skipped. Lock the collection down with security rules before using it for real data.
- **Share on your network**: lets Shipyard on another computer open this vault by IP address (`Settings › Share on your network`, or `shipyard-serve <folder> --token …` on a headless machine). It uses plain HTTP with a token; use it on trusted networks or over a VPN.

Server and Firebase sync work file by file. Devices with the same **vault ID** (shown in Settings) sync together: on a second device, open an empty folder and paste the first device's ID. When the same file changed on two devices, the local copy stays and the other version is saved beside it as `Name (conflict 2026-12-03 1712).md`, so nothing is lost. Deleted files go to the vault's `.trash` folder.

Folders from Shipyard 1.x (one file per record under `projects/`, `tasks/`, `columns/`…) are not read by this version.

## Development

Requirements: Node.js 20+, a stable Rust toolchain and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. Go 1.22+ for the sync server.

```bash
npm install
npm run dev              # the desktop app
npm run dev:renderer     # the interface alone in a browser, with an example vault in memory
```

Checks:

```bash
npm run typecheck
npm test
npm run lint
npm run test:rust
(cd server && go test ./...)
npm run build            # desktop app for this platform
npm run build:serve      # the headless share server: src-tauri/target/release/shipyard-serve
```

Layout:

```text
src/app/
  lib/          vault format: front matter, Kanban boards, canvas, links, tasks, index
  sync/         file sync engine with Firebase and server transports
  store/        vault and interface state
  views/        canvas, board, calendar, graph, notes, code, GitHub, settings
  components/   shell, sidebar, palette, editor, dialogs
  bridge/       calls into the desktop app (and an in-memory vault for the browser)
src-tauri/      desktop app (Tauri 2): vault access, file watching, LAN sharing
src-tauri/core/ vault storage and the share protocol, also used by shipyard-serve
server/         Go sync server
skills/         a skill that lets AI agents read and edit Shipyard vaults
```
