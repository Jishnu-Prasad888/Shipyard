/**
 * Ranking for the command palette. Every word of the query must appear in
 * the text (in any order); matches at the start of the text or of a word
 * rank higher, and shorter texts win ties.
 */

const normalize = (value: string): string =>
  value.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')

/** 0 means no match; higher is better. */
export const matchScore = (query: string, text: string): number => {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (!words.length) return 1
  const haystack = normalize(text)
  let score = 0
  for (const word of words) {
    const index = haystack.indexOf(word)
    if (index < 0) return 0
    if (index === 0) score += 30
    else if (/[\s\-_/·›:(]/.test(haystack[index - 1])) score += 20
    else score += 6
  }
  if (haystack === normalize(query).trim()) score += 40
  // Prefer shorter texts (a closer match) without overpowering the above.
  return score + Math.max(0, 10 - haystack.length / 12)
}

/** Best score over several fields; later fields count for less. */
export const bestScore = (query: string, fields: Array<string | undefined>): number => {
  let best = 0
  fields.forEach((field, position) => {
    if (!field) return
    const score = matchScore(query, field) * (position === 0 ? 1 : 0.6)
    if (score > best) best = score
  })
  return best
}

/** Splits text around the query words, for highlighting. */
export const highlightParts = (
  text: string,
  query: string
): Array<{ text: string; match: boolean }> => {
  const words = normalize(query).split(/\s+/).filter(Boolean)
  if (!words.length || normalize(text).length !== text.length) return [{ text, match: false }]
  const lower = normalize(text)
  const marked = new Array<boolean>(text.length).fill(false)
  for (const word of words) {
    let from = 0
    let index: number
    while ((index = lower.indexOf(word, from)) >= 0) {
      for (let i = index; i < index + word.length; i++) marked[i] = true
      from = index + word.length
    }
  }
  const parts: Array<{ text: string; match: boolean }> = []
  for (let i = 0; i < text.length; i++) {
    const last = parts[parts.length - 1]
    if (last && last.match === marked[i]) last.text += text[i]
    else parts.push({ text: text[i], match: marked[i] })
  }
  return parts
}
