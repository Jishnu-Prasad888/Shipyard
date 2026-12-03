/** Wiki links and URLs in text. (Obsidian itself resolves links to files.) */

export interface WikiLink {
  target: string
  /** `#Heading` or `#^block` part, without the `#`. */
  subpath?: string
  alias?: string
  embed: boolean
}

const WIKI_RE = /(!?)\[\[([^\]\n|#]*)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g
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

export function urls(text: string): string[] {
  return Array.from(new Set(text.match(URL_RE) ?? []))
}
