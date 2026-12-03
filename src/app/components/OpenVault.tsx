import { useState } from 'react'
import { FolderOpen, Network, X } from 'lucide-react'
import { backend, type SourceDescriptor } from '@/bridge'
import { useVault } from '@/store/vault'

/** Shown when no vault is open: pick a folder, a recent vault, or a share. */
export function OpenVault() {
  const source = useVault((s) => s.source)
  const status = useVault((s) => s.status)
  const error = useVault((s) => s.error)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [remote, setRemote] = useState(false)
  const [address, setAddress] = useState('')
  const [token, setToken] = useState('')

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setProblem(null)
    try {
      await fn()
      await useVault.getState().start()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const openFolder = () =>
    run(async () => {
      const path = await backend.pickFolder()
      if (path) await backend.openLocal(path)
    })

  const openRecent = (d: SourceDescriptor) =>
    run(() =>
      d.kind === 'local' ? backend.openLocal(d.path) : backend.openRemote(d.address, d.token)
    )

  return (
    <div className="open-vault">
      <div className="open-card">
        <div className="open-mark" aria-hidden>
          <svg viewBox="0 0 24 24" width="40" height="40">
            <path d="M3 15h18l-3 5H6z" fill="currentColor" />
            <path d="M11 3v10H5z" fill="var(--buoy)" />
            <path d="M12.5 6v7h5z" fill="currentColor" opacity=".55" />
          </svg>
        </div>
        <h1>Open a vault</h1>
        <p className="muted">
          Pick any folder, an existing Obsidian vault or an empty one. Shipyard keeps projects there
          as Markdown and canvas files.
        </p>
        {status === 'error' && error && <p className="error-text">{error}</p>}
        {problem && <p className="error-text">{problem}</p>}

        {!remote ? (
          <div className="open-actions">
            <button className="btn primary big" onClick={openFolder} disabled={busy}>
              <FolderOpen size={16} /> Open folder…
            </button>
            {backend.native && (
              <button className="btn big" onClick={() => setRemote(true)} disabled={busy}>
                <Network size={16} /> Connect to a shared vault
              </button>
            )}
          </div>
        ) : (
          <form
            className="open-remote"
            onSubmit={(e) => {
              e.preventDefault()
              run(() => backend.openRemote(address, token))
            }}
          >
            <label className="field">
              <span>Address</span>
              <input
                className="input"
                autoFocus
                placeholder="192.168.1.20:7420"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Token</span>
              <input className="input" value={token} onChange={(e) => setToken(e.target.value)} />
            </label>
            <div className="row">
              <button type="button" className="btn ghost" onClick={() => setRemote(false)}>
                Back
              </button>
              <button className="btn primary" disabled={busy || !address.trim() || !token.trim()}>
                Connect
              </button>
            </div>
          </form>
        )}

        {!!source?.recent.length && !remote && (
          <div className="recent-vaults">
            <h2>Recent</h2>
            {source.recent.map((d, i) => (
              <div key={i} className="recent-vault">
                <button className="recent-open" onClick={() => openRecent(d)} disabled={busy}>
                  <strong>{d.label}</strong>
                  <span className="muted">
                    {d.kind === 'local' ? d.path : `Shared from ${d.address}`}
                  </span>
                </button>
                <button
                  className="icon-btn"
                  aria-label="Remove from list"
                  onClick={async () => {
                    await backend.forget(d)
                    await useVault.getState().start()
                  }}
                >
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
