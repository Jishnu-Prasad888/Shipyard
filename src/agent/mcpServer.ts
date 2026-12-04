/**
 * A small MCP server (streamable HTTP, JSON responses) on 127.0.0.1 so coding
 * agents can read and change canvases, boards, tasks, notes and Excalidraw
 * diagrams in the vault. Every request needs the bearer token from settings.
 */

import { randomUUID } from 'crypto'
import * as http from 'http'
import { TFile, normalizePath, type App } from 'obsidian'
import type ShipyardPlugin from '../main'
import { domain } from '../domains'
import { ICONS, LIBRARIES, searchIcons, type LibraryId } from '../excalidraw/icons'
import {
  describeDrawing,
  parseDrawing,
  type Edge as DEdge,
  type Node as DNode
} from '../excalidraw/diagram'
import { addToDiagram, createDiagram, drawingElements } from '../excalidraw/ops'
import {
  addItems,
  addEdge,
  addPlan,
  getNode,
  kindDef,
  removeItems,
  slugify,
  summarize,
  type NodeSpec
} from '../model/canvas'
import { iso, todayIso } from '../model/dates'
import { serializeCard, updateCard, type Board } from '../model/kanban'
import type { Project } from '../model/projects'
import { buildBody, bodyNotes, parseTask, setDue, setTags, setTitle, subtasks } from '../model/task'
import { addTask, editBoard, findCard, moveTask, projectBoard } from '../model/taskOps'
import { MCP_NAME } from '../settings'
import {
  BLOCK_LANG,
  checkSpec,
  permissionsTable,
  serializePermissions,
  type PermissionSpec
} from '../permissions/levels'
import { ringsDrawing } from '../permissions/excalidraw'
import { focusNode, mutateCanvas, readCanvas } from './liveCanvas'
import { canvasGuide, domainGuide } from './prompt'
import { stamp } from './threadFormat'

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']

type Args = Record<string, any>
interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  handler: (a: Args) => Promise<string>
}

const nodeSchema = {
  type: 'object',
  properties: {
    ref: {
      type: 'string',
      description: 'Temporary handle to reference this node in edges/near within the same call'
    },
    type: {
      type: 'string',
      enum: ['text', 'file', 'link', 'group'],
      description: 'Defaults to text (or file/link if file/url given)'
    },
    text: { type: 'string', description: 'Markdown for text cards. Start with a bold title line.' },
    file: {
      type: 'string',
      description: 'Vault-relative path for file cards (notes, boards, diagrams, images…)'
    },
    subpath: {
      type: 'string',
      description: 'For file cards: "#^blockid" to show one board task, or "#Heading"'
    },
    url: { type: 'string' },
    label: { type: 'string', description: 'Group label' },
    kind: {
      type: 'string',
      enum: [
        'plan',
        'todo',
        'doing',
        'done',
        'decision',
        'question',
        'idea',
        'risk',
        'spec',
        'test',
        'component',
        'note'
      ],
      description: 'Semantic kind; sets colour and prefix'
    },
    color: {
      type: 'string',
      description:
        '"1"-"6" (red, orange, yellow, green, cyan, purple) or #hex; overrides kind colour'
    },
    near: { type: 'string', description: 'Existing node id or ref to place this next to' },
    side: { type: 'string', enum: ['right', 'left', 'below', 'above'] },
    x: { type: 'number' },
    y: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' }
  }
}

const edgeSchema = {
  type: 'object',
  properties: {
    from: { type: 'string', description: 'Node id or ref' },
    to: { type: 'string', description: 'Node id or ref' },
    label: {
      type: 'string',
      description: 'e.g. then, depends on, blocks, implements, decided, powers, calls, contains'
    },
    color: { type: 'string' }
  },
  required: ['from', 'to']
}

const diagramNodeSchema = {
  type: 'object',
  properties: {
    ref: { type: 'string', description: 'Handle for edges in the same call' },
    label: { type: 'string' },
    icon: {
      type: 'string',
      description: 'Icon id from diagram_icons (e.g. resistor, database, gear, browser)'
    },
    shape: {
      type: 'string',
      enum: ['rectangle', 'rounded', 'ellipse', 'diamond'],
      description: 'Used when there is no icon'
    },
    color: {
      type: 'string',
      description: 'red, orange, yellow, green, cyan, blue, purple, gray, black, "1"-"6" or #hex'
    },
    filled: { type: 'boolean' },
    group: {
      type: 'string',
      description: 'Put the node in a labelled frame with others of the same group'
    },
    x: { type: 'number' },
    y: { type: 'number' },
    width: { type: 'number' },
    height: { type: 'number' }
  }
}

const diagramEdgeSchema = {
  type: 'object',
  properties: {
    from: { type: 'string', description: 'ref, element id or the label of an existing shape' },
    to: { type: 'string' },
    label: { type: 'string' },
    color: { type: 'string' },
    dashed: { type: 'boolean' },
    heads: { type: 'string', enum: ['arrow', 'none', 'both'] }
  },
  required: ['from', 'to']
}

export class McpServer {
  server: http.Server | null = null
  running = false
  tools: Tool[]

