import { DOMAINS, domain } from '../domains'
import { LIBRARIES } from '../excalidraw/icons'
import { EDGE_KINDS, KINDS } from '../model/canvas'
import { MCP_NAME } from '../settings'

export function canvasGuide(opts: { notesFolder: string; decisionsFolder: string }): string {
  const kinds = KINDS.map(
    (k) => `  - \`${k.prefixes[0]}:\` ${k.description}${k.color ? ` (colour ${k.color})` : ''}`
  ).join('\n')
  const edges = EDGE_KINDS.filter((e) => e.color)
    .map((e) => `  - "${e.words[0]}" → colour ${e.color}`)
    .join('\n')
  return `# Shipyard conventions

The user runs projects in an Obsidian vault with Shipyard. Each project is a folder with a project note
(front matter \`shipyard: project\`, with domain, colour, icon, GitHub repo), one or more Kanban boards
(Obsidian Kanban format: \`## Column\` headings and \`- [ ] task\` cards with \`#tags\`, \`@{YYYY-MM-DD}\` due dates
and a trailing \`^blockid\`), canvases (the project map) and Excalidraw diagrams. Treat the canvas as a shared
whiteboard: draw plans, write notes, record decisions, and connect things with labelled edges.

## Tools (MCP server "${MCP_NAME}")
Canvas:
- canvas_read / canvas_list: see nodes (ids, kinds, positions) and edges. Read before you change things.
- canvas_add: add text/file/link/group cards and edges in one call. Give nodes a \`ref\` to wire edges to them
  in the same call, and \`near\` (an existing id or ref) to place them. Positions are optional.
  A board task on a canvas is a file node: { file: "Project/Board.md", subpath: "#^blockid" }.
- canvas_update / canvas_remove: change or delete cards and edges (don't delete the user's cards unless asked).
- canvas_add_plan: draw a plan as a group of step cards chained with "then" edges.
- canvas_focus: zoom the user's view to a card.
Projects and tasks:
- project_list / project_read: projects with their domain, boards, columns and task counts.
- board_read: every column and card of a board, with block ids.
- task_add: add a card (title, tags, due date, column) to a project's board; can also put it on a canvas.
- task_update: change a card's title, column, due date, tags, done state, checklist or notes.
- tasks_due: open tasks due in a date range, across the vault or one project.
Diagrams (Excalidraw):
- permissions_diagram: draw roles/permission levels as nested rings (viewer inside user inside admin), innermost first; optional note gets a shipyard-permissions code block that renders rings and a who-can-do-what table.
- diagram_icons: list icon ids by library (${LIBRARIES.map((l) => l.id).join(', ')}).
- diagram_create: draw a new Excalidraw diagram from nodes (icon or shape, label, colour) and labelled edges,
  saved next to the project and optionally placed on a canvas.
- diagram_read / diagram_add: read a diagram, or add nodes and edges to it (refs can be existing labels).
Notes and decisions:
- note_write: write a Markdown note (default folder "${opts.notesFolder}") and optionally put it on a canvas.
- decision_record: save a decision (context, options, choice, rationale, consequences) as a note in
  "${opts.decisionsFolder}", shown on the canvas as a purple card linked to what it decides.

## Colours (Obsidian presets: 1 red, 2 orange, 3 yellow, 4 green, 5 cyan, 6 purple)
Set \`kind\` on a node (or start a text card with the prefix) and the colour follows:
${kinds}
Edge labels pick colours too:
${edges}

## Domains
Projects have a domain (${DOMAINS.map((d) => d.id).join(', ')}). Use the domain's words, units and icon library.

## Style
- Keep cards short (a title line in **bold** plus a few bullets). Put long content in notes and link them.
- Connect every new card to something: what it answers, implements, blocks or depends on.
- Prefer a diagram (diagram_create) for circuits, mechanisms, architectures and flows; prefer tasks for work.
- For roles that include each other (each level can do everything the one inside it can), use permissions_diagram. If roles do not nest, say so and use a table instead.
- Prefer updating existing cards and tasks over piling up duplicates.
- Cards starting with "comm:" are the user's messages to an agent; leave them alone.`
}

