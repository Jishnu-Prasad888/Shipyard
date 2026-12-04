import { sanitizeHTMLToDom, setIcon } from 'obsidian'

/** Logos for the built-in agents; anything else is a Lucide icon name or <svg> markup. */
export const BUILTIN_ICONS: Record<string, string> = {
  claude: `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><g fill="#D97757">${Array.from(
    { length: 12 },
    (_, i) =>
      `<path transform="rotate(${i * 30 + (i % 2) * 7} 12 12)" d="M11.1 12 L12 1.6 L12.9 12 Z"/>`
  ).join('')}<circle cx="12" cy="12" r="2.4"/></g></svg>`,
  codex: `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><g fill="none" stroke="currentColor" stroke-width="1.6">${Array.from(
    { length: 6 },
    (_, i) => `<ellipse transform="rotate(${i * 60} 12 12)" cx="12" cy="7.5" rx="3.2" ry="5"/>`
  ).join('')}</g></svg>`,
  gemini: `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="acg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4796E3"/><stop offset="1" stop-color="#9168C0"/></linearGradient></defs><path fill="url(#acg)" d="M12 1.5C12.6 7.2 16.8 11.4 22.5 12 16.8 12.6 12.6 16.8 12 22.5 11.4 16.8 7.2 12.6 1.5 12 7.2 11.4 11.4 7.2 12 1.5Z"/></svg>`
}

export function renderIcon(el: HTMLElement, spec: string | undefined, fallback = 'bot') {
  el.empty()
  const s = (spec ?? '').trim()
  const svg = BUILTIN_ICONS[s] ?? (s.startsWith('<svg') ? s : null)
  if (svg) {
    el.appendChild(sanitizeHTMLToDom(svg))
    return
  }
  setIcon(el, s || fallback)
  if (!el.firstChild) setIcon(el, fallback)
}
