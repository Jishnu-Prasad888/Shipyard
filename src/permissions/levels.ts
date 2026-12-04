/**
 * Permission levels drawn as nested rings: each level can do everything the
 * levels inside it can, plus its own permissions (viewer ⊂ user ⊂ admin).
 *
 * Text format (used in ```shipyard-permissions blocks and by the skill):
 *
 *   title: App roles
 *   viewer: read projects, read boards
 *   user (blue): create tasks
 *   - comment on tasks
 *   admin: manage users
 *
 * Levels are listed from the innermost (least access) outwards. Write
 * `order: outside-in` to list the most powerful level first instead.
 * A level line is `name: perm, perm`; `- perm` lines add to the level above.
 * An optional `(colour)` after the name sets its colour.
 *
 * This file has no Obsidian imports: the agent skill bundles it as a script.
 */

import { PALETTE, colorOf } from '../excalidraw/diagram'

export interface Level {
  name: string
  permissions: string[]
  color?: string
}

export interface PermissionSpec {
  title?: string
  /** Innermost (least access) first. */
  levels: Level[]
}

export const BLOCK_LANG = 'shipyard-permissions'

export const EXAMPLE = `title: Who can do what
viewer: see projects, see boards
user: create and edit tasks, comment
admin: manage members, delete projects, change billing`

const DEFAULT_COLORS = ['green', 'blue', 'purple', 'orange', 'red', 'cyan', 'yellow', 'black']

const splitList = (s: string) =>
  s
    .split(/\s*[,;]\s*/)
    .map((x) => x.trim())
    .filter(Boolean)

export function parsePermissions(text: string): PermissionSpec {
  const spec: PermissionSpec = { levels: [] }
  let outsideIn = false
  let cur: Level | null = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('%%') || line.startsWith('//')) continue
    const heading = /^#+\s+(.+)$/.exec(line)
    if (heading && !spec.levels.length && !spec.title) {
      spec.title = heading[1].trim()
      continue
    }
    const item = /^[-*+]\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line)
    if (item) {
      if (cur) cur.permissions.push(...splitList(item[1]))
      continue
    }
    const kv = /^([^:]+?)\s*(?:\(([^)]*)\))?\s*:\s*(.*)$/.exec(line)
    if (!kv) {
      // A bare word is a level with no permissions listed yet.
      cur = { name: line.replace(/[:\s]+$/, ''), permissions: [] }
      spec.levels.push(cur)
      continue
    }
    const key = kv[1].trim()
    const value = kv[3].trim()
    if (/^title$/i.test(key) && !kv[2]) {
      spec.title = value
      continue
    }
    if (/^order$/i.test(key) && !kv[2]) {
      outsideIn = /outside|outer|most/i.test(value)
      continue
    }
    cur = { name: key, permissions: splitList(value), ...(kv[2] ? { color: kv[2].trim() } : {}) }
    spec.levels.push(cur)
  }
  if (outsideIn) spec.levels.reverse()
  return spec
}

export function serializePermissions(spec: PermissionSpec): string {
  const out: string[] = []
  if (spec.title) out.push(`title: ${spec.title}`)
  for (const l of spec.levels)
    out.push(`${l.name}${l.color ? ` (${l.color})` : ''}: ${l.permissions.join(', ')}`)
  return out.join('\n')
}

/** What each level can do: its own permissions and those it gets from the levels inside it. */
export function cumulative(
  spec: PermissionSpec
): { level: Level; own: string[]; inherited: string[] }[] {
  const seen: string[] = []
  return spec.levels.map((level) => {
    const inherited = [...seen]
    const own = level.permissions.filter(
      (p) => !seen.some((s) => s.toLowerCase() === p.toLowerCase())
    )
    seen.push(...own)
    return { level, own, inherited }
  })
}

/** Problems worth telling the user about. */
export function checkSpec(spec: PermissionSpec): string[] {
  const warn: string[] = []
  if (spec.levels.length < 2) warn.push('Add at least two levels, innermost (least access) first.')
  const names = new Set<string>()
  const owner = new Map<string, string>()
  for (const l of spec.levels) {
    const n = l.name.toLowerCase()
    if (names.has(n)) warn.push(`“${l.name}” is listed twice.`)
    names.add(n)
    if (!l.permissions.length) warn.push(`“${l.name}” adds no permissions of its own.`)
    for (const p of l.permissions) {
      const k = p.toLowerCase()
      if (owner.has(k))
        warn.push(`“${p}” is already given to ${owner.get(k)}, so ${l.name} gets it anyway.`)
      else owner.set(k, l.name)
    }
  }
  return warn
}

export function levelColor(spec: PermissionSpec, i: number): { stroke: string; fill: string } {
  const named = spec.levels[i].color
  if (named) return colorOf(named)
  return PALETTE[DEFAULT_COLORS[i % DEFAULT_COLORS.length]]
}

// ── Geometry ──

export interface RingText {
  text: string
  x: number
  y: number
  size: number
  bold?: boolean
}

export interface Ring {
  level: Level
  index: number
  r: number
  stroke: string
  fill: string
  texts: RingText[]
}

export interface RingLayout {
  rings: Ring[] // outermost first, so later ones draw on top
  size: number // width and height; the centre is at size/2
  title?: RingText
}

const NAME_SIZE = 22
const ITEM_SIZE = 15
const LINE = 1.35
const CHAR = 0.56 // average glyph width / font size

function wrap(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/)
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > maxChars) {
      lines.push(cur)
      cur = w
    } else cur = cur ? `${cur} ${w}` : w
  }
  if (cur) lines.push(cur)
  return lines
}

