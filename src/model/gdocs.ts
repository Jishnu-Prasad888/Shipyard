/** Google Docs, Sheets and Slides links. */

export interface GoogleDocRef {
  kind: 'document' | 'spreadsheets' | 'presentation'
  id: string
  url: string
}

const RE =
  /https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{20,})/

export function parseGoogleDoc(url: string): GoogleDocRef | null {
  const m = RE.exec(url)
  if (!m) return null
  return { kind: m[1] as GoogleDocRef['kind'], id: m[2], url }
}

export const googleKindLabel: Record<GoogleDocRef['kind'], string> = {
  document: 'Google Doc',
  spreadsheets: 'Google Sheet',
  presentation: 'Google Slides'
}

/** A URL that can be shown in a frame (works for docs the viewer can open). */
export function previewUrl(ref: GoogleDocRef): string {
  if (ref.kind === 'presentation') return `https://docs.google.com/presentation/d/${ref.id}/embed`
  return `https://docs.google.com/${ref.kind}/d/${ref.id}/preview`
}

/** A URL that returns the document as Markdown (or CSV for sheets). */
export function exportUrl(ref: GoogleDocRef): string | null {
  if (ref.kind === 'document')
    return `https://docs.google.com/document/d/${ref.id}/export?format=md`
  if (ref.kind === 'spreadsheets')
    return `https://docs.google.com/spreadsheets/d/${ref.id}/export?format=csv`
  if (ref.kind === 'presentation')
    return `https://docs.google.com/presentation/d/${ref.id}/export/txt`
  return null
}

/** Turns CSV into a Markdown table (for importing a sheet). */
export function csvToMarkdown(csv: string): string {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < csv.length; i++) {
    const c = csv[i]
    if (quoted) {
      if (c === '"' && csv[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"') quoted = true
    else if (c === ',') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && csv[i + 1] === '\n') i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  if (!rows.length) return ''
  const width = Math.max(...rows.map((r) => r.length))
  const esc = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ')
  const line = (r: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => esc(r[i] ?? '')).join(' | ')} |`
  return [line(rows[0]), `|${' --- |'.repeat(width)}`, ...rows.slice(1).map(line)].join('\n')
}
