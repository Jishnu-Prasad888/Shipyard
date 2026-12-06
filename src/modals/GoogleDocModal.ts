/**
 * Google Docs, Sheets and Slides: link one to a project, or import its text
 * as a Markdown note (works for documents shared as “anyone with the link”).
 */

import { Modal, Notice, Setting, normalizePath, requestUrl } from 'obsidian'
import type ShipyardPlugin from '../main'
import { csvToMarkdown, exportUrl, googleKindLabel, parseGoogleDoc } from '../model/gdocs'
import type { Project } from '../model/projects'
import { iso } from '../model/dates'

export class GoogleDocModal extends Modal {
  private url = ''
  private title = ''

  constructor(
    private plugin: ShipyardPlugin,
    private project?: Project
  ) {
    super(plugin.app)
  }

  onOpen() {
    this.titleEl.setText('Google Doc, Sheet or Slides')
    const { contentEl } = this
    contentEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Paste a link. “Link” keeps it in the project’s links; “Import” saves its text as a note you can search, link and give to agents. Import needs the file to be shared with anyone who has the link.'
    })
    new Setting(contentEl).setName('Link').addText((t) => {
      t.setPlaceholder('https://docs.google.com/document/d/…').onChange(
        (v) => (this.url = v.trim())
      )
      t.inputEl.addClass('sy-wide-input')
      window.setTimeout(() => t.inputEl.focus(), 10)
    })
    new Setting(contentEl)
      .setName('Title')
      .setDesc('Optional.')
      .addText((t) => t.onChange((v) => (this.title = v.trim())))
    new Setting(contentEl)
      .addButton((b) =>
        b
          .setButtonText('Link to project')
          .setDisabled(!this.project)
          .onClick(() => void this.link())
      )
      .addButton((b) =>
        b
          .setButtonText('Import as note')
          .setCta()
          .onClick(() => void this.import())
      )
  }

  private ref() {
    const r = parseGoogleDoc(this.url)
    if (!r) new Notice('That is not a Google Docs, Sheets or Slides link.')
    return r
  }

  private async link() {
    const r = this.ref()
    if (!r || !this.project) return
    await this.app.fileManager.processFrontMatter(this.project.file, (fm) => {
      const links = Array.isArray(fm.links) ? fm.links : []
      links.push({ title: this.title || googleKindLabel[r.kind], url: r.url })
      fm.links = links
    })
    new Notice('Linked.')
    this.close()
  }

  private async import() {
    const r = this.ref()
    if (!r) return
    const url = exportUrl(r)
    if (!url) return
    let text: string
    try {
      const res = await requestUrl({ url, throw: false })
      if (res.status !== 200 || /<html/i.test(res.text.slice(0, 200))) throw new Error('not shared')
      text = r.kind === 'spreadsheets' ? csvToMarkdown(res.text) : res.text
    } catch {
      new Notice(
        'Could not read it. Share it as “Anyone with the link can view”, or use “Link to project”.',
        8000
      )
      return
    }
    const firstHeading = /^#\s+(.+)$/m.exec(text)?.[1]
    const name = (this.title || firstHeading || googleKindLabel[r.kind])
      .replace(/[\\/:*?"<>|#^[\]]/g, '')
      .slice(0, 80)
      .trim()
    const folder = this.project?.folder
      ? `${this.project.folder}/Docs`
      : this.plugin.settings.notesFolder
    await this.plugin.threads.ensureFolder(folder)
    let path = normalizePath(`${folder}/${name}.md`)
    for (let i = 2; this.app.vault.getAbstractFileByPath(path); i++)
      path = normalizePath(`${folder}/${name} ${i}.md`)
    const md = `---\nsource: ${r.url}\nimported: ${iso(new Date())}\n---\n${text}\n`
    const f = await this.app.vault.create(path, md)
    this.close()
    await this.app.workspace.getLeaf('tab').openFile(f)
  }

  onClose() {
    this.contentEl.empty()
  }
}
