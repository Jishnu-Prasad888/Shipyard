import { useEffect, useState } from 'react'
import { Copy, RefreshCw } from 'lucide-react'
import { backend, type ShareStatus } from '@/bridge'
import { pickFile } from '@/components/FilePicker'
import { useSync } from '@/sync/store'
import { scheduleSync } from '@/sync/store'
import { reportError, useUi, type Look, type Settings, type SyncMode } from '@/store/ui'
import { useVault } from '@/store/vault'

const LOOK_OPTIONS: { id: Look; name: string; note: string; paper: string; dots: string[] }[] = [
  {
    id: 'pebbles',
    name: 'Pebbles',
    note: 'Forest green and frosted glass, from your Obsidian theme',
    paper:
      'radial-gradient(ellipse at 30% 20%, #2c5a35, transparent 70%), linear-gradient(160deg, #0e2a19, #061509)',
    dots: ['hsl(147 41% 45%)', '#f39c12', '#4ecdc4']
  },
  {
    id: 'system',
    name: 'Match system',
    note: 'Light or dark with your OS',
    paper: 'linear-gradient(135deg, #f3f5f9 50%, #0e1318 50%)',
    dots: ['#0b6e79', '#4fc3cc', '#f5b700']
  },
  {
    id: 'light',
    name: 'Harbor light',
    note: 'Calm teal on cool paper',
    paper: '#f3f5f9',
    dots: ['#0b6e79', '#2e7bd6', '#f5b700']
  },
  {
    id: 'dark',
    name: 'Harbor dark',
    note: 'The same, after hours',
    paper: '#0e1318',
    dots: ['#4fc3cc', '#5b9bea', '#ffc83d']
  },
  {
    id: 'blueprint',
    name: 'Blueprint',
    note: 'Ship drawings: blue paper, white lines',
    paper: '#0f3a68',
    dots: ['#ffffff', '#ffd23f', '#ff8a3d']
  },
  {
    id: 'riso',
    name: 'Riso',
    note: 'Bright print with bold outlines',
    paper: '#eceefe',
    dots: ['#5b3df5', '#ff5c7a', '#ffd60a']
  },
  {
    id: 'dusk',
    name: 'Dusk',
    note: 'Plum night with neon accents',
    paper: '#16102a',
    dots: ['#ff4fa3', '#ffe14d', '#4fc6ff']
  }
]

