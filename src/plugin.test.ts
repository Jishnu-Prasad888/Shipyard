import { describe, expect, it } from 'vitest'
import { appendPlaceholder, fillPlaceholder, makeMatcher, parseCardChat } from './agent/cardChat'
import { buildThread, commitPending, parseThread } from './agent/threadFormat'
import { DOMAINS, tagIcon } from './domains'
import {
  DiagramBuilder,
  describeDrawing,
  newDrawing,
  parseDrawing,
  serializeDrawing
} from './excalidraw/diagram'
import { canvasToGraph } from './excalidraw/fromCanvas'
import { ICONS, iconById, searchIcons } from './excalidraw/icons'
import { STARTERS } from './excalidraw/starters'
import { addItems, applySemanticColors, emptyCanvas } from './model/canvas'
import { DEFAULT_AGENTS, MCP_NAME, defaultSettings, importAgentCanvas } from './settings'

describe('excalidraw diagrams', () => {
  it('builds bound arrows, labels and grouped icons', () => {
    const b = new DiagramBuilder()
    const refs = b.addGraph(
      [
        { ref: 'a', icon: 'resistor', label: 'R1 10k', color: 'orange' },
        { ref: 'b', shape: 'rounded', label: 'MCU', color: '6', filled: true }
      ],
      [{ from: 'a', to: 'b', label: 'signal' }]
    )
    const a = b.elements.find((e) => e.id === refs.a)!
    const m = b.elements.find((e) => e.id === refs.b)!
    expect(a.customData?.shipyardIcon).toBe('resistor')
    expect(a.groupIds.length).toBe(1)
    expect(b.elements.filter((e) => e.groupIds?.includes(a.groupIds[0])).length).toBeGreaterThan(2)
    const arrow = b.elements.find((e) => e.type === 'arrow' && e.startBinding)!
    expect(arrow.startBinding.elementId).toBe(a.id)
    expect(arrow.endBinding.elementId).toBe(m.id)
    expect(m.boundElements.some((x: { type: string }) => x.type === 'arrow')).toBe(true)
    expect(m.strokeColor).toBe('#9c36b5')
    expect(
      b.elements.some((e) => e.type === 'text' && e.containerId === arrow.id && e.text === 'signal')
    ).toBe(true)
  })

  it('round-trips the Excalidraw plugin file format, compressed or not', () => {
    const { md } = newDrawing('Power', [{ ref: 'x', icon: 'battery', label: 'Battery' }])
    expect(md).toMatch(/excalidraw-plugin: parsed/)
    expect(md).toMatch(/## Text Elements\n[\s\S]*Battery \^/)
    const doc = parseDrawing(md)
    expect(doc.scene.elements.length).toBeGreaterThan(3)
    const again = parseDrawing(serializeDrawing({ ...doc, compressed: true }))
    expect(again.compressed).toBe(true)
    expect(again.scene.elements.map((e) => e.id)).toEqual(doc.scene.elements.map((e) => e.id))
    expect(describeDrawing(doc)).toMatch(/icon "Battery" \(battery\)/)
  })

  it('connects new nodes to existing shapes by label', () => {
    const doc = parseDrawing(newDrawing('X', [{ ref: 'api', icon: 'api', label: 'API' }]).md)
    const b = new DiagramBuilder(doc.scene.elements)
    b.addGraph(
      [{ ref: 'db', icon: 'database', label: 'DB' }],
      [{ from: 'API', to: 'db', label: 'reads' }]
    )
    const arrows = b.elements.filter((e) => e.type === 'arrow' && e.startBinding)
    expect(arrows).toHaveLength(1)
  })

  it('has an icon for every starter and searchable libraries', () => {
    for (const s of Object.values(STARTERS))
      for (const n of s.nodes) if (n.icon) expect(iconById(n.icon), n.icon).toBeTruthy()
    for (const d of DOMAINS) expect(STARTERS[d.id], d.id).toBeTruthy()
    expect(new Set(ICONS.map((i) => i.id)).size).toBe(ICONS.length)
    expect(searchIcons('capacitor').map((i) => i.id)).toContain('capacitor')
  })

  it('draws canvas cards as a diagram', () => {
    const d = emptyCanvas()
    const r = addItems(
      d,
      [
        { ref: 'a', text: 'decision: **Use SPI**' },
        { ref: 'b', text: 'Sensor board', color: '4' }
      ],
      [{ from: 'a', to: 'b', label: 'drives' }]
    )
    const g = canvasToGraph(d)
    expect(g.nodes.find((n) => n.ref === r.ids.a)?.shape).toBe('diamond')
    expect(g.nodes.find((n) => n.ref === r.ids.a)?.label).toBe('Use SPI')
    expect(g.edges).toMatchObject([{ from: r.ids.a, to: r.ids.b, label: 'drives', heads: 'arrow' }])
  })
})

describe('agent workflow', () => {
  const agents = DEFAULT_AGENTS
  it('chats inside a comm: card', () => {
    const match = makeMatcher(agents)
    let text = 'comm: why is the build slow?'
    const chat = parseCardChat(text, match)!
    expect(chat.pending).toBe('why is the build slow?')
    text = appendPlaceholder(text, '🦀')
    expect(parseCardChat(text, match)!.busy).toBe(true)
    text = fillPlaceholder(text, '🦀', 'The tests reinstall packages.', match)
    const after = parseCardChat(text + '\ncan we cache them?', match)!
    expect(after.replies).toBe(1)
    expect(after.pending).toBe('can we cache them?')
  })

  it('writes thread notes about tasks', () => {
    const md = buildThread({
      title: 'Fix login',
      agentId: 'claude',
      canvas: '',
      node: '',
      context: [],
      about: 'P/Board.md#^abc',
      userText: 'Look at this'
    })
    expect(md).toMatch(/shipyard: thread/)
    expect(md).toMatch(/about: "P\/Board.md#\^abc"/)
    const withReply = md + '\nAnd also this'
    const c = commitPending(withReply, 'Me')!
    expect(parseThread(c.md).messages.filter((m) => m.role === 'you')).toHaveLength(2)
  })

  it('imports Agent Canvas settings and renames its MCP server', () => {
    const s = importAgentCanvas(defaultSettings(), {
      userName: 'J',
      agents: [{ ...DEFAULT_AGENTS[0], args: '--allowedTools\nmcp__agent-canvas' }],
      cardChats: { 'a.canvas#1': { agent: 'claude', status: 'waiting-user', updated: '' } }
    })
    expect(s.userName).toBe('J')
    expect(s.agents[0].args).toContain(`mcp__${MCP_NAME}`)
    expect(s.cardChats['a.canvas#1']).toBeTruthy()
    expect(s.importedAgentCanvas).toBe(true)
  })

  it('colours cards by kind', () => {
    const d = emptyCanvas()
    addItems(d, [{ text: 'risk: supplier lead time' }])
    d.nodes[0].color = undefined
    expect(applySemanticColors(d)).toBe(1)
    expect(d.nodes[0].color).toBe('1')
  })
})

describe('domains', () => {
  it('gives tags icons per domain', () => {
    expect(tagIcon('pcb', 'electrical')).toBe('cpu')
    expect(tagIcon('bug')).toBe('bug')
    expect(tagIcon('api', 'general')).toBe('plug')
  })
})

describe('permission levels', () => {
  it('parses levels innermost first, with lists, colours and outside-in order', async () => {
    const { parsePermissions, cumulative, checkSpec, permissionsTable, serializePermissions } =
      await import('./permissions/levels')
    const s = parsePermissions(
      '# Roles\nviewer: read\nuser (orange): write\n- comment\nadmin: manage users'
    )
    expect(s.title).toBe('Roles')
    expect(s.levels.map((l) => l.name)).toEqual(['viewer', 'user', 'admin'])
    expect(s.levels[1]).toEqual({
      name: 'user',
      permissions: ['write', 'comment'],
      color: 'orange'
    })
    expect(cumulative(s)[2].inherited).toEqual(['read', 'write', 'comment'])
    expect(checkSpec(s)).toEqual([])
    expect(permissionsTable(s).split('\n')[2]).toBe('| read | ✓ | ✓ | ✓ |')
    expect(parsePermissions(serializePermissions(s))).toEqual(s)
    const rev = parsePermissions('order: outside-in\nadmin: a\nuser: u\nviewer: v')
    expect(rev.levels.map((l) => l.name)).toEqual(['viewer', 'user', 'admin'])
    expect(checkSpec(parsePermissions('viewer: read\nadmin: read'))[0]).toMatch(
      /already given to viewer/
    )
  })

  it('draws nested rings that grow outwards and fit their labels', async () => {
    const { parsePermissions, layoutRings, ringsSvg } = await import('./permissions/levels')
    const { ringsElements } = await import('./permissions/excalidraw')
    const s = parsePermissions(
      'viewer: read projects\nuser: create and edit tasks, comment\nadmin: manage members, delete projects'
    )
    const L = layoutRings(s)
    const radii = L.rings.map((r) => r.r).reverse()
    expect(radii[0]).toBeLessThan(radii[1])
    expect(radii[1]).toBeLessThan(radii[2])
    expect(ringsSvg(s).match(/<circle/g)).toHaveLength(3)
    const els = ringsElements(s)
    expect(els.filter((e) => e.type === 'ellipse').map((e) => e.customData.shipyardLevel)).toEqual([
      'admin',
      'user',
      'viewer'
    ])
    expect(els.some((e) => e.type === 'text' && e.text === 'manage members')).toBe(true)
  })
})
