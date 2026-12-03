import { memoryBackend } from './memory'
import { tauriBackend } from './tauri'
import type { Backend } from './types'

const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export const backend: Backend = inTauri ? tauriBackend : memoryBackend()

export * from './types'