export function SettingsView() {
  const settings = useUi((s) => s.settings)
  const save = useUi((s) => s.saveSettings)
  return (
    <div className="settings">
      <div className="settings-col">
        <h1>Settings</h1>

        <section className="settings-section">
          <h2>Appearance</h2>
          <div className="field">
            <span>Look</span>
            <div className="looks">
              {LOOK_OPTIONS.map((l) => (
                <button
                  key={l.id}
                  className={`look-tile${settings.theme === l.id ? ' on' : ''}`}
                  onClick={() => save({ theme: l.id })}
                  aria-pressed={settings.theme === l.id}
                >
                  <span className="look-swatch" style={{ background: l.paper }}>
                    {l.dots.map((c, i) => (
                      <i key={i} style={{ background: c }} />
                    ))}
                  </span>
                  <strong>{l.name}</strong>
                  <span className="muted">{l.note}</span>
                </button>
              ))}
            </div>
          </div>
          {settings.theme === 'pebbles' && (
            <div className="field">
              <span>Background picture</span>
              <div className="row">
                <span className="muted">{settings.backgroundImage || 'Forest gradient'}</span>
                <button
                  className="btn small"
                  onClick={async () => {
                    const path = await pickFile('Choose a picture from the vault', (p) =>
                      /\.(png|jpe?g|webp|gif|avif)$/i.test(p)
                    )
                    if (path) save({ backgroundImage: path })
                  }}
                >
                  Choose picture
                </button>
                {settings.backgroundImage && (
                  <button className="btn small ghost" onClick={() => save({ backgroundImage: '' })}>
                    Use the gradient
                  </button>
                )}
              </div>
              <small>
                Shown behind the frosted panes, like Pebbles’ pic.png. Put the image anywhere in
                your vault.
              </small>
            </div>
          )}
          {backend.native && (
            <label className="check">
              <input
                type="checkbox"
                checked={settings.minimizeToTray}
                onChange={(e) => save({ minimizeToTray: e.target.checked })}
              />
              Keep running in the tray when the window is closed
            </label>
          )}
        </section>

        <section className="settings-section">
          <h2>GitHub</h2>
          <label className="field">
            <span>Personal access token</span>
            <input
              className="input"
              type="password"
              placeholder="github_pat_…"
              defaultValue={settings.githubToken}
              onBlur={(e) =>
                e.target.value !== settings.githubToken &&
                save({ githubToken: e.target.value.trim() })
              }
            />
            <small>
              Optional for public repositories. Needed for private ones and raises the rate limit. A
              fine-grained token with read access to Issues, Pull requests, Contents and Metadata is
              enough. Stored on this device only.
            </small>
          </label>
        </section>

        <VaultSection />
        <SyncSection settings={settings} />
        {backend.native && <ShareSection />}

        <section className="settings-section">
          <h2>Keyboard</h2>
          <dl className="keys">
            {[
              ['Search everything', 'Ctrl K'],
              ['Open a file', 'Ctrl P'],
              ['New note', 'Ctrl N'],
              ['Write / read a note', 'Ctrl E'],
              ['Close tab', 'Ctrl W'],
              ['Back / forward', 'Alt ← / Alt →'],
              ['Toggle sidebar', 'Ctrl \\'],
              ['Graph', 'Ctrl Shift G'],
              ['Canvas: new card', 'Double-click'],
              ['Canvas: pan', 'Drag empty space, or scroll'],
              ['Canvas: zoom', 'Ctrl + scroll'],
              ['Canvas: select several', 'Shift-drag'],
              ['Canvas: undo / redo', 'Ctrl Z / Ctrl Shift Z'],
              ['Canvas: duplicate', 'Ctrl D']
            ].map(([what, keys]) => (
              <div key={what}>
                <dt>{what}</dt>
                <dd>
                  {keys.split(' ').map((k, i) => (
                    <span key={i} className="kbd">
                      {k}
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  )
}

function VaultSection() {
  const source = useVault((s) => s.source)
  const active = source?.active
  return (
    <section className="settings-section">
      <h2>Vault</h2>
      <p className="muted">
        {active?.kind === 'local'
          ? active.path
          : active?.kind === 'remote'
            ? `Shared from ${active.address}`
            : 'No vault open'}
      </p>
      <p className="muted">
        Everything is plain files: each project is a folder with its overview note, a board
        (Obsidian Kanban format) and a map (Obsidian Canvas format). Open the same folder in
        Obsidian to edit it there.
      </p>
      <div className="row">
        <button
          className="btn"
          onClick={async () => {
            await backend.close()
            await useVault.getState().start()
          }}
        >
          Open another vault
        </button>
        {active?.kind === 'local' && backend.native && (
          <button className="btn ghost" onClick={() => backend.openExternal(active.path)}>
            Show in file manager
          </button>
        )}
      </div>
    </section>
  )
}

function SyncSection({ settings }: { settings: Settings }) {
  const save = useUi((s) => s.saveSettings)
  const sync = useSync()
  const [draft, setDraft] = useState(settings.sync)
  const [vaultId, setVaultIdDraft] = useState('')
  const [testing, setTesting] = useState<string | null>(null)
  const isLocal = useVault((s) => s.source?.active?.kind === 'local')

  // Reading the id creates .shipyard/vault.json, so only once sync is wanted.
  useEffect(() => {
    if (isLocal && draft.mode !== 'off')
      sync
        .getVaultId()
        .then(setVaultIdDraft)
        .catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLocal, draft.mode])

  const fb = draft.firebase ?? { apiKey: '', authDomain: '', projectId: '', appId: '' }
  const setMode = (mode: SyncMode) => setDraft({ ...draft, mode })
  const apply = async () => {
    await save({ sync: draft })
    scheduleSync()
    useUi.getState().toast(draft.mode === 'off' ? 'Sync turned off' : 'Sync settings saved')
  }

  return (
    <section className="settings-section">
      <h2>Sync</h2>
      <p className="muted">
        Sync copies the vault’s files between devices. If you already sync the folder with git,
        Obsidian Sync or Syncthing, leave this off.
      </p>
      <div className="field">
        <span>Sync with</span>
        <div className="segmented">
          <button className={draft.mode === 'off' ? 'on' : ''} onClick={() => setMode('off')}>
            Off
          </button>
          <button className={draft.mode === 'server' ? 'on' : ''} onClick={() => setMode('server')}>
            Shipyard server
          </button>
          <button
            className={draft.mode === 'firebase' ? 'on' : ''}
            onClick={() => setMode('firebase')}
          >
            Firebase
          </button>
        </div>
      </div>

      {draft.mode === 'server' && (
        <>
          <label className="field">
            <span>Server address</span>
            <input
              className="input"
              placeholder="https://sync.example.com"
              value={draft.serverUrl ?? ''}
              onChange={(e) => setDraft({ ...draft, serverUrl: e.target.value })}
            />
            <small>
              Run the server in this repository’s server/ folder (PostgreSQL, optional Redis).
            </small>
          </label>
          <label className="field">
            <span>Access token</span>
            <input
              className="input"
              type="password"
              value={draft.serverToken ?? ''}
              onChange={(e) => setDraft({ ...draft, serverToken: e.target.value })}
            />
            <small>The value of SHIPYARD_TOKEN on the server.</small>
          </label>
        </>
      )}

      {draft.mode === 'firebase' && (
        <>
          {(['apiKey', 'authDomain', 'projectId', 'appId'] as const).map((k) => (
            <label key={k} className="field">
              <span>
                {
                  {
                    apiKey: 'API key',
                    authDomain: 'Auth domain',
                    projectId: 'Project ID',
                    appId: 'App ID'
                  }[k]
                }
              </span>
              <input
                className="input"
                value={fb[k]}
                onChange={(e) =>
                  setDraft({ ...draft, firebase: { ...fb, [k]: e.target.value.trim() } })
                }
              />
            </label>
          ))}
          <small className="muted">
            From Firebase console › Project settings › Your apps. Files are stored in Firestore
            under shipyard_vaults/&lt;vault id&gt;/files. Files over 700 KB are not synced.
          </small>
        </>
      )}

      {draft.mode !== 'off' && (
        <>
          <label className="field">
            <span>Sync every</span>
            <select
              className="select"
              style={{ width: 180 }}
              value={draft.every ?? 5}
              onChange={(e) => setDraft({ ...draft, every: Number(e.target.value) })}
            >
              <option value={0}>Only when I ask</option>
              <option value={1}>Minute</option>
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes</option>
              <option value={60}>Hour</option>
            </select>
          </label>
          {isLocal && (
            <label className="field">
              <span>Vault ID</span>
              <div className="row">
                <input
                  className="input mono"
                  value={vaultId}
                  onChange={(e) => setVaultIdDraft(e.target.value)}
                />
                <button
                  className="icon-btn"
                  title="Copy"
                  onClick={() => navigator.clipboard?.writeText(vaultId)}
                >
                  <Copy size={14} />
                </button>
                <button
                  className="btn small"
                  onClick={async () => {
                    try {
                      await sync.setVaultId(vaultId)
                      useUi.getState().toast('Vault ID saved')
                    } catch (e) {
                      reportError(e)
                    }
                  }}
                >
                  Use this ID
                </button>
              </div>
              <small>
                Devices with the same vault ID sync together. On a second device, open an empty
                folder and paste the first device’s ID here.
              </small>
            </label>
          )}
        </>
      )}

      <div className="row">
        <button className="btn primary" onClick={apply}>
          Save sync settings
        </button>
        {draft.mode !== 'off' && (
          <button
            className="btn"
            onClick={async () => {
              setTesting('Testing…')
              try {
                setTesting(await sync.test(draft))
              } catch (e) {
                setTesting(e instanceof Error ? e.message : String(e))
              }
            }}
          >
            Test connection
          </button>
        )}
        {settings.sync.mode !== 'off' && (
          <button
            className="btn ghost"
            onClick={() => sync.run()}
            disabled={sync.status === 'syncing'}
          >
            <RefreshCw size={14} /> Sync now
          </button>
        )}
      </div>
      {testing && <p className="muted">{testing}</p>}
      {sync.message && settings.sync.mode !== 'off' && (
        <p className={sync.status === 'error' ? 'error-text' : 'muted'}>
          {sync.status === 'error' ? 'Last sync failed: ' : 'Last sync: '}
          {sync.message}
        </p>
      )}
    </section>
  )
}

function ShareSection() {
  const [status, setStatus] = useState<ShareStatus | null>(null)
  const [port, setPort] = useState(7420)
  const [readOnly, setReadOnly] = useState(false)
  useEffect(() => {
    backend.shareStatus().then((s) => {
      setStatus(s)
      setPort(s.port)
      setReadOnly(s.readOnly)
    })
  }, [])
  if (!status) return null
  return (
    <section className="settings-section">
      <h2>Share on your network</h2>
      <p className="muted">
        Let Shipyard on another computer open this vault by IP address. Every change goes straight
        to the files here. Uses plain HTTP with a token: share only on networks you trust or over a
        VPN.
      </p>
      {!status.canShare ? (
        <p className="muted">Only vaults on this computer can be shared.</p>
      ) : status.running ? (
        <>
          <dl className="share-info">
            <dt>Address</dt>
            <dd className="mono">{status.address ?? `this-computer:${status.port}`}</dd>
            <dt>Token</dt>
            <dd className="mono">
              {status.token}{' '}
              <button
                className="icon-btn"
                title="Copy"
                onClick={() => navigator.clipboard?.writeText(status.token)}
              >
                <Copy size={13} />
              </button>
            </dd>
            <dt>Access</dt>
            <dd>{status.readOnly ? 'Read-only' : 'Read and write'}</dd>
          </dl>
          <button className="btn" onClick={async () => setStatus(await backend.shareStop())}>
            Stop sharing
          </button>
        </>
      ) : (
        <>
          <div className="row">
            <label className="field" style={{ width: 120 }}>
              <span>Port</span>
              <input
                className="input"
                type="number"
                value={port}
                onChange={(e) => setPort(Number(e.target.value))}
              />
            </label>
            <label className="check" style={{ alignSelf: 'center' }}>
              <input
                type="checkbox"
                checked={readOnly}
                onChange={(e) => setReadOnly(e.target.checked)}
              />{' '}
              Read-only
            </label>
          </div>
          <button
            className="btn primary"
            onClick={async () => {
              try {
                setStatus(await backend.shareStart({ port, readOnly }))
              } catch (e) {
                reportError(e, 'Could not start sharing')
              }
            }}
          >
            Start sharing
          </button>
          {status.error && <p className="error-text">{status.error}</p>}
        </>
      )}
    </section>
  )
}
