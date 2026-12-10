export type PageId = 'overview' | 'conversations' | 'agents' | 'activity' | 'settings'

export type ThemeName = 'midnight' | 'graphite' | 'nord'

export type AccentName = 'auto' | 'blue' | 'violet' | 'teal' | 'amber' | 'green' | 'rose'

export type WorkbenchSettings = {
  theme: ThemeName
  accent: AccentName
  isCompact: boolean
  showTopBar: boolean
  showContextMeter: boolean
  showTokens: boolean
  showPages: PageId[]
}

export type ConversationRow = {
  id: string
  title: string
  summary: string
  mtimeMs: number
  size: number
  gitBranch?: string
  messageCount: number
  isCurrent: boolean
}

export type ConversationsSnapshot = {
  rows: ConversationRow[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  loadedAt: number
  root?: string
}

export type AgentRow = {
  id: string
  name: string
  type: string
  description: string
  status: string
  parentId?: string
  spawnedBy?: string
  toolCalls: number
  recentTools: string[]
  lastText: string
  inputTokens: number
  outputTokens: number
}

export type AgentMessage = {
  role: 'user' | 'assistant'
  text: string
}

export type AgentMessagesSnapshot = {
  agentId?: string
  status: 'idle' | 'loading' | 'ready' | 'denied'
  rows: AgentMessage[]
  deny?: string
}

export type AgentsSnapshot = {
  rows: AgentRow[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  error?: string
  loadedAt: number
}

export type ActivityKind =
  | 'prompt'
  | 'response'
  | 'tool'
  | 'tool-result'
  | 'agent-start'
  | 'agent-end'
  | 'error'
  | 'notice'

export type ActivityEvent = {
  id: string
  at: number
  kind: ActivityKind
  title: string
  detail: string
  result?: string
  status: 'ok' | 'running' | 'failed'
  agentId?: string
}

export type ActivitySnapshot = {
  events: ActivityEvent[]
  isPaused: boolean
}

export type UsageSnapshot = {
  model: string
  cwd: string
  sessionId: string
  turns: number
  contextTokens?: number
  contextWindow: number
  contextPercent?: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd?: number
  repoRoot?: string
  branch?: string
  startedAt?: number
  updatedAt: number
}

export type UiState = {
  page: PageId
  isPaneOpen: boolean
  conversationQuery: string
  selectedConversationId?: string
  selectedAgentId?: string
  activityFilter: ActivityKind | 'all'
  activityDetailOpen: boolean
  statusLine: string
}

declare module 'claude-code' {
  interface PluginState {
    'cc-workbench': {
      ui: Shaped<UiState>
      settings: Shaped<WorkbenchSettings>
      conversations: Shaped<ConversationsSnapshot>
      agents: Shaped<AgentsSnapshot>
      agentMessages: Shaped<AgentMessagesSnapshot>
      activity: Shaped<ActivitySnapshot>
      usage: Shaped<UsageSnapshot>
    }
  }
}
