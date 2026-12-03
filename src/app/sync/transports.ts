import type { RemoteChange, Transport } from './engine'

// ── Shipyard sync server (server/ in this repo) ──

export function serverTransport(
  url: string,
  token: string | undefined,
  vaultId: string
): Transport {
  const base = url.trim().replace(/\/+$/, '')
  const headers = (): Record<string, string> => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  })
  const feed = `${base}/api/v1/vaults/${encodeURIComponent(vaultId)}/changes`
  const check = async (res: Response) => {
    if (res.ok) return res
    let message = `The sync server answered ${res.status}`
    try {
      const body = await res.json()
      if (body?.error) message = body.error
    } catch {
      /* keep status text */
    }
    if (res.status === 401) message = 'The sync server rejected the token. Check it in Settings.'
    throw new Error(message)
  }
  return {
    id: `server:${base}`,
    maxFileSize: 20 * 1024 * 1024,
    async pull(since) {
      const res = await check(
        await fetch(`${feed}?since=${encodeURIComponent(since ?? '0')}`, { headers: headers() })
      )
      const body = (await res.json()) as { changes: RemoteChange[]; cursor: string | number }
      return { changes: body.changes ?? [], cursor: String(body.cursor ?? since ?? '0') }
    },
    async push(changes) {
      await check(
        await fetch(feed, { method: 'POST', headers: headers(), body: JSON.stringify({ changes }) })
      )
    },
    async test() {
      await check(await fetch(`${base}/health`))
      await check(await fetch(`${feed}?since=0&limit=1`, { headers: headers() }))
    }
  }
}

// ── Firebase Firestore ──

export interface FirebaseConfig {
  apiKey: string
  authDomain: string
  projectId: string
  appId: string
}

/** Firestore documents are limited to 1 MiB; leave room for the fields. */
const FIRESTORE_MAX = 700 * 1024
/** Re-read a little before the cursor so writes landing in the same instant are not missed. */
const OVERLAP_MS = 5000

async function docId(path: string) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(path))
  return Array.from(new Uint8Array(buf).slice(0, 20), (b) => b.toString(16).padStart(2, '0')).join(
    ''
  )
}

export async function firebaseTransport(
  config: FirebaseConfig,
  vaultId: string
): Promise<Transport> {
  const { initializeApp, getApps } = await import('firebase/app')
  const fs = await import('firebase/firestore')
  const name = `shipyard-${config.projectId}`
  const app = getApps().find((a) => a.name === name) ?? initializeApp(config, name)
  const db = fs.getFirestore(app)
  const files = fs.collection(db, 'shipyard_vaults', vaultId, 'files')

  return {
    id: `firebase:${config.projectId}`,
    maxFileSize: FIRESTORE_MAX,
    async pull(since) {
      const from = Math.max(0, Number(since ?? 0) - OVERLAP_MS)
      const q = fs.query(
        files,
        fs.where('updatedAt', '>', fs.Timestamp.fromMillis(from)),
        fs.orderBy('updatedAt')
      )
      const snap = await fs.getDocs(q)
      let cursor = Number(since ?? 0)
      const changes: RemoteChange[] = []
      snap.forEach((d) => {
        const v = d.data() as RemoteChange & { updatedAt?: { toMillis(): number } }
        const at = v.updatedAt?.toMillis() ?? 0
        if (at > cursor) cursor = at
        changes.push({
          path: v.path,
          hash: v.hash,
          deleted: !!v.deleted,
          content: v.content,
          encoding: v.encoding
        })
      })
      return { changes, cursor: String(cursor) }
    },
    async push(changes) {
      const batch = fs.writeBatch(db)
      for (const c of changes) {
        batch.set(fs.doc(files, await docId(c.path)), {
          path: c.path,
          hash: c.hash,
          deleted: c.deleted,
          content: c.deleted ? null : (c.content ?? null),
          encoding: c.encoding ?? 'utf8',
          updatedAt: fs.serverTimestamp()
        })
      }
      await batch.commit()
    },
    async test() {
      await fs.getDocs(fs.query(files, fs.limit(1)))
    }
  }
}