/**
 * Concentric circles. The innermost level's name and permissions sit in the
 * middle; every other level's name and own permissions sit in the top of its
 * band, like a label on a ring.
 */
export function layoutRings(
  spec: PermissionSpec,
  opts: { showPermissions?: boolean } = {}
): RingLayout {
  const show = opts.showPermissions ?? true
  const levels = cumulative(spec)
  const lines = levels.map(({ own }) => (show ? own.flatMap((p) => wrap(p, 30)) : []))

  // Innermost circle: fits its text block.
  const inner = lines[0] ?? []
  const innerW = Math.max(
    levels[0] ? levels[0].level.name.length * NAME_SIZE * CHAR : 0,
    ...inner.map((l) => l.length * ITEM_SIZE * CHAR)
  )
  const innerH = NAME_SIZE * LINE + inner.length * ITEM_SIZE * LINE
  const radii: number[] = [Math.max(110, Math.hypot(innerW / 2, innerH / 2) + 28)]
  for (let i = 1; i < levels.length; i++) {
    const band = 26 + NAME_SIZE * LINE + lines[i].length * ITEM_SIZE * LINE + 18
    let r = radii[i - 1] + Math.max(64, band)
    // The widest line must fit the chord at its depth below the top of the circle.
    const widest = Math.max(
      levels[i].level.name.length * NAME_SIZE * CHAR,
      ...lines[i].map((l) => l.length * ITEM_SIZE * CHAR)
    )
    const depth = 26 + NAME_SIZE * 0.6
    while (2 * Math.sqrt(Math.max(0, 2 * r * depth - depth * depth)) < widest + 24) r += 10
    radii.push(r)
  }
  const R = radii[radii.length - 1] ?? 110
  const top = spec.title ? 70 : 0
  const size = Math.ceil(2 * R + 40)
  const cx = size / 2
  const cy = size / 2 + top

  const rings: Ring[] = levels.map(({ level }, i) => {
    const c = levelColor(spec, i)
    const r = radii[i]
    const texts: RingText[] = []
    if (i === 0) {
      let y = cy - innerH / 2
      texts.push({ text: level.name, x: cx, y, size: NAME_SIZE, bold: true })
      y += NAME_SIZE * LINE
      for (const l of lines[0]) {
        texts.push({ text: l, x: cx, y, size: ITEM_SIZE })
        y += ITEM_SIZE * LINE
      }
    } else {
      let y = cy - r + 22
      texts.push({ text: level.name, x: cx, y, size: NAME_SIZE, bold: true })
      y += NAME_SIZE * LINE + 2
      for (const l of lines[i]) {
        texts.push({ text: l, x: cx, y, size: ITEM_SIZE })
        y += ITEM_SIZE * LINE
      }
    }
    return { level, index: i, r, stroke: c.stroke, fill: c.fill, texts }
  })
  return {
    rings: rings.reverse(),
    size,
    ...(spec.title ? { title: { text: spec.title, x: cx, y: 16, size: 28, bold: true } } : {})
  }
}

// ── Output ──

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * SVG of the rings. With `adaptive`, rings are washes of their own colour and
 * all text is currentColor, so it reads on light and dark themes alike;
 * otherwise rings use light tints for a white page.
 */
export function ringsSvg(
  spec: PermissionSpec,
  opts: { showPermissions?: boolean; font?: string; adaptive?: boolean } = {}
): string {
  const L = layoutRings(spec, opts)
  const h = L.size + (L.title ? 70 : 0)
  const cx = L.size / 2
  const cy = L.size / 2 + (L.title ? 70 : 0)
  const font = opts.font ?? 'ui-sans-serif, system-ui, sans-serif'
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${L.size} ${h}" width="${L.size}" height="${h}" font-family="${esc(font)}" role="img" aria-label="${esc(
      spec.title ?? 'Permission levels'
    )}">`
  ]
  if (L.title)
    parts.push(
      `<text x="${L.title.x}" y="${L.title.y + L.title.size}" font-size="${L.title.size}" font-weight="700" text-anchor="middle" fill="currentColor">${esc(L.title.text)}</text>`
    )
  for (const ring of L.rings)
    parts.push(
      `<circle cx="${cx}" cy="${cy}" r="${ring.r.toFixed(1)}" fill="${opts.adaptive ? ring.stroke : ring.fill}" fill-opacity="${opts.adaptive ? 0.1 : 0.22}" stroke="${ring.stroke}" stroke-width="2.5"><title>${esc(ring.level.name)}</title></circle>`
    )
  for (const ring of L.rings)
    for (const t of ring.texts)
      parts.push(
        `<text x="${t.x.toFixed(1)}" y="${(t.y + t.size).toFixed(1)}" font-size="${t.size}"${t.bold ? ` font-weight="700" fill="${opts.adaptive ? 'currentColor' : ring.stroke}"` : ' fill="currentColor"'} text-anchor="middle">${esc(t.text)}</text>`
      )
  parts.push('</svg>')
  return parts.join('\n')
}

/** Markdown table: one row per permission, a tick for every level that has it. */
export function permissionsTable(spec: PermissionSpec): string {
  const levels = cumulative(spec)
  const head = `| Permission | ${levels.map((l) => l.level.name).join(' | ')} |`
  const sep = `| --- | ${levels.map(() => ':---:').join(' | ')} |`
  const rows = levels.flatMap(({ own }, i) =>
    own.map(
      (p) =>
        `| ${p.replace(/\|/g, '\\|')} | ${levels.map((_, j) => (j >= i ? '✓' : '')).join(' | ')} |`
    )
  )
  return [head, sep, ...rows].join('\n')
}
