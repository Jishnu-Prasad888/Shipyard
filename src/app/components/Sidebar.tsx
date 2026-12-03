import { useMemo, useState, type MouseEvent } from 'react'
import {
  ChevronRight,
  Columns3,
  FilePlus2,
  FolderPlus,
  Pencil,
  Plus,
  Shapes,
  SquareArrowOutUpRight,
  Trash2
} from 'lucide-react'
import { backend } from '@/bridge'
import {
  createProject,
  deletePath,
  newBoardFile,
  newCanvasFile,
  newFolder,
  newNote,
  openPath,
  openProject,
  renamePath
} from '@/lib/actions'
import { resolveColor } from '@/lib/canvas'
import { basename } from '@/lib/links'
import { projectProgress } from '@/lib/vaultIndex'
import { useUi } from '@/store/ui'
import { useVault } from '@/store/vault'
import { FileIcon, fileKind } from './FileIcon'
import { showMenu } from './overlays'

export const DRAG_PATH = 'application/x-shipyard-path'

interface TreeNode {
  path: string
  name: string
  dir: boolean
  children: TreeNode[]
}

function buildTree(paths: { path: string; kind: string }[]): TreeNode[] {
  const root: TreeNode = { path: '', name: '', dir: true, children: [] }
  const dirs = new Map<string, TreeNode>([['', root]])
  for (const e of paths) {
    const parent = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : ''
    const node: TreeNode = {
      path: e.path,
      name: basename(e.path),
      dir: e.kind === 'dir',
      children: []
    }
    if (node.dir) dirs.set(e.path, node)
    ;(dirs.get(parent) ?? root).children.push(node)
  }
  const sort = (n: TreeNode) => {
    n.children.sort((a, b) =>
      a.dir === b.dir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.dir ? -1 : 1
    )
    n.children.forEach(sort)
  }
  sort(root)
  return root.children
}

const OPEN_KEY = 'shipyard.openFolders'
function loadOpen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]'))
  } catch {
    return new Set()
  }
}

