/** The threads panel and the small dialogs used by the agent workflow. */

import * as fs from 'fs'
import {
  ItemView,
  Modal,
  Notice,
  Setting,
  TFile,
  setIcon,
  type App,
  type WorkspaceLeaf
} from 'obsidian'
import type ShipyardPlugin from '../main'
import { PERMISSIONS, type CanvasAccess, type Permission } from '../settings'
import { renderIcon } from './icons'
import { focusNode } from './liveCanvas'
import type { ThreadMeta } from './threads'

export const PANEL_VIEW = 'shipyard-threads'

const GROUPS = [
  { status: ['waiting-user', 'error'], title: 'Your turn', icon: 'message-circle' },
  { status: ['agent-working'], title: 'Agent working', icon: 'loader' },
  { status: ['resolved'], title: 'Resolved', icon: 'check' }
]

export class ThreadsPanel extends ItemView {
  constructor(
    leaf: WorkspaceLeaf,
    private plugin: ShipyardPlugin
  ) {
    super(leaf)
  }
  getViewType() {
    return PANEL_VIEW
  }
  getDisplayText() {
    return 'Agent threads'
  }
  getIcon() {
    return 'messages-square'
  }
  async onOpen() {
    this.render()
  }

  render() {
    const root = this.contentEl
    root.empty()
    root.addClass('sy-panel')
    const active = this.app.workspace.getActiveFile()
    const project = active ? this.plugin.index.projectOf(active.path) : undefined
    const onlyCanvas = active?.extension === 'canvas' ? active.path : ''
    const all = this.plugin.threads.allThreads()
    const threads = onlyCanvas
      ? all.filter((t) => t.canvas === onlyCanvas)
      : project
        ? all.filter(
            (t) =>
              this.plugin.index.projectOf(t.canvas || t.about?.split('#')[0] || t.file.path)
                ?.path === project.path || t.file.path.includes(`/${project.name}/`)
          )
        : all
    const head = root.createDiv({ cls: 'sy-panel-head' })
    head.createDiv({
      cls: 'sy-panel-title',
      text: onlyCanvas
        ? `Threads on ${active!.basename}`
        : project
          ? `Threads in ${project.name}`
          : 'All agent threads'
    })
    const ask = head.createEl('button', {
      cls: 'clickable-icon',
      attr: { 'aria-label': 'Ask an agent' }
    })
    setIcon(ask, 'plus')
    ask.addEventListener('click', () => this.plugin.askAgent())
    if (!threads.length) {
      root.createDiv({
        cls: 'sy-empty',
        text: 'No conversations yet. On a canvas, write a card starting with “comm:” and connect it to what you want to talk about, or use “Ask agent” on a task or project.'
      })
      return
    }
    for (const g of GROUPS) {
      const items = threads.filter((t) => g.status.includes(t.status))
      if (!items.length) continue
      const sec = root.createDiv({ cls: 'sy-panel-group' })
      const h = sec.createDiv({ cls: 'sy-panel-group-title' })
      setIcon(h.createSpan(), g.icon)
      h.createSpan({ text: `${g.title} (${items.length})` })
      for (const t of items) this.item(sec, t)
    }
  }

  private item(parent: HTMLElement, t: ThreadMeta) {
    const agent = this.plugin.threads.agent(t.agent)
    const row = parent.createDiv({ cls: `sy-panel-item sy-status-${t.status}` })
    renderIcon(row.createSpan({ cls: 'sy-logo' }), agent.icon)
    const body = row.createDiv({ cls: 'sy-panel-item-body' })
    body.createDiv({ cls: 'sy-panel-item-title', text: t.title })
    const where = t.canvas
      ? t.canvas
          .split('/')
          .pop()
          ?.replace(/\.canvas$/, '')
      : (t.about?.split('/').pop() ?? '')
    body.createDiv({
      cls: 'sy-panel-item-sub',
      text: `${agent.name} · ${where} · ${t.status === 'error' ? 'failed' : new Date(t.file.stat.mtime).toLocaleString()}`
    })
    row.addEventListener('click', async () => {
      const c = this.app.vault.getAbstractFileByPath(t.canvas)
      if (c instanceof TFile && t.node && (await focusNode(this.app, c, t.node))) return
      await this.app.workspace.getLeaf(false).openFile(t.file)
    })
    const open = row.createEl('button', {
      cls: 'clickable-icon',
      attr: { 'aria-label': 'Open note' }
    })
    setIcon(open, 'file-text')
    open.addEventListener('click', (e) => {
      e.stopPropagation()
      void this.app.workspace.getLeaf('tab').openFile(t.file)
    })
  }
}

/** Asks for a message and an agent. */
export class AskModal extends Modal {
  private text = ''
  private agentId: string

  constructor(
    app: App,
    private plugin: ShipyardPlugin,
    private heading: string,
    private onSubmit: (text: string, agentId: string) => void,
    private initial = ''
  ) {
    super(app)
    this.agentId = plugin.settings.defaultAgent
    this.text = initial
  }

  onOpen() {
    const { contentEl } = this
    this.titleEl.setText(this.heading)
    const ta = contentEl.createEl('textarea', {
      cls: 'sy-ask-input',
      attr: { rows: '6', placeholder: 'What should the agent look at, plan, draw or answer?' }
    })
    ta.value = this.initial
    ta.addEventListener('input', () => (this.text = ta.value))
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        this.submit()
      }
    })
    new Setting(contentEl)
      .setName('Agent')
      .addDropdown((d) => {
        for (const a of this.plugin.settings.agents.filter((x) => x.enabled))
          d.addOption(a.id, a.name)
        d.setValue(this.agentId).onChange((v) => (this.agentId = v))
      })
      .addButton((b) =>
        b
          .setButtonText('Send')
          .setCta()
          .onClick(() => this.submit())
      )
    window.setTimeout(() => ta.focus(), 10)
  }

  private submit() {
    if (!this.text.trim()) return
    this.close()
    this.onSubmit(this.text.trim(), this.agentId)
  }

  onClose() {
    this.contentEl.empty()
  }
}

