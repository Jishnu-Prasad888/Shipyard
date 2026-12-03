/** Wiki links, Markdown links and how Obsidian resolves them to files. */

export interface WikiLink {
  target: string
  /** `#Heading` or `#^block` part, without the `#`. */
  subpath?: string
  alias?: string
  embed: boolean
}

const WIKI_RE = /(!?)\[\[([^\]\n|#]*)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g
const MD_LINK_RE = /(!?)\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
const URL_RE = /\bhttps?:\/\/[^\s<>()[\]`"']+[^\s<>()[\]`"'.,;:!?]/g

export function wikiLinks(text: string): WikiLink[] {
  const out: WikiLink[] = []
  for (const m of text.matchAll(WIKI_RE)) {
    out.push({
      embed: m[1] === '!',
      target: m[2].trim(),
      subpath: m[3] ? m[3].slice(1) : undefined,
      alias: m[4]?.trim()
    })
  }
  return out
}

/** Local targets of Markdown links like `[x](Some%20note.md)`. */
export function markdownFileLinks(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(MD_LINK_RE)) {
    const href = m[3]
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue
    try {
      out.push(decodeURIComponent(href.split('#')[0]))
    } catch {
      out.push(href.split('#')[0])
    }
  }
  return out
}

export function urls(text: string): string[] {
  return Array.from(new Set(text.match(URL_RE) ?? []))
}

export const basename = (path: string) => path.split('/').pop() ?? path
export const dirname = (path: string) => {
  const i = path.lastIndexOf('/')
  return i < 0 ? '' : path.slice(0, i)
}
export const extname = (path: string) => {
  const b = basename(path)
  const i = b.lastIndexOf('.')
  return i <= 0 ? '' : b.slice(i + 1).toLowerCase()
}
export const stem = (path: string) => {
  const b = basename(path)
  const i = b.lastIndexOf('.')
  return i <= 0 ? b : b.slice(0, i)
}
export const joinPath = (...parts: string[]) =>
  parts
    .filter(Boolean)
    .join('/')
    .replace(/\/+/g, '/')
    .replace(/^\/|\/$/g, '')

/**
 * Resolves a link target the way Obsidian does: an exact path first, then
 * the file with that name closest to the linking note.
 */
export class LinkResolver {
  private byPath = new Map<string, string>()
  private byName = new Map<string, string[]>()

  constructor(paths: Iterable<string>) {
    for (const p of paths) {
      this.byPath.set(p.toLowerCase(), p)
      const ext = extname(p)
      const keys = [basename(p).toLowerCase()]
      if (ext === 'md') keys.push(stem(p).toLowerCase())
      for (const k of keys) {
        const list = this.byName.get(k) ?? []
        list.push(p)
        this.byName.set(k, list)
      }
    }
  }

  resolve(target: string, from = ''): string | null {
    const t = target.trim().replace(/^\.?\//, '')
    if (!t) return from || null
    const lower = t.toLowerCase()
    const direct = this.byPath.get(lower) ?? this.byPath.get(lower + '.md')
    if (direct) return direct
    const relative = joinPath(dirname(from), t).toLowerCase()
    const rel = this.byPath.get(relative) ?? this.byPath.get(relative + '.md')
    if (rel) return rel
    const name = basename(lower)
    const candidates = this.byName.get(name)
    if (!candidates?.length) return null
    if (candidates.length === 1) return candidates[0]
    // Prefer the candidate sharing the longest folder prefix with `from`.
    const fromDir = dirname(from)
    const score = (p: string) => {
      const a = dirname(p).split('/')
      const b = fromDir.split('/')
      let i = 0
      while (i < a.length && i < b.length && a[i] === b[i]) i++
      return i * 1000 - p.length
    }
    return [...candidates].sort((a, b) => score(b) - score(a))[0]
  }
}

/** How to write a link to `path` from anywhere in the vault. */
export function linkTextFor(path: string, allPaths: string[]): string {
  const name = extname(path) === 'md' ? stem(path) : basename(path)
  const clashes = allPaths.filter(
    (p) => p !== path && (extname(p) === 'md' ? stem(p) : basename(p)) === name
  )
  if (!clashes.length) return name
  return extname(path) === 'md' ? path.replace(/\.md$/, '') : path
}