  constructor(private plugin: ShipyardPlugin) {
    this.tools = this.defineTools()
  }

  get app(): App {
    return this.plugin.app
  }

  async start() {
    await this.stop()
    const { mcpPort } = this.plugin.settings
    const server = http.createServer((req, res) => {
      this.handle(req, res).catch((e) => {
        console.error('[shipyard] mcp', e)
        if (!res.headersSent) res.writeHead(500)
        res.end()
      })
    })
    this.server = server
    await new Promise<void>((resolve) => {
      server.once('error', (e) => {
        console.error('[shipyard] MCP server failed to start', e)
        this.running = false
        resolve()
      })
      server.listen(mcpPort, '127.0.0.1', () => {
        this.running = true
        resolve()
      })
    })
  }

  async stop() {
    this.running = false
    if (!this.server) return
    const s = this.server
    this.server = null
    await new Promise<void>((r) => s.close(() => r()))
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const origin = req.headers.origin
    if (origin && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin))
      return void res.writeHead(403).end()
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (url.pathname !== '/mcp')
      return void res
        .writeHead(404, { 'content-type': 'text/plain' })
        .end('Shipyard MCP: POST /mcp')
    const token =
      (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token')
    if (token !== this.plugin.settings.mcpToken)
      return void res
        .writeHead(401, { 'content-type': 'application/json' })
        .end(JSON.stringify({ error: 'unauthorized' }))
    if (req.method === 'DELETE') return void res.writeHead(200).end()
    if (req.method !== 'POST') return void res.writeHead(405, { allow: 'POST' }).end()
    const body = await new Promise<string>((resolve, reject) => {
      let b = ''
      req.on('data', (c) => {
        b += c
        if (b.length > 5e6) req.destroy()
      })
      req.on('end', () => resolve(b))
      req.on('error', reject)
    })
    let msg: any
    try {
      msg = JSON.parse(body)
    } catch {
      return void res.writeHead(400, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: 'Parse error' }
        })
      )
    }
    const batch: any[] = Array.isArray(msg) ? msg : [msg]
    const responses = (await Promise.all(batch.map((m) => this.rpc(m)))).filter((r) => r !== null)
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (batch.some((m) => m?.method === 'initialize')) headers['mcp-session-id'] = randomUUID()
    if (!responses.length) return void res.writeHead(202, headers).end()
    res.writeHead(200, headers).end(JSON.stringify(Array.isArray(msg) ? responses : responses[0]))
  }

  async rpc(m: any): Promise<any> {
    if (!m || typeof m !== 'object')
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }
    const isNotification = m.id === undefined || m.id === null
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: m.id, result })
    const fail = (code: number, message: string) => ({
      jsonrpc: '2.0',
      id: m.id,
      error: { code, message }
    })
    switch (m.method) {
      case 'initialize': {
        const v = m.params?.protocolVersion
        return ok({
          protocolVersion: PROTOCOL_VERSIONS.includes(v) ? v : PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: MCP_NAME, version: this.plugin.manifest.version },
          instructions:
            "Tools for the user's Obsidian projects: canvases, Kanban boards and tasks, notes, decisions and Excalidraw diagrams. Call canvas_guide first for conventions."
        })
      }
      case 'ping':
        return ok({})
      case 'tools/list':
        return ok({
          tools: this.tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema
          }))
        })
      case 'tools/call': {
        const tool = this.tools.find((t) => t.name === m.params?.name)
        if (!tool) return fail(-32602, `Unknown tool ${m.params?.name}`)
        try {
          const text = await tool.handler(m.params?.arguments ?? {})
          return ok({ content: [{ type: 'text', text }] })
        } catch (e) {
          return ok({
            content: [{ type: 'text', text: `Error: ${(e as Error).message}` }],
            isError: true
          })
        }
      }
      default:
        if (isNotification) return null
        return fail(-32601, `Method not found: ${m.method}`)
    }
  }

  // ── helpers ──

  toVaultPath(p: unknown): string {
    let s = String(p ?? '').trim()
    const base = this.plugin.threads.vaultPath()
    if (base && s.startsWith(base)) s = s.slice(base.length)
    return normalizePath(s.replace(/^\/+/, ''))
  }

  canvasFile(p: unknown): TFile {
    let path = this.toVaultPath(p)
    if (!path.endsWith('.canvas')) path += '.canvas'
    const f = this.app.vault.getAbstractFileByPath(path)
    if (!(f instanceof TFile))
      throw new Error(`Canvas not found: ${path}. Use canvas_list to see canvases.`)
    return f
  }

  mdFile(p: unknown): TFile {
    const path = this.toVaultPath(p)
    const f =
      this.app.vault.getAbstractFileByPath(path) ??
      this.app.vault.getAbstractFileByPath(path + '.md')
    if (!(f instanceof TFile)) throw new Error(`Note not found: ${path}`)
    return f
  }

  diagramFile(p: unknown): TFile {
    let path = this.toVaultPath(p)
    if (!/\.excalidraw(\.md)?$/.test(path)) path += '.excalidraw.md'
    const f = this.app.vault.getAbstractFileByPath(path)
    if (!(f instanceof TFile)) throw new Error(`Diagram not found: ${path}`)
    return f
  }

  /** A project by name, project-note path or any path inside it. */
  project(p: unknown): Project {
    const want = String(p ?? '').trim()
    const all = this.plugin.index.projects()
    const path = this.toVaultPath(want)
    const hit =
      all.find((x) => x.name.toLowerCase() === want.toLowerCase()) ??
      all.find((x) => x.path === path || x.path === path + '.md') ??
      this.plugin.index.projectOf(path)
    if (!hit)
      throw new Error(
        `Project not found: ${want}. Projects: ${all.map((x) => x.name).join(', ') || '(none)'}`
      )
    return hit
  }

  async boardFile(a: Args): Promise<TFile> {
    if (a.board) return this.mdFile(a.board)
    const project = this.project(a.project)
    return projectBoard(this.app, project, this.plugin.index.boards(project))
  }

  async writeNote(path: string, content: string, mode: string): Promise<TFile> {
    let p = this.toVaultPath(path)
    if (!/\.\w+$/.test(p)) p += '.md'
    const folder = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''
    const existing = this.app.vault.getAbstractFileByPath(p)
    if (existing instanceof TFile) {
      if (mode === 'create') throw new Error(`${p} already exists (use mode overwrite or append)`)
      if (mode === 'append')
        await this.app.vault.process(existing, (s) => s.replace(/\s*$/, '\n\n') + content + '\n')
      else await this.app.vault.modify(existing, content)
      return existing
    }
    if (folder) await this.plugin.threads.ensureFolder(folder)
    return this.app.vault.create(p, content)
  }

  async placeFile(
    canvas: string,
    file: TFile,
    opts: {
      kind?: string
      near?: string
      linkFrom?: string[]
      edgeLabel?: string
      subpath?: string
    } = {}
  ) {
    const cf = this.canvasFile(canvas)
    return mutateCanvas(this.app, cf, (d) => {
      const existing = d.nodes.find(
        (n) =>
          n.type === 'file' && n.file === file.path && (n.subpath ?? '') === (opts.subpath ?? '')
      )
      if (existing) return `${existing.id} (already on canvas)`
      const anchor = opts.near ?? opts.linkFrom?.[0]
      const spec: NodeSpec = {
        ref: 'n',
        type: 'file',
        file: file.path,
        subpath: opts.subpath,
        kind: opts.kind,
        color: kindDef(opts.kind)?.color || undefined,
        near: anchor && getNode(d, anchor) ? anchor : undefined
      }
      const r = addItems(d, [spec])
      const id = r.ids.n
      for (const f of opts.linkFrom ?? []) addEdge(d, { from: f, to: id, label: opts.edgeLabel })
      return id
    }) as Promise<string>
  }

  boardText(file: TFile, board: Board): string {
    const out = [`# ${file.path}`]
    board.lanes.forEach((lane, li) => {
      out.push(
        `\n## [${li}] ${lane.title}${lane.complete ? ' (complete)' : ''} — ${lane.cards.length} cards`
      )
      for (const c of lane.cards) {
        out.push(serializeCard(c))
      }
    })
    return out.join('\n')
  }

  // ── tools ──

  private defineTools(): Tool[] {
    const s = () => this.plugin.settings
    const idx = () => this.plugin.index
    return [
      {
        name: 'canvas_guide',
        description:
          'Conventions for working in Shipyard: projects, boards, colours, kinds, edge labels, diagrams. Read once before changing things.',
        inputSchema: {
          type: 'object',
          properties: {
            project: { type: 'string', description: 'Optional project, for its domain advice' }
          }
        },
        handler: async (a) => {
          let extra = ''
          if (a.project) extra = domainGuide(this.project(a.project).domain)
          return canvasGuide(s()) + extra
        }
      },
      {
        name: 'canvas_list',
        description:
          'List .canvas files in the vault (most recently modified first), with open ones marked.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => {
          const open = new Set(
            this.app.workspace.getLeavesOfType('canvas').map((l) => (l.view as any)?.file?.path)
          )
          const files = this.app.vault
            .getFiles()
            .filter((f) => f.extension === 'canvas')
            .sort((a, b) => b.stat.mtime - a.stat.mtime)
          return (
            files.map((f) => `${f.path}${open.has(f.path) ? '  (open)' : ''}`).join('\n') ||
            '(no canvases)'
          )
        }
      },
      {
        name: 'canvas_read',
        description:
          'Read a canvas: every node (id, type, kind, colour, position, text) and edge. Use ids from here for updates and edges.',
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string', description: 'Vault-relative .canvas path' },
            full_text: {
              type: 'boolean',
              description: 'Include full card text instead of one-line previews'
            }
          },
          required: ['canvas']
        },
        handler: async (a) =>
          summarize(await readCanvas(this.app, this.canvasFile(a.canvas)), a.full_text ? 1e5 : 160)
      },
      {
        name: 'canvas_add',
        description:
          'Add cards (text, file, link, group) and edges to a canvas in one call. Positions are optional: use `near` to place cards next to an existing node. Returns the new ids (ref → id).',
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string' },
            nodes: { type: 'array', items: nodeSchema },
            edges: { type: 'array', items: edgeSchema }
          },
          required: ['canvas']
        },
        handler: async (a) => {
          const r = (await mutateCanvas(this.app, this.canvasFile(a.canvas), (d) =>
            addItems(d, a.nodes ?? [], a.edges ?? [])
          )) as ReturnType<typeof addItems>
          return JSON.stringify({
            nodes: r.created.map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y })),
            refs: r.ids,
            edges: r.edgeIds
          })
        }
      },
      {
        name: 'canvas_update',
        description:
          'Update a node (text, kind, colour, position, size, label, file) or an edge (label, colour) by id.',
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string' },
            id: { type: 'string' },
            text: { type: 'string' },
            kind: { type: 'string' },
            color: { type: 'string', description: '"" clears the colour' },
            label: { type: 'string' },
            file: { type: 'string' },
            x: { type: 'number' },
            y: { type: 'number' },
            width: { type: 'number' },
            height: { type: 'number' }
          },
          required: ['canvas', 'id']
        },
        handler: async (a) =>
          (await mutateCanvas(this.app, this.canvasFile(a.canvas), (d) => {
            const n = getNode(d, a.id) as any
            if (n) {
              if (a.text !== undefined) n.text = a.text
              if (a.kind) {
                const kd = kindDef(a.kind)
                if (kd && n.type === 'text')
                  n.text = `${kd.kind}: ${(n.text ?? '').replace(/^\s*[a-z]+\s*:\s*/i, '')}`
                if (kd && a.color === undefined) {
                  if (kd.color) n.color = kd.color
                  else delete n.color
                }
              }
              for (const k of ['x', 'y', 'width', 'height', 'label', 'file'])
                if (a[k] !== undefined) n[k] = a[k]
              if (a.color !== undefined) {
                if (a.color) n.color = a.color
                else delete n.color
              }
              return `updated node ${n.id}`
            }
            const e = d.edges.find((x) => x.id === a.id)
            if (!e) throw new Error(`No node or edge with id ${a.id}`)
            if (a.label !== undefined) e.label = a.label
            if (a.color !== undefined) {
              if (a.color) e.color = a.color
              else delete e.color
            }
            return `updated edge ${e.id}`
          })) as string
      },
      {
        name: 'canvas_remove',
        description:
          "Remove nodes and/or edges by id (edges attached to removed nodes go too). Don't remove the user's cards unless asked.",
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string' },
            ids: { type: 'array', items: { type: 'string' } }
          },
          required: ['canvas', 'ids']
        },
        handler: async (a) =>
          `removed ${await mutateCanvas(this.app, this.canvasFile(a.canvas), (d) => removeItems(d, a.ids ?? []))} items`
      },
      {
        name: 'canvas_add_plan',
        description:
          "Draw a plan: a cyan group with one card per step, chained by 'then' edges. Step status todo/doing/done sets colour.",
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string' },
            title: { type: 'string' },
            steps: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  text: { type: 'string' },
                  detail: { type: 'string' },
                  status: { type: 'string', enum: ['todo', 'doing', 'done'] }
                },
                required: ['text']
              }
            },
            direction: { type: 'string', enum: ['down', 'right'] },
            near: { type: 'string', description: 'Node id to place the plan next to' },
            link_from: {
              type: 'array',
              items: { type: 'string' },
              description: "Node ids to connect to the plan with a 'plan' edge"
            }
          },
          required: ['canvas', 'title', 'steps']
        },
        handler: async (a) =>
          JSON.stringify(
            await mutateCanvas(this.app, this.canvasFile(a.canvas), (d) =>
              addPlan(d, a.title, a.steps, {
                near: a.near,
                direction: a.direction,
                linkFrom: a.link_from
              })
            )
          )
      },
      {
        name: 'canvas_focus',
        description:
          'Open the canvas in Obsidian and zoom to a node, to point the user at something.',
        inputSchema: {
          type: 'object',
          properties: { canvas: { type: 'string' }, id: { type: 'string' } },
          required: ['canvas', 'id']
        },
        handler: async (a) =>
          (await focusNode(this.app, this.canvasFile(a.canvas), a.id))
            ? 'focused'
            : 'node not found in view'
      },
      {
        name: 'note_write',
        description: `Create, overwrite or append to a Markdown note in the vault (relative paths without a folder go to "${s().notesFolder}"). Optionally put it on a canvas as a card linked from other cards.`,
        inputSchema: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
            mode: {
              type: 'string',
              enum: ['create', 'overwrite', 'append'],
              description: 'Default create'
            },
            canvas: { type: 'string', description: 'Canvas to add the note card to' },
            kind: { type: 'string' },
            near: { type: 'string' },
            link_from: { type: 'array', items: { type: 'string' } },
            edge_label: { type: 'string' }
          },
          required: ['path', 'content']
        },
        handler: async (a) => {
          const p = String(a.path).includes('/') ? a.path : `${s().notesFolder}/${a.path}`
          const f = await this.writeNote(p, a.content, a.mode ?? 'create')
          let out = `wrote ${f.path}`
          if (a.canvas)
            out += `; card ${await this.placeFile(a.canvas, f, { kind: a.kind, near: a.near, linkFrom: a.link_from, edgeLabel: a.edge_label ?? 'details' })}`
          return out
        }
      },
      {
        name: 'decision_record',
        description:
          'Record a decision and how it was reached (context, options considered, decision, rationale, consequences) as a note, shown on the canvas as a purple decision card linked to related cards. Goes in the project folder when a project is given.',
        inputSchema: {
          type: 'object',
          properties: {
            canvas: { type: 'string' },
            project: { type: 'string' },
            title: { type: 'string' },
            context: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  pros: { type: 'string' },
                  cons: { type: 'string' }
                },
                required: ['name']
              }
            },
            decision: { type: 'string' },
            rationale: { type: 'string' },
            consequences: { type: 'string' },
            link_from: {
              type: 'array',
              items: { type: 'string' },
              description: 'Node ids this decision is about'
            },
            thread: { type: 'string', description: 'Thread note path the decision came from' }
          },
          required: ['title', 'decision']
        },
        handler: async (a) => {
          const opts: { name: string; pros?: string; cons?: string }[] = a.options ?? []
          const thread = a.thread ? this.toVaultPath(a.thread) : ''
          const project = a.project
            ? this.project(a.project)
            : a.canvas
              ? idx().projectOf(this.canvasFile(a.canvas).path)
              : undefined
          const md = [
            '---',
            'shipyard: decision',
            'status: accepted',
            `date: ${JSON.stringify(stamp())}`,
            ...(a.canvas ? [`canvas: ${JSON.stringify(this.canvasFile(a.canvas).path)}`] : []),
            ...(project ? [`project: ${JSON.stringify(`[[${project.name}]]`)}`] : []),
            ...(thread ? [`thread: ${JSON.stringify(`[[${thread.replace(/\.md$/, '')}]]`)}`] : []),
            '---',
            `# ⚖️ ${a.title}`,
            '',
            '## Context',
            a.context ?? '',
            '',
            ...(opts.length
              ? [
                  '## Options considered',
                  ...opts.map(
                    (o) =>
                      `### ${o.name}\n${o.pros ? `- ✅ ${o.pros}\n` : ''}${o.cons ? `- ❌ ${o.cons}\n` : ''}`
                  ),
                  ''
                ]
              : []),
            '## Decision',
            a.decision,
            '',
            ...(a.rationale ? ['## Rationale', a.rationale, ''] : []),
            ...(a.consequences ? ['## Consequences', a.consequences, ''] : [])
          ].join('\n')
          const folder = project?.folder ? `${project.folder}/Decisions` : s().decisionsFolder
          const path = await this.plugin.threads.uniquePath(folder, slugify(a.title))
          const f = await this.app.vault.create(path, md)
          if (!a.canvas) return `recorded ${f.path}`
          const links: string[] = [...(a.link_from ?? [])]
          if (thread) {
            const tm = this.plugin.threads.meta(this.mdFile(thread))
            if (tm?.node) links.push(tm.node)
          }
          const id = await this.placeFile(a.canvas, f, {
            kind: 'decision',
            near: links[0],
            linkFrom: links,
            edgeLabel: 'decided'
          })
          return `recorded ${f.path}; card ${id}`
        }
      },
      {
        name: 'thread_list',
        description:
          'List conversation threads with status (waiting-user, agent-working, resolved, error).',
        inputSchema: { type: 'object', properties: { canvas: { type: 'string' } } },
        handler: async (a) => {
          const want = a.canvas ? this.toVaultPath(a.canvas) : ''
          return (
            this.plugin.threads
              .allThreads()
              .filter((t) => !want || t.canvas === want)
              .map(
                (t) =>
                  `${t.file.path} [${t.status}] agent=${t.agent}${t.canvas ? ` canvas=${t.canvas} node=${t.node}` : ''}${t.about ? ` about=${t.about}` : ''}`
              )
              .join('\n') || '(no threads)'
          )
        }
      },
      {
        name: 'thread_read',
        description: 'Read a thread note (the conversation between the user and an agent).',
        inputSchema: {
          type: 'object',
          properties: { thread: { type: 'string' } },
          required: ['thread']
        },
        handler: async (a) => this.app.vault.read(this.mdFile(a.thread))
      },
      {
        name: 'thread_reply',
        description:
          'Post a reply into a thread note as the thread’s agent. Only for sessions NOT launched by Shipyard (launched agents reply via their final message).',
        inputSchema: {
          type: 'object',
          properties: {
            thread: { type: 'string' },
            message: { type: 'string' },
            status: { type: 'string', enum: ['waiting-user', 'resolved'] }
          },
          required: ['thread', 'message']
        },
        handler: async (a) => {
          await this.plugin.threads.appendAgentReply(this.mdFile(a.thread), a.message, a.status)
          return 'posted'
        }
      },

      // ── Projects and tasks ──
      {
        name: 'project_list',
        description:
          'List Shipyard projects: name, domain, folder, GitHub repo, task progress, boards, canvases and diagrams.',
        inputSchema: { type: 'object', properties: {} },
        handler: async () => {
          const out: string[] = []
          for (const p of idx().projects()) {
            const prog = await idx().progress(p)
            out.push(
              `- ${p.name} (${p.domain}) — ${p.path}${p.github ? ` — github ${p.github}` : ''} — ${prog.done}/${prog.total} tasks done\n` +
                `  boards: ${
                  idx()
                    .boards(p)
                    .map((f) => f.path)
                    .join(', ') || '-'
                }; canvases: ${
                  idx()
                    .canvases(p)
                    .map((f) => f.path)
                    .join(', ') || '-'
                }; diagrams: ${
                  idx()
                    .diagrams(p)
                    .map((f) => f.path)
                    .join(', ') || '-'
                }`
            )
          }
          return (
            out.join('\n') || '(no projects — the user can make one with “Shipyard: New project”)'
          )
        }
      },
      {
        name: 'project_read',
        description:
          'Read a project: its note, domain guidance, boards with columns and cards, notes and diagrams.',
        inputSchema: {
          type: 'object',
          properties: { project: { type: 'string', description: 'Project name or path' } },
          required: ['project']
        },
        handler: async (a) => {
          const p = this.project(a.project)
          const note = await this.app.vault.cachedRead(p.file)
          const boards: string[] = []
          for (const f of idx().boards(p)) boards.push(this.boardText(f, await idx().board(f)))
          const d = domain(p.domain)
          return [
            `# Project ${p.name} (${d.label})`,
            `Folder: ${p.folder || '(vault root)'}${p.github ? `\nGitHub: ${p.github}` : ''}${p.code ? `\nCode folder: ${p.code}` : ''}`,
            p.links.length
              ? `Links:\n${p.links.map((l) => `- ${l.title}: ${l.url}`).join('\n')}`
              : '',
            domainGuide(p.domain),
            '\n## Project note\n' + note.slice(0, 6000),
            '\n## Boards\n' + (boards.join('\n\n') || '(none)'),
            '\n## Canvases\n' +
              (idx()
                .canvases(p)
                .map((f) => f.path)
                .join('\n') || '(none)'),
            '\n## Diagrams\n' +
              (idx()
                .diagrams(p)
                .map((f) => f.path)
                .join('\n') || '(none)'),
            '\n## Notes\n' +
              (idx()
                .notes(p)
                .slice(0, 40)
                .map((f) => f.path)
                .join('\n') || '(none)')
          ]
            .filter(Boolean)
            .join('\n')
        }
      },
      {
        name: 'board_read',
        description:
          'Read a Kanban board: columns (with index) and cards, including tags, due dates, block ids and checklists.',
        inputSchema: {
          type: 'object',
          properties: {
            board: { type: 'string', description: 'Board path' },
            project: { type: 'string', description: 'Or a project, for its first board' }
          }
        },
        handler: async (a) => {
          const f = await this.boardFile(a)
          return this.boardText(f, await idx().board(f))
        }
      },
      {
        name: 'task_add',
        description:
          'Add a task card to a board. Title plus optional tags, due date (YYYY-MM-DD), column (title or index), checklist and notes. Returns its block id; with `canvas` the task is also put on the canvas as a card.',
        inputSchema: {
          type: 'object',
          properties: {
            project: { type: 'string' },
            board: { type: 'string' },
            title: { type: 'string' },
            column: { type: ['string', 'number'] },
            tags: { type: 'array', items: { type: 'string' } },
            due: { type: 'string' },
            checklist: { type: 'array', items: { type: 'string' } },
            notes: { type: 'string' },
            canvas: { type: 'string' },
            near: { type: 'string', description: 'Canvas node to put the task card next to' },
            link_from: { type: 'array', items: { type: 'string' } },
            edge_label: { type: 'string' }
          },
          required: ['title']
        },
        handler: async (a) => {
          const f = await this.boardFile(a)
          let text = String(a.title).trim()
          if (a.tags?.length) text = setTags(text, a.tags)
          if (a.due) text = setDue(text, a.due)
          const added = await addTask(this.app, f, text, { lane: a.column, withBlockId: true })
          if (!added) throw new Error('Could not add the task')
          if (a.checklist?.length || a.notes) {
            const body = buildBody(
              (a.checklist ?? []).map((t: string) => ({ checked: false, text: t })),
              a.notes ?? ''
            )
            await editBoard(this.app, f, (b) =>
              updateCard(b, { lane: added.lane, card: added.card }, { body })
            )
          }
          const board = await idx().board(f)
          let out = `added to ${f.path}, column "${board.lanes[added.lane].title}", block id ^${added.id}`
          if (a.canvas)
            out += `; card ${await this.placeFile(a.canvas, f, { subpath: `#^${added.id}`, near: a.near, linkFrom: a.link_from, edgeLabel: a.edge_label })}`
          return out
        }
      },
      {
        name: 'task_update',
        description:
          'Change a task on a board, found by block id ("^abc123") or title: title, column (move), due ("" clears), tags, done, checklist (replaces), notes (replaces), or append_note.',
        inputSchema: {
          type: 'object',
          properties: {
            project: { type: 'string' },
            board: { type: 'string' },
            task: { type: 'string', description: 'Block id or exact title' },
            title: { type: 'string' },
            column: { type: ['string', 'number'] },
            due: { type: 'string' },
            tags: { type: 'array', items: { type: 'string' } },
            done: { type: 'boolean' },
            checklist: {
              type: 'array',
              items: {
                type: 'object',
                properties: { text: { type: 'string' }, done: { type: 'boolean' } },
                required: ['text']
              }
            },
            notes: { type: 'string' },
            append_note: { type: 'string' }
          },
          required: ['task']
        },
        handler: async (a) => {
          const f = await this.boardFile(a)
          let board = await idx().board(f)
          let at = findCard(board, a.task)
          if (!at) throw new Error(`Task not found on ${f.path}: ${a.task}`)
          if (a.column !== undefined) {
            const to =
              typeof a.column === 'number'
                ? a.column
                : board.lanes.findIndex(
                    (l) => l.title.toLowerCase() === String(a.column).toLowerCase()
                  )
            if (to < 0 || to >= board.lanes.length)
              throw new Error(
                `No column ${a.column}. Columns: ${board.lanes.map((l) => l.title).join(', ')}`
              )
            if (to !== at.lane) {
              board = (await moveTask(this.app, f, at, to)) ?? board
              at = { lane: to, card: board.lanes[to].cards.length - 1 }
            }
          }
          const target = at
          await editBoard(this.app, f, (b) => {
            const card = b.lanes[target.lane].cards[target.card]
            let text = card.text
            if (a.title !== undefined) text = setTitle(text, a.title)
            if (a.due !== undefined) text = setDue(text, a.due || null)
            if (a.tags !== undefined) text = setTags(text, a.tags)
            let body = card.body
            if (a.checklist !== undefined || a.notes !== undefined || a.append_note) {
              const subs =
                a.checklist !== undefined
                  ? a.checklist.map((c: any) => ({ checked: !!c.done, text: c.text }))
                  : subtasks(body)
              let notes = a.notes !== undefined ? a.notes : bodyNotes(body)
              if (a.append_note) notes = notes ? `${notes}\n${a.append_note}` : a.append_note
              body = buildBody(subs, notes)
            }
            return updateCard(b, target, {
              text,
              body,
              ...(a.done !== undefined ? { checked: !!a.done } : {})
            })
          })
          const meta = parseTask(
            (await idx().board(f)).lanes[target.lane].cards[target.card]?.text ?? ''
          )
          return `updated "${meta.title}" in column "${board.lanes[target.lane].title}"${meta.blockId ? ` (^${meta.blockId})` : ''}`
        }
      },
      {
        name: 'tasks_due',
        description:
          'Open tasks with due dates in a range (default: overdue and the next 14 days), across the vault or one project.',
        inputSchema: {
          type: 'object',
          properties: {
            project: { type: 'string' },
            from: { type: 'string' },
            to: { type: 'string' }
          }
        },
        handler: async (a) => {
          const project = a.project ? this.project(a.project) : undefined
          const to = a.to ?? iso(new Date(Date.now() + 14 * 864e5))
          const from = a.from ?? '0000-00-00'
          const items = (await idx().tasks(project))
            .filter(
              (t) =>
                !t.checked &&
                !t.laneComplete &&
                t.meta.due &&
                t.meta.due >= from &&
                t.meta.due <= to
            )
            .sort((x, y) => x.meta.due!.localeCompare(y.meta.due!))
          const today = todayIso()
          return (
            items
              .map(
                (t) =>
                  `- ${t.meta.due}${t.meta.due! < today ? ' (overdue)' : ''} ${t.meta.title} — ${t.path}${t.laneTitle ? ` [${t.laneTitle}]` : ''}${t.meta.blockId ? ` ^${t.meta.blockId}` : ''}`
              )
              .join('\n') || '(nothing due)'
          )
        }
      },

      // ── Diagrams ──
      {
        name: 'diagram_icons',
        description: `List Excalidraw icon ids, by library (${LIBRARIES.map((l) => l.id).join(', ')}) or search words.`,
        inputSchema: {
          type: 'object',
          properties: { library: { type: 'string' }, query: { type: 'string' } }
        },
        handler: async (a) => {
          const libs = a.library ? [a.library as LibraryId] : undefined
          const list = a.query
            ? searchIcons(a.query, libs)
            : ICONS.filter((i) => !libs || libs.includes(i.library))
          return (
            list.map((i) => `${i.id} (${i.library}) — ${i.name}`).join('\n') || '(no icons match)'
          )
        }
      },
      {
        name: 'diagram_create',
        description:
          'Draw a new Excalidraw diagram: nodes (an icon from diagram_icons or a shape, with label and colour; optional group frames) joined by labelled arrows, laid out automatically. Saved in the project folder (or a given folder); optionally placed on a canvas.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            project: { type: 'string' },
            folder: { type: 'string' },
            nodes: { type: 'array', items: diagramNodeSchema },
            edges: { type: 'array', items: diagramEdgeSchema },
            layout: { type: 'string', enum: ['right', 'down', 'grid'] },
            canvas: { type: 'string' },
            near: { type: 'string' },
            link_from: { type: 'array', items: { type: 'string' } }
          },
          required: ['title']
        },
        handler: async (a) => {
          const project = a.project
            ? this.project(a.project)
            : a.canvas
              ? idx().projectOf(this.canvasFile(a.canvas).path)
              : undefined
          const folder = a.folder
            ? this.toVaultPath(a.folder)
            : project?.folder
              ? `${project.folder}/Diagrams`
              : 'Diagrams'
          const { file, refs } = await createDiagram(
            this.app,
            folder,
            a.title,
            (a.nodes ?? []) as DNode[],
            (a.edges ?? []) as DEdge[],
            a.layout
          )
          let out = `created ${file.path}; refs ${JSON.stringify(refs)}`
          if (a.canvas)
            out += `; card ${await this.placeFile(a.canvas, file, { near: a.near, linkFrom: a.link_from, edgeLabel: 'diagram' })}`
          return out
        }
      },
      {
        name: 'permissions_diagram',
        description:
          'Draw permission levels as nested rings in Excalidraw (viewer inside user inside admin…): each level has everything the inner levels have plus its own permissions. List levels innermost (least access) first. Also writes them as a ```shipyard-permissions block into a note if `note` is given, which renders as rings and a who-can-do-what table.',
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            levels: {
              type: 'array',
              description: 'Innermost (least access) first',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  permissions: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Only what this level adds'
                  },
                  color: {
                    type: 'string',
                    description: 'green, blue, purple, orange, red, cyan, yellow, black or #hex'
                  }
                },
                required: ['name']
              }
            },
            project: { type: 'string' },
            folder: { type: 'string' },
            note: {
              type: 'string',
              description: 'Note to append the levels block to (created if missing)'
            },
            canvas: { type: 'string' },
            near: { type: 'string' },
            link_from: { type: 'array', items: { type: 'string' } }
          },
          required: ['levels']
        },
        handler: async (a) => {
          const spec: PermissionSpec = {
            title: a.title,
            levels: (a.levels ?? []).map((l: any) => ({
              name: String(l.name),
              permissions: (l.permissions ?? []).map(String),
              ...(l.color ? { color: l.color } : {})
            }))
          }
          const warnings = checkSpec(spec)
          const project = a.project
            ? this.project(a.project)
            : a.canvas
              ? idx().projectOf(this.canvasFile(a.canvas).path)
              : undefined
          const folder = a.folder
            ? this.toVaultPath(a.folder)
            : project?.folder
              ? `${project.folder}/Diagrams`
              : 'Diagrams'
          await this.plugin.threads.ensureFolder(folder)
          const name =
            (a.title ?? 'Permission levels').replace(/[\\/:*?"<>|#^[\]]/g, '').trim() ||
            'Permission levels'
          let path = normalizePath(`${folder}/${name}.excalidraw.md`)
          for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++)
            path = normalizePath(`${folder}/${name} ${i}.excalidraw.md`)
          const file = await this.app.vault.create(path, ringsDrawing(spec))
          let out = `created ${file.path}`
          if (a.note) {
            const block = '```' + BLOCK_LANG + '\n' + serializePermissions(spec) + '\n```\n'
            const f = await this.writeNote(a.note, block, 'append')
            out += `; levels block in ${f.path}`
          }
          if (a.canvas)
            out += `; card ${await this.placeFile(a.canvas, file, { near: a.near, linkFrom: a.link_from, edgeLabel: 'permissions' })}`
          out += '\n' + permissionsTable(spec)
          if (warnings.length) out += `\nCheck: ${warnings.join(' ')}`
          return out
        }
      },
      {
        name: 'diagram_read',
        description:
          'Read an Excalidraw diagram: labelled shapes, icons, arrows and frames with their ids.',
        inputSchema: {
          type: 'object',
          properties: { diagram: { type: 'string' } },
          required: ['diagram']
        },
        handler: async (a) => {
          const f = this.diagramFile(a.diagram)
          const doc = parseDrawing(await this.app.vault.read(f))
          doc.scene.elements = await drawingElements(this.app, f)
          return `# ${f.path}\n${describeDrawing(doc)}`
        }
      },
      {
        name: 'diagram_add',
        description:
          'Add nodes and arrows to an existing diagram. Edges may refer to new refs, element ids or the labels of existing shapes.',
        inputSchema: {
          type: 'object',
          properties: {
            diagram: { type: 'string' },
            nodes: { type: 'array', items: diagramNodeSchema },
            edges: { type: 'array', items: diagramEdgeSchema },
            layout: { type: 'string', enum: ['right', 'down', 'grid'] }
          },
          required: ['diagram']
        },
        handler: async (a) => {
          const f = this.diagramFile(a.diagram)
          const refs = await addToDiagram(this.app, f, a.nodes ?? [], a.edges ?? [], a.layout)
          return `updated ${f.path}; refs ${JSON.stringify(refs)}`
        }
      }
    ]
  }
}

export function mcpUrl(port: number) {
  return `http://127.0.0.1:${port}/mcp`
}
