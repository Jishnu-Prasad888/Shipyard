import { useState } from 'react'
import { Download, ExternalLink } from 'lucide-react'
import { format } from 'date-fns'
import { backend } from '@/bridge'
import { openPath } from '@/lib/actions'
import { stringifyFrontmatter } from '@/lib/frontmatter'
import { csvToMarkdown, exportUrl, googleKindLabel, parseGoogleDoc, previewUrl } from '@/lib/gdocs'
import { joinPath } from '@/lib/links'
import { reportError, useUi } from '@/store/ui'
import { safeName, useVault } from '@/store/vault'

/** A Google Doc, Sheet or Slides deck: preview it, or import it as a note. */
export function LinkView({ url }: { url: string }) {
  const ref = parseGoogleDoc(url)
  const [busy, setBusy] = useState(false)
  const current = useUi.getState().tabs.find((t) => t.id === useUi.getState().active)
  // Import next to the project the user came from, if any.
  const prev = current?.history[current.at - 1]
  const folder =
    prev && (prev.kind === 'project' || prev.kind === 'file')
      ? (useVault.getState().index.projectOf(prev.path)?.folder ?? '')
      : ''

  if (!ref)
    return (
      <div className="empty">
        <h3>{url}</h3>
        <button className="btn" onClick={() => backend.openExternal(url)}>
          <ExternalLink size={14} /> Open in browser
        </button>
      </div>
    )

  const importDoc = async () => {
    const src = exportUrl(ref)
    if (!src) return
    setBusy(true)
    try {
      let body = await backend.fetchText(src)
      if (ref.kind === 'spreadsheets') body = csvToMarkdown(body)
      const heading = /^#\s+(.+)$/m.exec(body)?.[1]
      const title =
        heading ?? `${googleKindLabel[ref.kind]} ${format(new Date(), 'yyyy-MM-dd HHmm')}`
      const text = stringifyFrontmatter(
        { source: url, imported: format(new Date(), 'yyyy-MM-dd') },
        body
      )
      const path = await useVault.getState().create(joinPath(folder, `${safeName(title)}.md`), text)
      useUi.getState().toast(`Imported as “${safeName(title)}”`)
      openPath(path)
    } catch (e) {
      reportError(e, 'Could not import')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="link-view">
      <header className="doc-head">
        <div className="crumbs">
          <span className={`g-dot g-${ref.kind}`} />
          <span className="doc-title static">{googleKindLabel[ref.kind]}</span>
        </div>
        <div className="doc-actions">
          <button
            className="btn"
            onClick={importDoc}
            disabled={busy || !backend.native}
            title={backend.native ? 'Save a Markdown copy in the vault' : 'Needs the desktop app'}
          >
            <Download size={14} /> {busy ? 'Importing…' : 'Import as note'}
          </button>
          <button className="btn ghost" onClick={() => backend.openExternal(url)}>
            <ExternalLink size={14} /> Open in browser
          </button>
        </div>
      </header>
      <iframe
        className="gdoc-frame"
        src={previewUrl(ref)}
        title={googleKindLabel[ref.kind]}
        sandbox="allow-scripts allow-same-origin allow-popups"
      />
      <p className="muted gdoc-hint">
        The preview shows documents shared with “Anyone with the link”. Importing saves a Markdown
        copy you can link and search.
      </p>
    </div>
  )
}
