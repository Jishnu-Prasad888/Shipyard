import {
  Columns3,
  FileCode2,
  FileImage,
  FileText,
  File,
  Folder,
  FolderOpen,
  Shapes,
  FileType2
} from 'lucide-react'
import { extname } from '@/lib/links'

export const CODE_EXT = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'json',
  'rs',
  'go',
  'py',
  'rb',
  'java',
  'kt',
  'swift',
  'c',
  'h',
  'cpp',
  'hpp',
  'cs',
  'php',
  'sh',
  'bash',
  'zsh',
  'yaml',
  'yml',
  'toml',
  'ini',
  'css',
  'scss',
  'html',
  'xml',
  'sql',
  'lua',
  'dart',
  'vue',
  'svelte',
  'txt',
  'csv',
  'env',
  'dockerfile',
  'graphql',
  'proto',
  'r',
  'scala',
  'zig',
  'ex',
  'exs',
  'erl',
  'hs',
  'ml',
  'clj',
  'tf',
  'gradle',
  'lock',
  'conf',
  'cfg',
  'log'
])
export const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'])

export type FileKind = 'note' | 'board' | 'canvas' | 'code' | 'image' | 'pdf' | 'other'

export function fileKind(path: string, isBoard = false): FileKind {
  const ext = extname(path)
  if (ext === 'md') return isBoard ? 'board' : 'note'
  if (ext === 'canvas') return 'canvas'
  if (IMAGE_EXT.has(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  if (CODE_EXT.has(ext) || !ext) return 'code'
  return 'other'
}

export function FileIcon({
  kind,
  open,
  size = 15
}: {
  kind: FileKind | 'dir'
  open?: boolean
  size?: number
}) {
  const props = { size, strokeWidth: 1.75 }
  switch (kind) {
    case 'dir':
      return open ? <FolderOpen {...props} /> : <Folder {...props} />
    case 'board':
      return <Columns3 {...props} />
    case 'canvas':
      return <Shapes {...props} />
    case 'note':
      return <FileText {...props} />
    case 'code':
      return <FileCode2 {...props} />
    case 'image':
      return <FileImage {...props} />
    case 'pdf':
      return <FileType2 {...props} />
    default:
      return <File {...props} />
  }
}
