import { FuzzySuggestModal } from 'obsidian'
import type ShipyardPlugin from '../main'
import type { Project } from '../model/projects'

export class ProjectSuggest extends FuzzySuggestModal<Project> {
  constructor(
    private plugin: ShipyardPlugin,
    private onPick: (p: Project) => void
  ) {
    super(plugin.app)
    this.setPlaceholder('Choose a project')
  }
  getItems() {
    return this.plugin.index.projects()
  }
  getItemText(p: Project) {
    return p.name
  }
  onChooseItem(p: Project) {
    this.onPick(p)
  }
}