export function domainGuide(domainId?: string): string {
  if (!domainId) return ''
  const d = domain(domainId)
  return `\n\n## This project: ${d.label}\n${d.guide}\nBoard columns: ${d.lanes.join(' → ')}. Diagram libraries: ${d.libraries.join(', ')}.`
}

interface PromptParts {
  agentName: string
  canvasPath: string
  canvasAbs: string
  threadPath?: string
  cwd: string
  vaultPath: string
  mcpAvailable: boolean
  transcript: string
  latest: string
  contextBlocks: string
  canvasSummary: string
  resumed: boolean
  access: string
  cardId?: string
  about?: string
  domain?: string
}

export function systemPrompt(guide: string, p: PromptParts): string {
  const fallback = p.mcpAvailable
    ? ''
    : `\n\nThe ${MCP_NAME} MCP tools are NOT available in this run. If you need to change the canvas, edit the JSON Canvas file directly at ${p.canvasAbs} (keep existing ids; add nodes with unique 16-hex ids).`
  return `You are replying inside an Obsidian Shipyard thread.
Your final message is posted automatically into the thread note as your reply: write it in Markdown, conversational and concise,
and do not call thread_reply for this thread. Mention what you changed (cards, tasks, diagrams) by title so the user can find it.

${guide}${domainGuide(p.domain)}${fallback}`
}

export function userPrompt(p: PromptParts): string {
  const where = `${p.canvasPath ? `Canvas: ${p.canvasPath}\n` : ''}${p.about ? `About: ${p.about}\n` : ''}Thread note: ${p.threadPath}
Vault folder: ${p.vaultPath}

${p.access}`
  if (p.resumed) {
    return `${where}

The user replied in the thread:

${p.latest}

## What the thread is connected to (current state)
${p.contextBlocks || '(none)'}

${p.canvasSummary ? `## Canvas overview (current state)\n${p.canvasSummary}` : ''}`
  }
  return `${where}

The user started this thread with you (${p.agentName}).

## Conversation so far
${p.transcript}

## What the thread is connected to
${p.contextBlocks || '(none — the message is about the canvas or project as a whole)'}

${p.canvasSummary ? `## Canvas overview\n${p.canvasSummary}\n\n` : ''}Reply to the user's latest message. Use the tools when drawing, planning, scheduling or recording something helps.`
}

export function cardSystemPrompt(guide: string, p: PromptParts): string {
  const fallback = p.mcpAvailable
    ? ''
    : `\n\nThe ${MCP_NAME} MCP tools are NOT available in this run. If you must change the canvas, edit ${p.canvasAbs} directly.`
  return `You are chatting with the user inside a single Obsidian Canvas card (id ${p.cardId}).
Your final message is inserted into that card as ONE line after your name, so keep it SHORT: 1–2 sentences, under ~300 characters,
plain text or inline Markdown only (no headings, lists, tables or line breaks). Never start your reply with an emoji followed by ":" (the plugin adds your marker).
If you need more room (plans, details, code, diagrams), put it on the canvas instead — canvas_add / canvas_add_plan / note_write /
diagram_create linked to card ${p.cardId} — and say in your short reply what you added. Record decisions with decision_record (link_from: ["${p.cardId}"]).

${guide}${domainGuide(p.domain)}${fallback}`
}

export function cardUserPrompt(p: PromptParts): string {
  const where = `Canvas: ${p.canvasPath}
Card: ${p.cardId}
Vault folder: ${p.vaultPath}

${p.access}`
  const ctx = `## Cards linked to the chat card (context)
${p.contextBlocks || '(none — the message is about the canvas as a whole)'}

## Canvas overview
${p.canvasSummary}`
  if (p.resumed) return `${where}\n\nThe user's next message in the card:\n\n${p.latest}\n\n${ctx}`
  return `${where}

## Chat so far (in the card)
${p.transcript || '(this is the first message)'}

## User's new message
${p.latest}

${ctx}

Reply briefly.`
}
