import { useEffect } from 'react'
import { backend } from '@/bridge'
import { Overlays } from '@/components/overlays'
import { OpenVault } from '@/components/OpenVault'
import { Shell } from '@/components/Shell'
import { scheduleSync } from '@/sync/store'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'

function useTheme() {
  const theme = useUi((s) => s.settings.theme)
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const look = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme
      const dark = ['dark', 'blueprint', 'dusk', 'pebbles'].includes(look)
      document.documentElement.dataset.theme = look
      document.documentElement.dataset.mode = dark ? 'dark' : 'light'
    }
    apply()
    media.addEventListener('change', apply)
    return () => media.removeEventListener('change', apply)
  }, [theme])
}

/** Shows the chosen vault picture behind the Pebbles look's frosted glass. */
function useBackgroundPicture(ready: boolean) {
  const theme = useUi((s) => s.settings.theme)
  const picture = useUi((s) => s.settings.backgroundImage)
  useEffect(() => {
    const root = document.documentElement
    if (!ready || theme !== 'pebbles' || !picture) {
      root.style.removeProperty('--pebbles-image')
      return
    }
    let live = true
    backend
      .call<string>({ op: 'readBinary', path: picture })
      .then((b64) => {
        if (!live) return
        const ext = picture.split('.').pop()?.toLowerCase() ?? 'png'
        const mime = ext === 'jpg' ? 'jpeg' : ext === 'svg' ? 'svg+xml' : ext
        root.style.setProperty('--pebbles-image', `url("data:image/${mime};base64,${b64}")`)
      })
      .catch(() => root.style.removeProperty('--pebbles-image'))
    return () => {
      live = false
    }
  }, [ready, theme, picture])
}

/** Keeps the open vault in step with the disk (or the share it came from). */
function useLiveVault(ready: boolean, remote: boolean) {
  useEffect(() => {
    if (!ready) return
    let pending = new Set<string>()
    let timer: ReturnType<typeof setTimeout> | null = null
    const off = backend.onChanged((paths) => {
      paths.forEach((p) => pending.add(p))
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        const list = [...pending]
        pending = new Set()
        useVault.getState().refresh(list)
      }, 250)
    })
    // A shared vault sends no change events: poll it instead.
    const poll = remote ? setInterval(() => useVault.getState().refresh(), 4000) : null
    const onFocus = () => useVault.getState().refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      off()
      if (timer) clearTimeout(timer)
      if (poll) clearInterval(poll)
      window.removeEventListener('focus', onFocus)
    }
  }, [ready, remote])
}

export function App() {
  const status = useVault((s) => s.status)
  const remote = useVault((s) => s.source?.active?.kind === 'remote')
  useTheme()
  useLiveVault(status === 'ready', remote)
  useBackgroundPicture(status === 'ready')

  useEffect(() => {
    useUi
      .getState()
      .loadSettings()
      .then(() => useVault.getState().start())
  }, [])

  useEffect(() => {
    if (status === 'ready') scheduleSync()
  }, [status])

  return (
    <>
      {status === 'ready' ? (
        <Shell />
      ) : status === 'none' || status === 'error' ? (
        <OpenVault />
      ) : (
        <div className="splash" aria-busy>
          <div className="splash-bar" />
        </div>
      )}
      <Overlays />
    </>
  )
}
