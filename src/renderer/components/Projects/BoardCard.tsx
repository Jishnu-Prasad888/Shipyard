import React from 'react'
import { ink } from '../../lib/ink'
import { AlertTriangle, KanbanSquare, MoreHorizontal } from 'lucide-react'

interface BoardCardProps {
  board: any
  stats?: { total: number; done: number; overdue: number }
  onClick: () => void
  onContextMenu?: (e: React.MouseEvent) => void
}

export const BoardCard: React.FC<BoardCardProps> = ({ board, stats, onClick, onContextMenu }) => {
  const color = ink(board.color, '#4f46e5')
  const percent = stats && stats.total ? Math.round((stats.done / stats.total) * 100) : 0

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(event) => event.key === 'Enter' && onClick()}
      onContextMenu={onContextMenu}
      className="card group flex flex-col gap-3 p-4"
      aria-label={`Open board ${board.name}`}
    >
      <div className="flex items-start gap-3">
        <span
          className="w-8 h-8 rounded-md flex items-center justify-center shrink-0"
          style={{ background: `color-mix(in oklab, ${color} 15%, transparent)`, color }}
        >
          <KanbanSquare className="w-4 h-4" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-semibold truncate" title={board.name}>
            {board.name}
          </h3>
          {board.description ? (
            <p className="text-xs line-clamp-1" style={{ color: 'var(--color-muted)' }}>
              {board.description}
            </p>
          ) : (
            <p className="text-xs" style={{ color: 'var(--color-muted)' }}>
              Created{' '}
              {new Date(board.createdAt).toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
                year: 'numeric'
              })}
            </p>
          )}
        </div>
        {onContextMenu && (
          <button
            onClick={(event) => {
              event.stopPropagation()
              onContextMenu(event)
            }}
            className="aero-icon-button p-1 opacity-0 group-hover:opacity-100 focus:opacity-100"
            aria-label={`More actions for ${board.name}`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>
        )}
      </div>
      <div>
        <div
          className="flex items-center justify-between text-xs mb-1.5"
          style={{ color: 'var(--color-muted)' }}
        >
          <span>
            {stats && stats.total
              ? `${stats.total - stats.done} open · ${stats.done} done`
              : 'No tasks yet'}
          </span>
          {stats && stats.overdue > 0 && (
            <span className="flex items-center gap-1" style={{ color: 'var(--color-alert)' }}>
              <AlertTriangle className="w-3 h-3" />
              {stats.overdue} overdue
            </span>
          )}
        </div>
        <div className="progress">
          <span style={{ width: `${percent}%`, background: color }} />
        </div>
      </div>
    </div>
  )
}
