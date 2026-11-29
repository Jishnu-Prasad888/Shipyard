/** Loads everything in the open folder that overviews and search need. */
import { parseTask } from './data'
import type { DashboardData } from './dashboard'

export const loadWorkspaceData = async (): Promise<DashboardData> => {
  const [workspaces, projects, boards, columns, tasks, subtasks] = await Promise.all([
    window.electron.db.findAll('workspaces'),
    window.electron.db.findAll('projects'),
    window.electron.db.findAll('boards'),
    window.electron.db.findAll('columns'),
    window.electron.db.findAll('tasks'),
    window.electron.db.findAll('subtasks')
  ])
  return {
    workspaces: workspaces || [],
    projects: projects || [],
    boards: boards || [],
    columns: columns || [],
    tasks: (tasks || []).map(parseTask),
    // Stored values may be booleans, 1/0 or '1'/'0'.
    subtasks: (subtasks || []).map((subtask: { taskId: unknown; completed: unknown }) => ({
      taskId: String(subtask.taskId),
      completed: subtask.completed === true || subtask.completed === 1 || subtask.completed === '1'
    }))
  }
}
