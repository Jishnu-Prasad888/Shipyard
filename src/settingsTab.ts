import { Notice, PluginSettingTab, Setting, type App } from 'obsidian'
import { AccessModal } from './agent/ui'
import { DOMAINS } from './domains'
import type ShipyardPlugin from './main'
import {
  PERMISSIONS,
  emptyPermissionArgs,
  randomToken,
  type AgentDef,
  type Permission
} from './settings'

export class ShipyardSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: ShipyardPlugin
  ) {
    super(app, plugin)
  }

  display() {
    const { containerEl } = this
    const s = this.plugin.settings
    const save = () => this.plugin.saveSettings()
    containerEl.empty()

    new Setting(containerEl).setName('Projects').setHeading()
    new Setting(containerEl)
      .setName('Projects folder')
      .setDesc('New projects get a folder in here.')
      .addText((t) =>
        t.setValue(s.projectsFolder).onChange(async (v) => {
          s.projectsFolder = v.trim()
          await save()
        })
      )
    new Setting(containerEl).setName('Default kind of project').addDropdown((d) => {
      for (const x of DOMAINS) d.addOption(x.id, x.label)
      d.setValue(s.defaultDomain).onChange(async (v) => {
        s.defaultDomain = v
        await save()
      })
    })
    new Setting(containerEl)
      .setName('Open boards as')
      .setDesc(
        'Boards are Kanban-plugin Markdown files. “Automatic” uses Shipyard’s board unless the Kanban plugin is on.'
      )
      .addDropdown((d) =>
        d
          .addOption('auto', 'Automatic')
          .addOption('always', 'Shipyard board')
          .addOption('never', 'Markdown or the Kanban plugin')
          .setValue(s.boardView)
          .onChange(async (v) => {
            s.boardView = v as typeof s.boardView
            await save()
          })
      )
    new Setting(containerEl)
      .setName('GitHub token')
      .setDesc(
        'Optional. For private repositories and a higher rate limit. Stored in this vault’s plugin data.'
      )
      .addText((t) => {
        t.inputEl.type = 'password'
        t.setValue(s.githubToken).onChange(async (v) => {
          s.githubToken = v.trim()
          await save()
        })
      })

    new Setting(containerEl).setName('Conversations with agents').setHeading()
    new Setting(containerEl)
      .setName('Default agent')
      .setDesc('Used by plain “comm:” cards. Pick another per card with “comm@codex:”.')
      .addDropdown((d) => {
        for (const a of s.agents) d.addOption(a.id, a.name)
        d.setValue(s.defaultAgent).onChange(async (v) => {
          s.defaultAgent = v
          await save()
        })
      })
    new Setting(containerEl).setName('Your name in threads').addText((t) =>
      t.setValue(s.userName).onChange(async (v) => {
        s.userName = v || 'You'
        await save()
      })
    )
    new Setting(containerEl)
      .setName('Conversation style on maps')
      .setDesc(
        'In the card: short replies right inside your comm: card. Thread note: the card becomes a note with longer replies.'
      )
      .addDropdown((d) =>
        d
          .addOption('card', 'Chat in the card')
          .addOption('note', 'Thread note')
          .setValue(s.chatMode)
          .onChange(async (v) => {
            s.chatMode = v as typeof s.chatMode
            await save()
            this.plugin.decorator.refreshAll(true)
          })
      )
    new Setting(containerEl)
      .setName('How comm: cards are sent')
      .setDesc(
        'Send button: press ✉ or Ctrl/Cmd+Enter. Connecting sends: drawing an edge from the card sends it.'
      )
      .addDropdown((d) =>
        d
          .addOption('button', 'Send button (✉)')
          .addOption('connect', 'Connecting sends')
          .setValue(s.sendMode)
          .onChange(async (v) => {
            s.sendMode = v as typeof s.sendMode
            await save()
            this.plugin.decorator.refreshAll(true)
          })
      )
    new Setting(containerEl).setName('Conversation cards on maps').addDropdown((d) =>
      d
        .addOption('none', 'Show all')
        .addOption('resolved', 'Hide resolved')
        .addOption('all', 'Hide all')
        .setValue(s.hideThreads)
        .onChange(async (v) => this.plugin.setHideThreads(v as typeof s.hideThreads))
    )
    const folder = (
      name: string,
      key: 'threadsFolder' | 'decisionsFolder' | 'notesFolder',
      fallback: string,
      desc?: string
    ) =>
      new Setting(containerEl)
        .setName(name)
        .setDesc(desc ?? '')
        .addText((t) =>
          t.setValue(s[key]).onChange(async (v) => {
            s[key] = v.trim() || fallback
            await save()
          })
        )
    folder('Threads folder', 'threadsFolder', 'Shipyard/Threads')
    folder(
      'Decisions folder',
      'decisionsFolder',
      'Shipyard/Decisions',
      'Used when a decision is not about a project (project decisions go in the project folder).'
    )
    folder('Agent notes folder', 'notesFolder', 'Shipyard/Notes')

    new Setting(containerEl).setName('Looks').setHeading()
    new Setting(containerEl)
      .setName('Semantic colours')
      .setDesc(
        'Colour canvas cards that start with plan:, todo:, idea:, risk:, decision:… and edges labelled blocks, depends on, then, implements, powers, calls…'
      )
      .addToggle((t) =>
        t.setValue(s.autoColor).onChange(async (v) => {
          s.autoColor = v
          await save()
        })
      )
    new Setting(containerEl)
      .setName('Badges on canvas cards')
      .setDesc(
        'Agent and thread status, kind icons, and task chips (column, due date, tags) on tasks placed on maps.'
      )
      .addToggle((t) =>
        t.setValue(s.decorate).onChange(async (v) => {
          s.decorate = v
          await save()
          this.plugin.decorator.refreshAll(true)
        })
      )

    new Setting(containerEl).setName('What agents can use').setHeading()
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Defaults. A project’s code folder overrides the folder; set more per project or map with the folder-gear button.'
    })
    new Setting(containerEl)
      .setName('Default folder')
      .setDesc('Absolute path agents run in. Empty = the vault folder.')
      .addText((t) =>
        t
          .setPlaceholder('/home/me/code')
          .setValue(s.defaultCwd)
          .onChange(async (v) => {
            s.defaultCwd = v.trim()
            await save()
          })
      )
    new Setting(containerEl).setName("Let agents read the vault's notes").addToggle((t) =>
      t.setValue(s.defaultIncludeVault).onChange(async (v) => {
        s.defaultIncludeVault = v
        await save()
      })
    )
    new Setting(containerEl)
      .setName('Default permission')
      .setDesc(PERMISSIONS.map((p) => `${p.label}: ${p.desc}`).join('  ·  '))
      .addDropdown((d) => {
        for (const p of PERMISSIONS) d.addOption(p.id, p.label)
        d.setValue(s.defaultPermission).onChange(async (v) => {
          s.defaultPermission = v as Permission
          await save()
        })
      })
    const configured = Object.keys(s.canvasConfig)
    if (configured.length) {
      new Setting(containerEl).setName('Maps and projects with their own access').setHeading()
      for (const path of configured) {
        const a = this.plugin.threads.accessFor(path)
        const perm = PERMISSIONS.find((p) => p.id === a.permission)?.label ?? a.permission
        new Setting(containerEl)
          .setName(path)
          .setDesc(
            `${perm} · ${a.cwd}${a.dirs.length ? ` · +${a.dirs.join(', ')}` : ''}${a.missing.length ? ` · ⚠ not found: ${a.missing.join(', ')}` : ''}`
          )
          .addExtraButton((b) =>
            b
              .setIcon('pencil')
              .setTooltip('Edit')
              .onClick(() => {
                const m = new AccessModal(this.app, this.plugin, path)
                m.onClose = () => {
                  m.contentEl.empty()
                  this.display()
                }
                m.open()
              })
          )
          .addExtraButton((b) =>
            b
              .setIcon('trash')
              .setTooltip('Use defaults')
              .onClick(async () => {
                delete s.canvasConfig[path]
                await save()
                this.display()
              })
          )
      }
    }

    new Setting(containerEl).setName('Running agents').setHeading()
    new Setting(containerEl).setName('Timeout (minutes)').addText((t) =>
      t.setValue(String(s.timeoutMinutes)).onChange(async (v) => {
        s.timeoutMinutes = Math.max(1, Number(v) || 15)
        await save()
      })
    )
    new Setting(containerEl)
      .setName('Extra PATH entries')
      .setDesc(
        'Folders to search for agent programs. ~/.local/bin, /usr/local/bin, /opt/homebrew/bin, ~/.bun/bin and ~/.npm-global/bin are always added.'
      )
      .addText((t) =>
        t.setValue(s.extraPath).onChange(async (v) => {
          s.extraPath = v.trim()
          await save()
        })
      )
    new Setting(containerEl)
      .setName('Context size')
      .setDesc('Most characters of each connected note sent to the agent.')
      .addText((t) =>
        t.setValue(String(s.maxContextChars)).onChange(async (v) => {
          s.maxContextChars = Math.max(500, Number(v) || 6000)
          await save()
        })
      )

    new Setting(containerEl).setName('Shipyard tools for agents (MCP)').setHeading()
    new Setting(containerEl)
      .setName('Local MCP server')
      .setDesc(
        'Lets agents read and change maps, boards, tasks, notes and diagrams while Obsidian is open. Listens on 127.0.0.1 only and needs the token.'
      )
      .addToggle((t) =>
        t.setValue(s.mcpEnabled).onChange(async (v) => {
          s.mcpEnabled = v
          await save()
          await this.plugin.restartServer()
        })
      )
    new Setting(containerEl)
      .setName('Port')
      .addText((t) =>
        t.setValue(String(s.mcpPort)).onChange(async (v) => {
          s.mcpPort = Number(v) || 27183
          await save()
        })
      )
      .addButton((b) =>
        b.setButtonText('Restart').onClick(async () => {
          await this.plugin.restartServer()
          new Notice(
            this.plugin.server?.running
              ? `Shipyard MCP on port ${s.mcpPort}`
              : `Port ${s.mcpPort} is busy`
          )
        })
      )
    new Setting(containerEl)
      .setName('Use from your own terminal sessions')
      .setDesc(
        'Copies a `claude mcp add …` command so agents you start yourself can use Shipyard too.'
      )
      .addButton((b) =>
        b.setButtonText('Copy setup command').onClick(() => this.plugin.copyMcpSetup())
      )
      .addButton((b) =>
        b
          .setButtonText('New token')
          .setWarning()
          .onClick(async () => {
            s.mcpToken = randomToken()
            await save()
            await this.plugin.restartServer()
            new Notice('New token made. Run the setup command again in your terminals.')
          })
      )

    new Setting(containerEl).setName('Agents').setHeading()
    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: 'Each agent is a command-line program. One argument per line (no shell quoting). Placeholders: {prompt} {systemPrompt} {mcpConfig} {mcpUrl} {mcpToken} {cwd} {thread} {canvas}. Without {prompt}, the prompt goes on stdin.'
    })
    s.agents.forEach((a, i) => this.agentBlock(containerEl, a, i))
    new Setting(containerEl).addButton((b) =>
      b.setButtonText('Add agent').onClick(async () => {
        s.agents.push({
          id: `agent${s.agents.length + 1}`,
          name: 'My agent',
          enabled: true,
          command: '',
          args: '{prompt}',
          resumeArgs: '',
          output: 'text',
          icon: 'bot',
          emoji: '💬',
          color: '',
          dirArg: '',
          permissionArgs: emptyPermissionArgs()
        })
        await save()
        this.display()
      })
    )
  }

  private agentBlock(containerEl: HTMLElement, a: AgentDef, idx: number) {
    const s = this.plugin.settings
    const save = () => this.plugin.saveSettings()
    const box = containerEl.createDiv({ cls: 'sy-settings-agent' })
    new Setting(box)
      .setName(a.name)
      .setDesc(`id: ${a.id} — use “comm@${a.id}:”`)
      .addToggle((t) =>
        t
          .setTooltip('Enabled')
          .setValue(a.enabled)
          .onChange(async (v) => {
            a.enabled = v
            await save()
          })
      )
      .addExtraButton((b) =>
        b
          .setIcon('trash')
          .setTooltip('Remove')
          .onClick(async () => {
            s.agents.splice(idx, 1)
            await save()
            this.display()
          })
      )
    new Setting(box)
      .setName('Id and name')
      .addText((t) =>
        t.setValue(a.id).onChange(async (v) => {
          a.id = v.trim().toLowerCase()
          await save()
        })
      )
      .addText((t) =>
        t.setValue(a.name).onChange(async (v) => {
          a.name = v
          await save()
        })
      )
    new Setting(box).setName('Command').addText((t) =>
      t.setValue(a.command).onChange(async (v) => {
        a.command = v.trim()
        await save()
      })
    )
    const area = (
      name: string,
      desc: string,
      get: () => string,
      set: (v: string) => void,
      rows = 3
    ) =>
      new Setting(box)
        .setName(name)
        .setDesc(desc)
        .addTextArea((t) => {
          t.inputEl.rows = rows
          t.setValue(get()).onChange(async (v) => {
            set(v)
            await save()
          })
        })
    area(
      'Arguments',
      '',
      () => a.args,
      (v) => (a.args = v),
      5
    )
    area(
      'Resume arguments',
      'Added when the conversation has a session id ({session}).',
      () => a.resumeArgs,
      (v) => (a.resumeArgs = v),
      2
    )
    new Setting(box).setName('Output').addDropdown((d) =>
      d
        .addOption('text', 'Plain text')
        .addOption('claude-json', 'Claude Code JSON (keeps session)')
        .setValue(a.output)
        .onChange(async (v) => {
          a.output = v as AgentDef['output']
          await save()
        })
    )
    const dup = s.agents.some((o) => o !== a && o.emoji && o.emoji.trim() === a.emoji.trim())
    new Setting(box)
      .setName('Reply emoji')
      .setDesc(
        dup
          ? '⚠ Another agent uses this emoji too, so replies would be ambiguous.'
          : `Replies in comm: cards look like “${a.emoji || '@' + a.id}: …”.`
      )
      .addText((t) =>
        t.setValue(a.emoji).onChange(async (v) => {
          a.emoji = v.trim()
          await save()
        })
      )
    new Setting(box)
      .setName('Extra-folder flag')
      .setDesc('Passed once per allowed folder, e.g. --add-dir.')
      .addText((t) =>
        t.setValue(a.dirArg).onChange(async (v) => {
          a.dirArg = v.trim()
          await save()
        })
      )
    for (const p of PERMISSIONS)
      area(
        `Arguments for “${p.label}”`,
        '',
        () => a.permissionArgs[p.id] ?? '',
        (v) => (a.permissionArgs[p.id] = v),
        2
      )
    new Setting(box)
      .setName('Icon and colour')
      .addText((t) =>
        t
          .setPlaceholder('claude | bot | <svg…>')
          .setValue(a.icon)
          .onChange(async (v) => {
            a.icon = v.trim()
            await save()
          })
      )
      .addDropdown((d) => {
        const colors: Record<string, string> = {
          '': 'Default',
          '1': 'Red',
          '2': 'Orange',
          '3': 'Yellow',
          '4': 'Green',
          '5': 'Cyan',
          '6': 'Purple'
        }
        for (const [k, v] of Object.entries(colors)) d.addOption(k, v)
        if (!(a.color in colors)) d.addOption(a.color, a.color)
        d.setValue(a.color).onChange(async (v) => {
          a.color = v
          await save()
        })
      })
  }
}
