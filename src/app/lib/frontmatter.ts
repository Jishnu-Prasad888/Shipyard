import YAML from 'yaml'

export interface Parsed<T = Record<string, unknown>> {
  /** Parsed YAML, or an empty object when there is none (or it is invalid). */
  data: T
  /** Everything after the front matter. */
  body: string
  /** True when the file starts with a front matter block. */
  has: boolean
}

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

export function parseFrontmatter<T = Record<string, unknown>>(text: string): Parsed<T> {
  const match = FM_RE.exec(text)
  if (!match) return { data: {} as T, body: text, has: false }
  let data: unknown = {}
  try {
    data = YAML.parse(match[1]) ?? {}
  } catch {
    data = {}
  }
  if (typeof data !== 'object' || Array.isArray(data)) data = {}
  return { data: data as T, body: text.slice(match[0].length), has: true }
}

/** Joins front matter and body. Empty data writes no block at all. */
export function stringifyFrontmatter(data: Record<string, unknown>, body: string): string {
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) if (v !== undefined) clean[k] = v
  if (Object.keys(clean).length === 0) return body
  const yaml = YAML.stringify(clean, { lineWidth: 0 }).trimEnd()
  const rest = body.replace(/^\n+/, '')
  return `---\n${yaml}\n---\n${rest ? '\n' + rest : ''}`
}

/** Changes some front matter keys and keeps the body as it is. */
export function updateFrontmatter(text: string, patch: Record<string, unknown>): string {
  const { data, body } = parseFrontmatter(text)
  return stringifyFrontmatter({ ...data, ...patch }, body)
}
