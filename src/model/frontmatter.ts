/** Front matter checks that don't need a YAML parser (Obsidian parses it for us). */

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/

/** The raw front matter block's text, without the --- lines. */
export function frontmatterText(text: string): string | null {
  return FM_RE.exec(text)?.[1] ?? null
}

/** Whether the front matter has a top-level key. */
export function hasFrontmatterKey(text: string, key: string): boolean {
  const fm = frontmatterText(text)
  if (fm === null) return false
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`^["']?${k}["']?\\s*:`, 'm').test(fm)
}