export function Sidebar() {
  const entries = useVault((s) => s.entries)
  const index = useVault((s) => s.index)
  const source = useVault((s) => s.source)
  const current = useUi((s) => s.current())
  const [open, setOpen] = useState(loadOpen)
  const tree = useMemo(() => buildTree(entries), [entries])
  const projectFolders = useMemo(
    () => new Map(index.projects.map((p) => [p.folder, p])),
    [index.projects]
  )
  const activePath = current.kind === 'file' || current.kind === 'project' ? current.path : null

  const toggle = (path: string) => {
    const next = new Set(open)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setOpen(next)
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...next]))
    } catch {
      /* storage may be unavailable */
    }
  }

  const folderMenu = (e: MouseEvent, folder: string) =>
    showMenu(e, [
      { label: 'New note', icon: <FilePlus2 size={14} />, run: () => newNote(folder) },
      { label: 'New board', icon: <Columns3 size={14} />, run: () => newBoardFile(folder) },
      { label: 'New canvas', icon: <Shapes size={14} />, run: () => newCanvasFile(folder) },
      { label: 'New folder', icon: <FolderPlus size={14} />, run: () => newFolder(folder) },
      { label: 'New project inside', icon: <Plus size={14} />, run: () => createProject(folder) },
      ...(folder
        ? [
            {
              label: 'Rename',
              icon: <Pencil size={14} />,
              run: () => renamePath(folder),
              divider: true
            },
            {
              label: 'Delete',
              icon: <Trash2 size={14} />,
              danger: true,
              run: () => deletePath(folder)
            }
          ]
        : [])
    ])

  const fileMenu = (e: MouseEvent, path: string) =>
    showMenu(e, [
      {
        label: 'Open in new tab',
        icon: <SquareArrowOutUpRight size={14} />,
        run: () => openPath(path, { newTab: true })
      },
      { label: 'Rename', icon: <Pencil size={14} />, run: () => renamePath(path), divider: true },
      { label: 'Delete', icon: <Trash2 size={14} />, danger: true, run: () => deletePath(path) }
    ])

  const renderNode = (node: TreeNode, depth: number) => {
    const project = node.dir ? projectFolders.get(node.path) : undefined
    if (node.dir) {
      const isOpen = open.has(node.path)
      return (
        <li key={node.path}>
          <button
            className="tree-row"
            style={{ paddingLeft: 8 + depth * 14 }}
            onClick={() => toggle(node.path)}
            onContextMenu={(e) => (project ? fileMenu(e, project.path) : folderMenu(e, node.path))}
            aria-expanded={isOpen}
          >
            <ChevronRight size={13} className={isOpen ? 'chev open' : 'chev'} />
            {project ? (
              <span
                className="dot"
                style={{ background: resolveColor(project.color) ?? 'var(--hull)' }}
              />
            ) : (
              <FileIcon kind="dir" open={isOpen} />
            )}
            <span className="tree-name">{node.name}</span>
          </button>
          {isOpen && <ul>{node.children.map((c) => renderNode(c, depth + 1))}</ul>}
        </li>
      )
    }
    const kind = fileKind(node.path, index.boards.has(node.path))
    const isProjectHub = index.projects.some((p) => p.path === node.path)
    return (
      <li key={node.path}>
        <button
          className={`tree-row${activePath === node.path ? ' active' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 + 17 }}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_PATH, node.path)
            e.dataTransfer.effectAllowed = 'copyLink'
          }}
          onClick={(e) =>
            useUi
              .getState()
              .open({ kind: 'file', path: node.path }, { newTab: e.ctrlKey || e.metaKey })
          }
          onAuxClick={(e) =>
            e.button === 1 &&
            useUi.getState().open({ kind: 'file', path: node.path }, { newTab: true })
          }
          onContextMenu={(e) => fileMenu(e, node.path)}
          title={node.path}
        >
          <FileIcon kind={kind} />
          <span className="tree-name">
            {isProjectHub
              ? 'Overview'
              : kind === 'note' || kind === 'board' || kind === 'canvas'
                ? node.name.replace(/\.(md|canvas)$/, '')
                : node.name}
          </span>
        </button>
      </li>
    )
  }

  const label = source?.active?.label ?? 'Vault'

  return (
    <aside className="sidebar" aria-label="Vault">
      <div className="sidebar-head">
        <button
          className="vault-name"
          title={source?.active?.kind === 'local' ? source.active.path : source?.active?.address}
          onClick={(e) =>
            showMenu(e, [
              {
                label: 'Open another vault…',
                run: async () => {
                  await backend.close()
                  await useVault.getState().start()
                }
              },
              ...(source?.active?.kind === 'local'
                ? [
                    {
                      label: 'Show in file manager',
                      run: () => backend.openExternal((source.active as { path: string }).path)
                    }
                  ]
                : [])
            ])
          }
        >
          {label}
        </button>
      </div>

      <div className="sidebar-scroll">
        <section className="side-section">
          <header>
            <h3>Projects</h3>
            <button className="icon-btn" title="New project" onClick={() => createProject()}>
              <Plus size={15} />
            </button>
          </header>
          {index.projects.length === 0 ? (
            <p className="side-empty">
              A project is a folder with a board and a map.{' '}
              <button className="link-btn" onClick={() => createProject()}>
                Create one
              </button>
            </p>
          ) : (
            <ul className="project-list">
              {index.projects.map((p) => {
                const { done, total } = projectProgress(index, p)
                const active = current.kind === 'project' && current.path === p.path
                return (
                  <li key={p.path}>
                    <button
                      className={`project-row${active ? ' active' : ''}`}
                      onClick={(e) => openProject(p.path, 'map', e.ctrlKey || e.metaKey)}
                      onContextMenu={(e) => fileMenu(e, p.path)}
                    >
                      <span
                        className="dot"
                        style={{ background: resolveColor(p.color) ?? 'var(--hull)' }}
                      />
                      <span className="tree-name">{p.name}</span>
                      {total > 0 && (
                        <span className="project-count">
                          {done}/{total}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        <section
          className="side-section"
          onContextMenu={(e) => e.target === e.currentTarget && folderMenu(e, '')}
        >
          <header>
            <h3>Files</h3>
            <span>
              <button className="icon-btn" title="New note" onClick={() => newNote('')}>
                <FilePlus2 size={15} />
              </button>
              <button className="icon-btn" title="New folder" onClick={() => newFolder('')}>
                <FolderPlus size={15} />
              </button>
            </span>
          </header>
          <ul
            className="tree"
            onContextMenu={(e) => e.target === e.currentTarget && folderMenu(e, '')}
          >
            {tree.map((n) => renderNode(n, 0))}
          </ul>
        </section>
      </div>
    </aside>
  )
}
