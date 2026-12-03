import { Modal, Notice, Setting, setIcon } from 'obsidian'
import type ShipyardPlugin from '../main'
import { DOMAINS } from '../domains'
import { excalidrawInstalled } from '../excalidraw/ops'
import { PRESETS } from '../model/colors'
import { createProject, type NewProject } from '../model/newProject'

export class NewProjectModal extends Modal {
  private p: NewProject

  constructor(private plugin: ShipyardPlugin) {
    super(plugin.app)
    this.p = {
      name: '',
      domain: plugin.settings.defaultDomain,
      parent: plugin.settings.projectsFolder,
      diagram: excalidrawInstalled(plugin.app)
    }
  }

  onOpen() {
    this.modalEl.addClass('sy-new-project')
    this.titleEl.setText('New project')
    const { contentEl } = this
    new Setting(contentEl).setName('Name').addText((t) => {
      t.setPlaceholder('Weather station').onChange((v) => (this.p.name = v))
      t.inputEl.addClass('sy-wide-input')
      window.setTimeout(() => t.inputEl.focus(), 10)
      t.inputEl.addEventListener('keydown', (e) => e.key === 'Enter' && void this.create())
    })

    contentEl.createDiv({ cls: 'sy-section-title', text: 'Kind of project' })
    const grid = contentEl.createDiv({ cls: 'sy-domain-grid' })
    const swatches: HTMLElement[] = []
    const draw = () => {
      grid.empty()
      for (const d of DOMAINS) {
        const b = grid.createEl('button', {
          cls: `sy-domain ${this.p.domain === d.id ? 'is-active' : ''}`
        })
        b.style.setProperty('--sy-c', PRESETS.find((x) => x.id === d.color)?.css ?? '')
        setIcon(b.createSpan({ cls: 'sy-domain-icon' }), d.icon)
        b.createSpan({ cls: 'sy-domain-label', text: d.label })
        b.createSpan({ cls: 'sy-domain-desc', text: d.description })
        b.addEventListener('click', () => {
          this.p.domain = d.id
          this.p.color = undefined
          draw()
          drawSwatches()
        })
      }
      lanes.setText(
        `Board columns: ${DOMAINS.find((d) => d.id === this.p.domain)!.lanes.join(' → ')}`
      )
    }
    const lanes = contentEl.createDiv({ cls: 'setting-item-description sy-lanes-preview' })
    contentEl.insertBefore(grid, lanes)

    const colorSetting = new Setting(contentEl).setName('Colour')
    const sw = colorSetting.controlEl.createDiv({ cls: 'sy-swatches' })
    const drawSwatches = () => {
      sw.empty()
      swatches.length = 0
      const current = this.p.color ?? DOMAINS.find((d) => d.id === this.p.domain)!.color
      for (const c of PRESETS) {
        const s = sw.createEl('button', {
          cls: `sy-swatch ${current === c.id ? 'is-active' : ''}`,
          attr: { 'aria-label': c.name }
        })
        s.style.background = c.css
        s.addEventListener('click', () => {
          this.p.color = c.id
          drawSwatches()
        })
        swatches.push(s)
      }
    }
    draw()
    drawSwatches()

    new Setting(contentEl)
      .setName('Folder')
      .setDesc('The project gets its own folder inside this one.')
      .addText((t) => t.setValue(this.p.parent).onChange((v) => (this.p.parent = v.trim())))
    new Setting(contentEl)
      .setName('GitHub repository')
      .setDesc('Optional. owner/repo or a URL; issues and code show in the project.')
      .addText((t) =>
        t.setPlaceholder('owner/repo').onChange((v) => (this.p.github = v.trim() || undefined))
      )
    new Setting(contentEl)
      .setName('Code folder on this computer')
      .setDesc('Optional. Agents run here, and the Code tab reads from it.')
      .addText((t) =>
        t
          .setPlaceholder('/home/me/code/project')
          .onChange((v) => (this.p.code = v.trim() || undefined))
      )
    new Setting(contentEl)
      .setName('Start with a diagram')
      .setDesc(
        excalidrawInstalled(this.app)
          ? 'An Excalidraw diagram drawn for this kind of project.'
          : 'Needs the Excalidraw plugin.'
      )
      .addToggle((t) =>
        t
          .setValue(this.p.diagram)
          .setDisabled(!excalidrawInstalled(this.app))
          .onChange((v) => (this.p.diagram = v))
      )
    new Setting(contentEl).addButton((b) =>
      b
        .setButtonText('Create project')
        .setCta()
        .onClick(() => void this.create())
    )
  }

  private async create() {
    try {
      const made = await createProject(this.app, this.p)
      this.close()
      new Notice(`Created ${this.p.name}`)
      await this.plugin.openProject(made.note.path)
    } catch (e) {
      new Notice((e as Error).message)
    }
  }

  onClose() {
    this.contentEl.empty()
  }
}
