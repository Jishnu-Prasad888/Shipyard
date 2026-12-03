import type { View } from '@/store/ui'
import { LocalCode } from './CodeBrowser'
import { CalendarView } from './CalendarView'
import { FileView } from './FileView'
import { GitHubPanel } from './GitHubView'
import { GraphView } from './GraphView'
import { HomeView } from './HomeView'
import { LinkView } from './LinkView'
import { ProjectView } from './ProjectView'
import { SettingsView } from './SettingsView'

export function ViewHost({ view }: { view: View }) {
  switch (view.kind) {
    case 'home':
      return <HomeView />
    case 'graph':
      return <GraphView />
    case 'calendar':
      return <CalendarView />
    case 'settings':
      return <SettingsView />
    case 'project':
      return <ProjectView key={view.path} path={view.path} section={view.section} />
    case 'file':
      return <FileView key={view.path} path={view.path} focus={view.focus} />
    case 'code':
      return <LocalCode root={view.root} path={view.path} />
    case 'github':
      return <GitHubPanel repo={view.repo} />
    case 'link':
      return <LinkView url={view.url} />
  }
}
