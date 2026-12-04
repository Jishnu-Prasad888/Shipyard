import { spawn, type ChildProcess } from 'child_process'
import * as os from 'os'
import * as path from 'path'
import type { AgentDef, Permission } from '../settings'

function fill(arg: string, vars: Record<string, string>): string {
  return arg.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? vars[k] : m))
}

export function splitArgs(s: string): string[] {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

/** PATH with the usual places agent CLIs are installed (Obsidian started from a launcher has a short PATH). */
export function buildPath(extra: string): string {
  const home = os.homedir()
  const sep = process.platform === 'win32' ? ';' : ':'
  const dirs = [
    ...extra.split(/[;:]/).filter(Boolean),
    path.join(home, '.local', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    '/usr/local/bin',
    '/opt/homebrew/bin'
  ].map((d) => d.replace(/^~(?=$|\/)/, home))
  return [...dirs, process.env.PATH ?? ''].join(sep)
}

export function parseOutput(
  output: AgentDef['output'],
  stdout: string
): { reply: string; session?: string; error?: string } {
  const out = stdout.trim()
  if (output !== 'claude-json') return { reply: out }
  const start = out.indexOf('{')
  try {
    const j = JSON.parse(start >= 0 ? out.slice(start) : out)
    const reply = typeof j.result === 'string' ? j.result : ''
    return {
      reply,
      session: j.session_id,
      error: j.is_error ? reply || j.subtype || 'agent error' : undefined
    }
  } catch {
    return { reply: out }
  }
}

export interface RunInput {
  agent: AgentDef
  prompt: string
  systemPrompt: string
  cwd: string
  addDirs?: string[]
  permission?: Permission
  session?: string
  timeoutMs: number
  extraPath: string
  vars: Record<string, string>
  env?: Record<string, string>
}

export interface RunResult {
  ok: boolean
  reply: string
  session?: string
  error?: string
  cancelled?: boolean
}

export interface RunHandle {
  child: ChildProcess
  done: Promise<RunResult>
  cancel(): void
}

export function runAgent(input: RunInput): RunHandle {
  const { agent } = input
  const vars = {
    ...input.vars,
    prompt: input.prompt,
    systemPrompt: input.systemPrompt,
    cwd: input.cwd,
    session: input.session ?? ''
  }
  const rawArgs = splitArgs(agent.args)
  const usesPromptArg = rawArgs.some((a) => a.includes('{prompt}'))
  const args = rawArgs.map((a) => fill(a, vars))
  if (input.session && agent.resumeArgs.trim())
    args.push(...splitArgs(agent.resumeArgs).map((a) => fill(a, vars)))
  if (input.permission)
    args.push(
      ...splitArgs(agent.permissionArgs?.[input.permission] ?? '').map((a) => fill(a, vars))
    )
  if (agent.dirArg) for (const d of input.addDirs ?? []) args.push(agent.dirArg, d)
  const child = spawn(agent.command, args, {
    cwd: input.cwd,
    env: { ...process.env, ...input.env, PATH: buildPath(input.extraPath) },
    shell: process.platform === 'win32',
    windowsHide: true
  })
  let stdout = ''
  let stderr = ''
  let cancelled = false
  child.stdout?.on('data', (b) => (stdout += b.toString()))
  child.stderr?.on('data', (b) => (stderr += b.toString()))
  if (!usesPromptArg) child.stdin?.end(input.prompt)
  else child.stdin?.end()
  const timer = window.setTimeout(() => {
    stderr += `\n[shipyard] timed out after ${Math.round(input.timeoutMs / 60000)} min`
    child.kill('SIGTERM')
  }, input.timeoutMs)
  const done = new Promise<RunResult>((resolve) => {
    child.on('error', (err: NodeJS.ErrnoException) => {
      window.clearTimeout(timer)
      const hint =
        err.code === 'ENOENT'
          ? ` — “${agent.command}” not found. Set an absolute path or Extra PATH in Shipyard settings.`
          : ''
      resolve({ ok: false, reply: '', error: `${err.message}${hint}` })
    })
    child.on('close', (code) => {
      window.clearTimeout(timer)
      if (cancelled)
        return resolve({ ok: false, reply: '', cancelled: true, error: 'Stopped by user' })
      const parsed = parseOutput(agent.output, stdout)
      const ok = code === 0 && !parsed.error && !!parsed.reply
      const error = ok
        ? undefined
        : parsed.error || stderr.trim().slice(-2000) || `exited with code ${code} and no output`
      resolve({ ok, reply: parsed.reply, session: parsed.session, error })
    })
  })
  return {
    child,
    done,
    cancel() {
      cancelled = true
      child.kill('SIGTERM')
    }
  }
}
