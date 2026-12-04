/**
 * A new project is a folder with: the project note, one board, one map
 * (an Obsidian canvas) and, if the Excalidraw plugin is on, a first diagram
 * for its domain. Four files; everything else is added as it is needed.
 */

import { TFile, normalizePath, type App } from 'obsidian'
import { domain } from '../domains'
import { createDiagram } from '../excalidraw/ops'
import { STARTERS } from '../excalidraw/starters'
import { canvasId, serializeCanvas, type CanvasData } from './canvas'
import { newBoard, serializeBoard } from './kanban'
import { normalizeRepo } from './github'
import { iso } from './dates'
import { BLOCK_LANG, EXAMPLE } from '../permissions/levels'

export interface NewProject {
  name: string
  domain: string
  parent: string
  color?: string
  github?: string
  code?: string
  diagram: boolean
}

const clean = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, '').trim()

async function ensureFolder(app: App, folder: string) {
  let cur = ''
  for (const part of normalizePath(folder).split('/').filter(Boolean)) {
    cur = cur ? `${cur}/${part}` : part
    if (!app.vault.getAbstractFileByPath(cur)) await app.vault.createFolder(cur)
  }
}

export async function createProject(
  app: App,
  p: NewProject
): Promise<{ note: TFile; board: TFile; map: TFile; diagram?: TFile }> {
  const name = clean(p.name)
  if (!name) throw new Error('Give the project a name.')
  const folder = normalizePath(p.parent ? `${p.parent}/${name}` : name)
  if (app.vault.getAbstractFileByPath(`${folder}/${name}.md`))
    throw new Error(`There is already a project called “${name}” in ${p.parent || 'the vault'}.`)
  await ensureFolder(app, folder)
  const d = domain(p.domain)
  const repo = normalizeRepo(p.github)
  const fm = [
    '---',
    'shipyard: project',
    `domain: ${d.id}`,
    `color: "${p.color || d.color}"`,
    `icon: ${d.icon}`,
    ...(repo ? [`github: ${repo}`] : []),
    ...(p.code ? [`code: ${JSON.stringify(p.code)}`] : []),
    'links: []',
    `created: ${iso(new Date())}`,
    '---'
  ].join('\n')
  const body = [
    `# ${name}`,
    '',
    ...d.sections.flatMap((s) =>
      s === 'Roles and permissions'
        ? [`## ${s}`, '', '```' + BLOCK_LANG, EXAMPLE, '```', '']
        : [`## ${s}`, '', '']
    )
  ].join('\n')
  const note = await app.vault.create(`${folder}/${name}.md`, `${fm}\n${body}`)

  const b = newBoard(d.lanes)
  b.lanes[0].cards.push({
    checked: false,
    text: 'Write the goal and requirements in the project note #docs',
    body: []
  })
  const board = await app.vault.create(`${folder}/Board.md`, serializeBoard(b))

  let diagram: TFile | undefined
  if (p.diagram) {
    const s = STARTERS[d.id] ?? STARTERS.general
    diagram = (await createDiagram(app, `${folder}/Diagrams`, s.title, s.nodes, s.edges, s.layout))
      .file
  }

  const ids = { note: canvasId(), board: canvasId(), help: canvasId(), diagram: canvasId() }
  const data: CanvasData = {
    nodes: [
      {
        id: ids.note,
        type: 'file',
        file: note.path,
        x: 0,
        y: 0,
        width: 440,
        height: 400,
        color: p.color || d.color
      },
      { id: ids.board, type: 'file', file: board.path, x: 520, y: 0, width: 760, height: 400 },
      {
        id: ids.help,
        type: 'text',
        text: '**Start here**\n- Drag tasks from the board onto this map.\n- Write a card starting with `comm:` and connect it to anything to ask an agent.\n- Start cards with `idea:`, `risk:`, `decision:` or `question:` to colour them.',
        x: 0,
        y: 460,
        width: 440,
        height: 200
      },
      ...(diagram
        ? [
            {
              id: ids.diagram,
              type: 'file' as const,
              file: diagram.path,
              x: 520,
              y: 460,
              width: 760,
              height: 420
            }
          ]
        : [])
    ],
    edges: [
      {
        id: canvasId(),
        fromNode: ids.note,
        fromSide: 'right',
        toNode: ids.board,
        toSide: 'left',
        label: 'plan'
      },
      ...(diagram
        ? [
            {
              id: canvasId(),
              fromNode: ids.note,
              fromSide: 'bottom' as const,
              toNode: ids.diagram,
              toSide: 'left' as const,
              label: 'diagram'
            }
          ]
        : [])
    ]
  }
  const map = await app.vault.create(`${folder}/Map.canvas`, serializeCanvas(data))
  return { note, board, map, diagram }
}
