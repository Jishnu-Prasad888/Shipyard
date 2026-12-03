/**
 * Colours follow Obsidian's six presets (the same ones canvas cards use), so
 * they match whatever theme the vault has. A colour is "1"–"6" or a #hex.
 */

export const PRESETS: { id: string; name: string; css: string }[] = [
  { id: '1', name: 'Red', css: 'var(--color-red)' },
  { id: '2', name: 'Orange', css: 'var(--color-orange)' },
  { id: '3', name: 'Yellow', css: 'var(--color-yellow)' },
  { id: '4', name: 'Green', css: 'var(--color-green)' },
  { id: '5', name: 'Cyan', css: 'var(--color-cyan)' },
  { id: '6', name: 'Purple', css: 'var(--color-purple)' }
]

/** CSS for a preset id or hex colour. */
export function cssColor(c?: string | null, fallback = 'var(--interactive-accent)'): string {
  if (!c) return fallback
  const p = PRESETS.find((x) => x.id === String(c))
  if (p) return p.css
  return /^#[0-9a-f]{3,8}$/i.test(c) ? c : fallback
}

/** Stable colour for a tag, so #design is always the same colour. */
export function tagColor(tag: string): string {
  let h = 0
  for (const ch of tag.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return PRESETS[h % 6].css
}

/** Colour for a board column: done columns are green, others cycle. */
export function laneColor(index: number, title: string, complete: boolean): string {
  if (
    complete ||
    /^(done|complete|shipped|finished|released|deployed|validated)$/i.test(title.trim())
  )
    return PRESETS[3].css
  const cycle = [4, 1, 5, 2, 0]
  return PRESETS[cycle[index % cycle.length]].css
}
