/**
 * Stand-alone permission rings, for agents outside Obsidian (bundled into
 * skills/permission-levels/scripts/permission_rings.mjs by `npm run build`).
 *
 *   node permission_rings.mjs roles.txt --out roles.svg
 *   echo 'viewer: read\nuser: write\nadmin: manage' | node permission_rings.mjs - --format table
 *   node permission_rings.mjs roles.json --out "Diagrams/Roles.excalidraw.md"
 */

import { readFileSync, writeFileSync } from 'fs'
import {
  BLOCK_LANG,
  checkSpec,
  parsePermissions,
  permissionsTable,
  ringsSvg,
  serializePermissions,
  type PermissionSpec
} from './levels'
import { ringsDrawing, ringsScene } from './excalidraw'

type Format = 'svg' | 'excalidraw' | 'obsidian' | 'table' | 'block' | 'json'
const FORMATS: Format[] = ['svg', 'excalidraw', 'obsidian', 'table', 'block', 'json']

const HELP = `permission_rings — draw permission levels as nested rings

Usage: node permission_rings.mjs <spec file | -> [--format F] [--out FILE] [--title T] [--quiet]

Spec, innermost (least access) level first:
  title: App roles
  viewer: read projects, read boards
  user (blue): create tasks
  - comment
  admin: manage users
or JSON: {"title": "...", "levels": [{"name": "viewer", "permissions": ["read"], "color": "green"}]}

Formats (default from --out extension, else svg):
  svg         picture (.svg)
  excalidraw  Excalidraw scene for excalidraw.com / VS Code (.excalidraw)
  obsidian    Obsidian Excalidraw file (.excalidraw.md)
  table       Markdown who-can-do-what table
  block       \`\`\`${BLOCK_LANG} block for Shipyard notes
  json        the parsed levels
`

function formatFor(out?: string): Format {
  if (!out) return 'svg'
  if (out.endsWith('.excalidraw.md')) return 'obsidian'
  if (out.endsWith('.excalidraw')) return 'excalidraw'
  if (out.endsWith('.json')) return 'json'
  if (out.endsWith('.md')) return 'block'
  return 'svg'
}

function main(argv: string[]) {
  const args = [...argv]
  const flag = (name: string) => {
    const i = args.indexOf(name)
    if (i < 0) return undefined
    const v = args[i + 1]
    args.splice(i, 2)
    return v
  }
  if (args.includes('-h') || args.includes('--help') || !args.length) {
    process.stdout.write(HELP)
    return args.length ? 0 : 1
  }
  const quiet = args.includes('--quiet')
  if (quiet) args.splice(args.indexOf('--quiet'), 1)
  const out = flag('--out')
  const title = flag('--title')
  const format = (flag('--format') as Format | undefined) ?? formatFor(out)
  if (!FORMATS.includes(format))
    throw new Error(`Unknown format ${format}. Use one of: ${FORMATS.join(', ')}`)
  const src = args[0] === '-' ? readFileSync(0, 'utf8') : readFileSync(args[0], 'utf8')
  let spec: PermissionSpec
  const trimmed = src.trim()
  if (trimmed.startsWith('{')) {
    const j = JSON.parse(trimmed)
    spec = {
      title: j.title,
      levels: (j.levels ?? []).map((l: any) => ({
        name: String(l.name),
        permissions: (l.permissions ?? []).map(String),
        ...(l.color ? { color: l.color } : {})
      }))
    }
    if (j.order && /outside|outer/i.test(j.order)) spec.levels.reverse()
  } else {
    // Accept a whole Markdown note: use its first shipyard-permissions block if there is one.
    const m = new RegExp('```' + BLOCK_LANG + '\\n([\\s\\S]*?)\\n```').exec(src)
    spec = parsePermissions(m ? m[1] : src)
  }
  if (title) spec.title = title
  if (!spec.levels.length)
    throw new Error('No levels found. Write one level per line: "viewer: read projects".')
  const text =
    format === 'svg'
      ? ringsSvg(spec).replace(/currentColor/g, '#1e1e1e')
      : format === 'excalidraw'
        ? ringsScene(spec)
        : format === 'obsidian'
          ? ringsDrawing(spec)
          : format === 'table'
            ? permissionsTable(spec) + '\n'
            : format === 'block'
              ? '```' + BLOCK_LANG + '\n' + serializePermissions(spec) + '\n```\n'
              : JSON.stringify(spec, null, 2) + '\n'
  if (out) writeFileSync(out, text)
  else process.stdout.write(text)
  if (!quiet) {
    for (const w of checkSpec(spec)) process.stderr.write(`warning: ${w}\n`)
    if (out)
      process.stderr.write(
        `wrote ${out} (${format}, ${spec.levels.length} levels: ${spec.levels.map((l) => l.name).join(' ⊂ ')})\n`
      )
  }
  return 0
}

try {
  process.exitCode = main(process.argv.slice(2))
} catch (e) {
  process.stderr.write(`error: ${(e as Error).message}\n`)
  process.exitCode = 1
}
