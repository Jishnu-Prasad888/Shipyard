import { Cloud, CloudAlert, CloudOff, RefreshCw } from 'lucide-react'
import { formatDistanceToNow } from 'date-fns'
import { useSync } from '@/sync/store'
import { useUi } from '@/store/ui'

/** Sync state in the rail; click to sync now. Hidden when sync is off. */
export function SyncBadge() {
  const { status, message, lastSync, run } = useSync()
  const mode = useUi((s) => s.settings.sync.mode)
  if (mode === 'off') return null
  const label =
    status === 'syncing'
      ? 'Syncing…'
      : status === 'error'
        ? `Sync failed: ${message}`
        : lastSync
          ? `Synced ${formatDistanceToNow(lastSync)} ago${message ? ` (${message})` : ''}. Click to sync now.`
          : 'Click to sync now'
  return (
    <button
      className={`rail-btn sync-${status}`}
      title={label}
      aria-label={label}
      onClick={() => run()}
    >
      {status === 'syncing' ? (
        <RefreshCw size={17} className="spin" />
      ) : status === 'error' ? (
        <CloudAlert size={18} />
      ) : status === 'off' ? (
        <CloudOff size={18} />
      ) : (
        <Cloud size={18} />
      )}
    </button>
  )
}
