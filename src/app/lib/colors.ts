/** Stable colour (one of the six presets) for a tag, so #design is always the same colour. */
export function tagColor(tag: string): string {
  let h = 0
  for (const ch of tag.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `var(--c${(h % 6) + 1})`
}

/** Colour for a board column: done columns are green, others cycle. */
export function laneColor(index: number, title: string, complete: boolean): string {
  if (complete || /^(done|complete|shipped|finished)$/i.test(title.trim())) return 'var(--c4)'
  const cycle = [5, 2, 6, 3, 1]
  return `var(--c${cycle[index % cycle.length]})`
}
