/** Opens the app's dialogs and toasts (rendered by components/Layout/OverlayHost). */
import type { QuickCreateType } from '../components/QuickCreate/QuickCreateModal'
import type { SettingsTab } from '../components/Settings/SettingsModal'

export const OPEN_SETTINGS_EVENT = 'shipyard:open-settings'
export const QUICK_CREATE_EVENT = 'shipyard:quick-create'
export const TOAST_EVENT = 'show-toast'
export const COMMAND_PALETTE_EVENT = 'shipyard:command-palette'
export const SHORTCUTS_HELP_EVENT = 'shipyard:shortcuts-help'

export interface ToastDetail {
  message: string
  onUndo?: () => void
}

/** Opens Settings, optionally on a given tab. */
export const openSettings = (tab?: SettingsTab): void => {
  window.dispatchEvent(
    new CustomEvent<SettingsTab | undefined>(OPEN_SETTINGS_EVENT, { detail: tab })
  )
}

/** Opens Quick Create on a type, or on the type chooser for `null`. */
export const openQuickCreate = (type: QuickCreateType | null): void => {
  window.dispatchEvent(
    new CustomEvent<QuickCreateType | null>(QUICK_CREATE_EVENT, { detail: type })
  )
}

export const showToast = (detail: ToastDetail): void => {
  window.dispatchEvent(new CustomEvent<ToastDetail>(TOAST_EVENT, { detail }))
}

export const openCommandPalette = (): void => {
  window.dispatchEvent(new Event(COMMAND_PALETTE_EVENT))
}

export const openShortcutsHelp = (): void => {
  window.dispatchEvent(new Event(SHORTCUTS_HELP_EVENT))
}