/** Folder, extra folders and permission for agents on a canvas or project. */
export class AccessModal extends Modal {
  private cfg: CanvasAccess

  constructor(
    app: App,
    private plugin: ShipyardPlugin,
    private path: string
  ) {
    super(app)
    this.cfg = structuredClone(plugin.settings.canvasConfig[path] ?? {})
  }

  onOpen() {
    const s = this.plugin.settings
    const { contentEl } = this
    const name = this.path
      .split('/')
      .pop()
      ?.replace(/\.(canvas|md)$/, '')
    this.titleEl.setText(`Agent access for ${name}`)
    contentEl.addClass('sy-access')
    const project = this.plugin.index.projectOf(this.path)
    contentEl.createEl('p', {
      cls: 'setting-item-description',
      text: `What agents can use when you work with them here. Empty fields use ${project && project.path !== this.path ? `the project “${project.name}” or ` : ''}the plugin defaults.`
    })
    const status = contentEl.createDiv({ cls: 'sy-path-status' })
    const check = () => {
      status.empty()
      const bad = [this.cfg.cwd, ...(this.cfg.dirs ?? [])].filter(
        (p): p is string => !!p && !fs.existsSync(p)
      )
      if (bad.length) status.createDiv({ cls: 'sy-path-bad', text: `Not found: ${bad.join(', ')}` })
    }
    new Setting(contentEl)
      .setName('Code folder')
      .setDesc(
        `Where the agent runs, e.g. your repository. Default: ${project?.code || s.defaultCwd || 'the vault folder'}`
      )
      .addText((t) => {
        t.setPlaceholder('/home/me/code/my-app')
          .setValue(this.cfg.cwd ?? '')
          .onChange((v) => {
            this.cfg.cwd = v.trim() || undefined
            check()
          })
        t.inputEl.addClass('sy-wide-input')
      })
    new Setting(contentEl)
      .setName('Extra folders and repositories')
      .setDesc('One absolute path per line.')
      .addTextArea((t) => {
        t.inputEl.rows = 4
        t.inputEl.addClass('sy-wide-input')
        t.setPlaceholder('/home/me/code/shared-lib')
          .setValue((this.cfg.dirs ?? []).join('\n'))
          .onChange((v) => {
            const dirs = v
              .split('\n')
              .map((x) => x.trim())
              .filter(Boolean)
            this.cfg.dirs = dirs.length ? dirs : undefined
            check()
          })
      })
    new Setting(contentEl)
      .setName("Let agents read this vault's notes")
      .setDesc(`Default: ${s.defaultIncludeVault ? 'on' : 'off'}.`)
      .addDropdown((d) =>
        d
          .addOption('', 'Default')
          .addOption('yes', 'Yes')
          .addOption('no', 'No')
          .setValue(this.cfg.includeVault === undefined ? '' : this.cfg.includeVault ? 'yes' : 'no')
          .onChange((v) => (this.cfg.includeVault = v === '' ? undefined : v === 'yes'))
      )
    const permDesc = contentEl.createDiv()
    const showPerm = () => {
      permDesc.empty()
      const id = this.cfg.permission ?? s.defaultPermission
      const p = PERMISSIONS.find((x) => x.id === id)!
      permDesc.createDiv({
        cls: `sy-perm-desc ${id === 'full' ? 'sy-perm-danger' : ''}`,
        text: `${p.label}: ${p.desc}`
      })
    }
    new Setting(contentEl)
      .setName('Permission')
      .setDesc('What the agent may do in these folders.')
      .addDropdown((d) => {
        d.addOption('', `Default (${PERMISSIONS.find((p) => p.id === s.defaultPermission)?.label})`)
        for (const p of PERMISSIONS) d.addOption(p.id, p.label)
        d.setValue(this.cfg.permission ?? '').onChange((v) => {
          this.cfg.permission = (v || undefined) as Permission | undefined
          showPerm()
        })
      })
    contentEl.appendChild(permDesc)
    showPerm()
    contentEl.appendChild(status)
    check()
    new Setting(contentEl)
      .addButton((b) =>
        b.setButtonText('Use defaults').onClick(async () => {
          delete s.canvasConfig[this.path]
          await this.plugin.saveSettings()
          this.close()
          new Notice('Agents here now use the default access.')
        })
      )
      .addButton((b) =>
        b
          .setButtonText('Save')
          .setCta()
          .onClick(async () => {
            const clean = Object.fromEntries(
              Object.entries(this.cfg).filter(([, v]) => v !== undefined)
            )
            if (Object.keys(clean).length) s.canvasConfig[this.path] = clean
            else delete s.canvasConfig[this.path]
            await this.plugin.saveSettings()
            this.close()
            const a = this.plugin.threads.accessFor(this.path)
            new Notice(
              `Agents here: ${PERMISSIONS.find((p) => p.id === a.permission)?.label.toLowerCase()} in ${a.cwd}${a.dirs.length ? ` (+${a.dirs.length} folder${a.dirs.length > 1 ? 's' : ''})` : ''}`
            )
            this.plugin.onThreadsChanged()
          })
      )
  }

  onClose() {
    this.contentEl.empty()
  }
}
