/** A one-line text prompt (Electron has no window.prompt). */

import { Modal, Setting, type App } from 'obsidian'

export function promptText(
  app: App,
  title: string,
  opts: { placeholder?: string; value?: string; cta?: string } = {}
): Promise<string | null> {
  return new Promise((resolve) => {
    let done = false
    const m = new (class extends Modal {
      onOpen() {
        this.titleEl.setText(title)
        let value = opts.value ?? ''
        const finish = (v: string | null) => {
          done = true
          resolve(v)
          this.close()
        }
        new Setting(this.contentEl)
          .addText((t) => {
            t.setPlaceholder(opts.placeholder ?? '')
              .setValue(value)
              .onChange((v) => (value = v))
            t.inputEl.addClass('sy-wide-input')
            t.inputEl.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' && value.trim()) {
                e.preventDefault()
                finish(value.trim())
              }
            })
            window.setTimeout(() => t.inputEl.focus(), 10)
          })
          .addButton((b) =>
            b
              .setButtonText(opts.cta ?? 'Add')
              .setCta()
              .onClick(() => value.trim() && finish(value.trim()))
          )
      }
      onClose() {
        this.contentEl.empty()
        if (!done) resolve(null)
      }
    })(app)
    m.open()
  })
}
