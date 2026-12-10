import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type {
  ActivityKind,
  ActivitySnapshot,
  AccentName,
  AgentMessage,
  AgentMessagesSnapshot,
  AgentRow,
  AgentsSnapshot,
  ConversationRow,
  ConversationsSnapshot,
  PageId,
  WorkbenchSettings,
  ThemeName,
  UiState,
  UsageSnapshot,
} from '../types'

const PANE_ID = 'workbench'
const MAX_EVENTS = 300
const MAX_DETAIL = 400
const CONVERSATION_SCAN = 60
const CONVERSATION_LINES = 400
const STORE_KEY = 'settings'

const PAGES: PageId[] = ['overview', 'conversations', 'agents', 'activity', 'settings']
const PAGE_LABELS: Record<PageId, string> = {
  overview: 'Overview',
  conversations: 'Conversations',
  agents: 'Agents',
  activity: 'Activity',
  settings: 'Settings',
}
const PAGE_ALIASES: Record<string, PageId> = {
  overview: 'overview',
  home: 'overview',
  conv: 'conversations',
  chats: 'conversations',
  conversations: 'conversations',
  sessions: 'conversations',
  agents: 'agents',
  subagents: 'agents',
  activity: 'activity',
  timeline: 'activity',
  settings: 'settings',
  config: 'settings',
}

const THEMES: ThemeName[] = ['midnight', 'graphite', 'nord']
const ACCENTS: AccentName[] = ['auto', 'blue', 'violet', 'teal', 'amber', 'green', 'rose']

const DEFAULT_SETTINGS: WorkbenchSettings = {
  theme: 'midnight',
  accent: 'auto',
  isCompact: false,
  showTopBar: true,
  showContextMeter: true,
  showTokens: true,
  showPages: [...PAGES],
}

const DEFAULT_UI: UiState = {
  page: 'overview',
  isPaneOpen: false,
  conversationQuery: '',
  activityFilter: 'all',
  activityDetailOpen: false,
  statusLine: '',
}

const ui = atom({ plugin: 'cc-workbench', key: 'ui' } as const, DEFAULT_UI, { shape: 'ui-1' })
const settings = atom({ plugin: 'cc-workbench', key: 'settings' } as const, DEFAULT_SETTINGS, {
  shape: 'settings-1',
})
const conversations = atom(
  { plugin: 'cc-workbench', key: 'conversations' } as const,
  { rows: [], status: 'idle', loadedAt: 0 } as ConversationsSnapshot,
  { shape: 'conversations-1' },
)
const agents = atom(
  { plugin: 'cc-workbench', key: 'agents' } as const,
  { rows: [], status: 'idle', loadedAt: 0 } as AgentsSnapshot,
  { shape: 'agents-1' },
)
const agentMessages = atom(
  { plugin: 'cc-workbench', key: 'agentMessages' } as const,
  { status: 'idle', rows: [] } as AgentMessagesSnapshot,
  { shape: 'agent-messages-1' },
)
const activity = atom(
  { plugin: 'cc-workbench', key: 'activity' } as const,
  { events: [], isPaused: false } as ActivitySnapshot,
  { shape: 'activity-1' },
)
const usage = atom(
  { plugin: 'cc-workbench', key: 'usage' } as const,
  {
    model: 'unknown',
    cwd: '',
    sessionId: '',
    turns: 0,
    contextWindow: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    updatedAt: 0,
  } as UsageSnapshot,
  { shape: 'usage-1' },
)

type AgentRuntime = {
  toolCalls: number
  lastText: string
  recentTools: string[]
  inputTokens: number
  outputTokens: number
}

type BoxEl = import('claude-code').Elements['terminal']['Box']
type TextEl = import('claude-code').Elements['terminal']['Text']
type ButtonEl = import('claude-code').Elements['terminal']['Button']
type InputEl = import('claude-code').Elements['terminal']['Input']
type SelectEl = import('claude-code').Elements['terminal']['Select']
type RenderEl = import('claude-code').RenderElement

type Palette = {
  accent: string
  running: string
  ok: string
  failed: string
  muted: string
  border: string
}

export const register: Register = on => {
  const runtime = new Map<string, AgentRuntime>()

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'ccw',
      description: 'Open the Claude Workbench pane',
      argumentHint: '[overview|chats|agents|activity|settings]',
    })

    const stored = await $.store.get(STORE_KEY)
    if (stored !== null && typeof stored === 'object') {
      const value = stored as Partial<WorkbenchSettings>
      const merged: WorkbenchSettings = {
        ...DEFAULT_SETTINGS,
        ...value,
        theme: THEMES.includes(value.theme as ThemeName) ? (value.theme as ThemeName) : DEFAULT_SETTINGS.theme,
        accent: ACCENTS.includes(value.accent as AccentName)
          ? (value.accent as AccentName)
          : DEFAULT_SETTINGS.accent,
        showPages:
          Array.isArray(value.showPages) && value.showPages.some(page => PAGES.includes(page as PageId))
            ? PAGES.filter(page => (value.showPages as PageId[]).includes(page))
            : [...PAGES],
      }
      await update($, settings, () => merged)
    }

    await refreshUsage($)
    await refreshAgents($, runtime)
    await refreshConversations($)

    return next(e)
  })

  on('command.run', { command: 'ccw' }, async ($, e) => {
    const target = parsePage(e.args)
    if (target === undefined) {
      return {
        text: `Unknown page "${e.args.trim()}". Use one of: overview, chats, agents, activity, settings.`,
      }
    }
    await update($, ui, value => ({ ...value, page: target, isPaneOpen: true }))
    const opened = await $.ui.open({
      id: PANE_ID,
      title: 'Claude Workbench',
      columns: 64,
      rows: 22,
      closeOnEscape: true,
    })
    if (!opened.isPlaced) {
      $.ui.toast(`Workbench waits for a wider terminal (${opened.reason})`)
    }
    return { text: `Workbench opened on ${PAGE_LABELS[target]}.` }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.command === undefined) {
      const now = Date.now()
      await pushEvent($, {
        id: newEventId(now),
        at: now,
        kind: 'prompt',
        title: 'You',
        detail: clip(e.text, MAX_DETAIL),
        status: 'ok',
      })
    }
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    await safe(async () => {
      await refreshUsage($)
    })
    return started
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    const isFailed = e.reason === 'error' || e.isAborted
    const now = Date.now()
    await pushEvent($, {
      id: newEventId(now),
      at: now,
      kind: isFailed ? 'error' : 'response',
      title: e.agentId === undefined ? 'Claude' : `Claude · ${shortId(e.agentId)}`,
      detail: isFailed
        ? e.isAborted
          ? 'Turn interrupted.'
          : 'Turn ended with an API error.'
        : clip(e.answer, MAX_DETAIL) || `${Math.round(e.durationMs / 1000)}s turn`,
      status: isFailed ? 'failed' : 'ok',
      agentId: e.agentId,
    })
    if (e.agentId !== undefined) {
      const entry = runtime.get(e.agentId) ?? {
        toolCalls: 0,
        lastText: '',
        recentTools: [],
        inputTokens: 0,
        outputTokens: 0,
      }
      entry.lastText = clip(e.answer, MAX_DETAIL)
      if (e.usage !== undefined) {
        entry.inputTokens += e.usage.input_tokens + e.usage.cache_read_input_tokens + e.usage.cache_creation_input_tokens
        entry.outputTokens += e.usage.output_tokens
      }
      runtime.set(e.agentId, entry)
    }
    await safe(async () => {
      await refreshUsage($, e.usage)
      await refreshAgents($, runtime)
    })
    return result
  })

  on('tool.call', async ($, e, next) => {
    const now = Date.now()
    const eventId = newEventId(now)
    const label = clip(toolLabel(e), MAX_DETAIL)
    await pushEvent($, {
      id: eventId,
      at: now,
      kind: 'tool',
      title: e.tool,
      detail: label,
      status: 'running',
      agentId: e.agentId,
    })
    if (e.agentId !== undefined) {
      const entry = runtime.get(e.agentId) ?? {
        toolCalls: 0,
        lastText: '',
        recentTools: [],
        inputTokens: 0,
        outputTokens: 0,
      }
      entry.toolCalls += 1
      entry.recentTools = [label, ...entry.recentTools].slice(0, 5)
      runtime.set(e.agentId, entry)
    }
    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } catch (error) {
      await safe(async () => {
        await settleEvent($, eventId, 'failed', clip(describeError(error), MAX_DETAIL))
      })
      throw error
    }
    const denied = 'deny' in ran && typeof ran.deny === 'string'
    const failed = 'isError' in ran && ran.isError === true
    const text = denied
      ? (ran.deny ?? '')
      : failed
        ? ((ran as { text?: string }).text ?? 'Tool failed.')
        : typeof (ran as { text?: string }).text === 'string'
          ? ((ran as { text?: string }).text as string)
          : ''
    await safe(async () => {
      await settleEvent($, eventId, denied || failed ? 'failed' : 'ok', clip(text, MAX_DETAIL))
      if (e.agentId !== undefined) {
        await refreshAgents($, runtime)
      }
    })
    return ran
  })

  on('agent.spawn', async ($, e, next) => {
    const now = Date.now()
    await pushEvent($, {
      id: newEventId(now),
      at: now,
      kind: 'agent-start',
      title: e.subagentType,
      detail: clip(e.description || e.prompt, MAX_DETAIL),
      status: 'running',
    })
    return next(e)
  })

  on('classic.SubagentStop', async ($, e, next) => {
    const now = Date.now()
    await pushEvent($, {
      id: newEventId(now),
      at: now,
      kind: 'agent-end',
      title: e.agent_type,
      detail: clip(e.last_assistant_message ?? 'Subagent finished.', MAX_DETAIL),
      status: 'ok',
      agentId: e.agent_id,
    })
    await refreshAgents($, runtime)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await refreshUsage($)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, settings)
    if (!current.showTopBar || e.props.hasSurvey) {
      return next(e)
    }
    const { Box, Text, Button } = $.ui.resolve(e)
    const state = await read($, ui)
    const usageValue = await read($, usage)
    const agentValue = await read($, agents)
    const colors = palette(current)
    const width = e.props.bodyColumns
    const isCompact = current.isCompact || width < 76
    const running = agentValue.rows.filter(row => row.status === 'running' || row.status === 'pending').length
    const percent = usageValue.contextPercent

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1}>
          <Text color={colors.accent} weight="bold">
            workbench
          </Text>
          {!isCompact &&
            visiblePages(current).map(page => (
              <Button
                key={`nav-${page}`}
                plain
                dimColor={page !== state.page}
                onPress={() => {
                  void update($, ui, value => ({ ...value, page, isPaneOpen: true }))
                  void $.ui.open({
                    id: PANE_ID,
                    title: 'Claude Workbench',
                    columns: 64,
                    rows: 22,
                    closeOnEscape: true,
                  })
                }}
              >
                {PAGE_LABELS[page]}
              </Button>
            ))}
          {isCompact && (
            <Button
              key="nav-open"
              plain
              dimColor
              onPress={() => {
                void $.ui.open({
                  id: PANE_ID,
                  title: 'Claude Workbench',
                  columns: 64,
                  rows: 22,
                  closeOnEscape: true,
                })
              }}
            >
              {PAGE_LABELS[state.page]} ›
            </Button>
          )}
          {!isCompact && <Text dimColor>│</Text>}
          {current.showContextMeter && percent !== undefined && (
            <Text dimColor>
              {percent}% {meter(percent, isCompact ? 4 : 5)}
            </Text>
          )}
          {current.showTokens && usageValue.contextTokens !== undefined && (
            <Text dimColor>{formatTokens(usageValue.contextTokens)} tok</Text>
          )}
          {running > 0 && (
            <Text color={colors.running}>
              {running} agent{running === 1 ? '' : 's'}
            </Text>
          )}
          <Text dimColor>{clip(usageValue.model, Math.max(8, width - 60))}</Text>
          {usageValue.branch !== undefined && !isCompact && <Text dimColor>⎇ {usageValue.branch}</Text>}
        </Box>
      </Box>
    )
  })

  on('ui.close', { id: PANE_ID }, async ($, e, next) => {
    await update($, ui, value => ({ ...value, isPaneOpen: false }))
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    const current = await read($, settings)
    const state = await read($, ui)
    const usageValue = await read($, usage)
    const conv = await read($, conversations)
    const agentValue = await read($, agents)
    const activityValue = await read($, activity)
    const agentMessagesValue = await read($, agentMessages)
    const colors = palette(current)
    const table = $.ui.resolve(e)
    const { Box, Text, Button } = table
    const Input = 'Input' in table ? table.Input : undefined
    const Select = 'Select' in table ? table.Select : undefined
    const width = e.props.bodyColumns
    const isNarrow = width < 54
    const isShort = e.props.scroll.bodyRows > 0 && e.props.scroll.bodyRows < 16
    const pages = visiblePages(current)
    const page = pages.includes(state.page) ? state.page : pages[0]!

    const showPage = (target: PageId): void => {
      void update($, ui, value => ({ ...value, page: target, isPaneOpen: true }))
      void $.ui.open({
        id: PANE_ID,
        title: 'Claude Workbench',
        columns: 64,
        rows: 22,
        closeOnEscape: true,
      })
    }

    const nav = (
      <Box flexDirection={isNarrow ? 'row' : 'column'} gap={isNarrow ? 1 : 0} width={isNarrow ? undefined : 16}>
        {pages.map(id => (
          <Button key={`page-${id}`} plain dimColor={id !== page} onPress={() => showPage(id)}>
            {id === page ? `▸ ${PAGE_LABELS[id]}` : `  ${PAGE_LABELS[id]}`}
          </Button>
        ))}
        {!isNarrow && (
          <Button
            key="pane-close"
            plain
            dimColor
            onPress={() => {
              void update($, ui, value => ({ ...value, isPaneOpen: false }))
              void $.ui.close({ id: PANE_ID })
            }}
          >
            {'  '}Close
          </Button>
        )}
      </Box>
    )

    const body =
      page === 'overview' ? (
        <OverviewPage
          Box={Box}
          Text={Text}
          colors={colors}
          usageValue={usageValue}
          agentValue={agentValue}
          conv={conv}
          activityValue={activityValue}
          width={width}
          compact={current.isCompact}
          isShort={isShort}
        />
      ) : page === 'conversations' ? (
        <ConversationsPage
          Box={Box}
          Text={Text}
          Button={Button}
          Input={Input}
          colors={colors}
          snapshot={conv}
          query={state.conversationQuery}
          selectedId={state.selectedConversationId}
          width={width}
          onQuery={value => {
            void update($, ui, stateValue => ({ ...stateValue, conversationQuery: value }))
          }}
          onSelect={id => {
            void update($, ui, stateValue => ({ ...stateValue, selectedConversationId: id }))
          }}
          onRefresh={() => void refreshConversations($)}
        />
      ) : page === 'agents' ? (
        <AgentsPage
          Box={Box}
          Text={Text}
          Button={Button}
          colors={colors}
          snapshot={agentValue}
          messages={agentMessagesValue}
          selectedId={state.selectedAgentId}
          width={width}
          onSelect={id => {
            void (async () => {
              await update($, ui, stateValue => ({ ...stateValue, selectedAgentId: id }))
              await loadAgentMessages($, id)
            })()
          }}
        />
      ) : page === 'activity' ? (
        <ActivityPage
          Box={Box}
          Text={Text}
          Button={Button}
          colors={colors}
          snapshot={activityValue}
          filter={state.activityFilter}
          isDetailOpen={state.activityDetailOpen}
          width={width}
          isShort={isShort}
          onFilter={kind => {
            void update($, ui, stateValue => ({ ...stateValue, activityFilter: kind }))
          }}
          onToggleDetail={() => {
            void update($, ui, stateValue => ({
              ...stateValue,
              activityDetailOpen: !stateValue.activityDetailOpen,
            }))
          }}
        />
      ) : (
        <SettingsPage
          Box={Box}
          Text={Text}
          Button={Button}
          Select={Select}
          colors={colors}
          current={current}
          width={width}
          onPatch={patch => {
            void (async () => {
              const nextValue = await update($, settings, value => ({ ...value, ...patch }))
              await $.store.set(STORE_KEY, nextValue)
            })()
          }}
          onTogglePage={target => {
            void (async () => {
              const nextValue = await update($, settings, value => {
                const has = value.showPages.includes(target)
                const showPages = has ? value.showPages.filter(one => one !== target) : [...value.showPages, target]
                return { ...value, showPages: showPages.length > 0 ? showPages : [target] }
              })
              await $.store.set(STORE_KEY, nextValue)
            })()
          }}
        />
      )

    return (
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="row" justifyContent="space-between">
          <Text weight="bold" color={colors.accent}>
            Claude Workbench
          </Text>
          <Box flexDirection="row" gap={1}>
            <Text dimColor>{shortId(usageValue.sessionId)}</Text>
            {isNarrow && (
              <Button
                key="pane-close-narrow"
                plain
                dimColor
                onPress={() => {
                  void update($, ui, value => ({ ...value, isPaneOpen: false }))
                  void $.ui.close({ id: PANE_ID })
                }}
              >
                close
              </Button>
            )}
          </Box>
        </Box>
        <Box flexDirection={isNarrow ? 'column' : 'row'} gap={2}>
          {nav}
          <Box flexDirection="column" flexGrow={1} gap={1}>
            {body}
          </Box>
        </Box>
      </Box>
    )
  })
}

function OverviewPage(props: {
  Box: BoxEl
  Text: TextEl
  colors: Palette
  usageValue: UsageSnapshot
  agentValue: AgentsSnapshot
  conv: ConversationsSnapshot
  activityValue: ActivitySnapshot
  width: number
  compact: boolean
  isShort: boolean
}) {
  const { Box, Text, colors, usageValue, agentValue, conv, activityValue } = props
  const running = agentValue.rows.filter(row => row.status === 'running' || row.status === 'pending')
  const recent = activityValue.events.slice(0, props.isShort ? 2 : 5)
  const percent = usageValue.contextPercent
  const meterWidth = Math.max(8, Math.min(24, props.width - 24))

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={1}>
        <Text>
          <Text dimColor>Session </Text>
          {usageValue.sessionId === '' ? '—' : shortId(usageValue.sessionId)}
          <Text dimColor>  Model </Text>
          {usageValue.model}
        </Text>
        <Text>
          <Text dimColor>cwd </Text>
          {clip(usageValue.cwd || '—', Math.max(16, props.width - 8))}
        </Text>
        <Text>
          <Text dimColor>git </Text>
          {usageValue.repoRoot !== undefined
            ? `${clip(usageValue.repoRoot, Math.max(12, props.width - 24))} ⎇ ${usageValue.branch ?? '?'}`
            : 'not a repository'}
        </Text>
        <Text>
          <Text dimColor>status </Text>
          {running.length > 0 ? (
            <Text color={colors.running}>
              {running.length} agent{running.length === 1 ? '' : 's'} running
            </Text>
          ) : (
            <Text color={colors.ok}>idle</Text>
          )}
          <Text dimColor>  turns </Text>
          {usageValue.turns}
        </Text>
      </Box>
      <Box flexDirection="column">
        <Text>
          <Text dimColor>Context </Text>
          {percent === undefined ? '—' : `${meter(percent, meterWidth)} ${percent}%`}
          {usageValue.contextTokens !== undefined && usageValue.contextWindow > 0 && (
            <Text dimColor>
              {' '}
              {formatTokens(usageValue.contextTokens)} / {formatTokens(usageValue.contextWindow)}
            </Text>
          )}
        </Text>
        {!props.compact && (
          <Text dimColor>
            in {formatTokens(usageValue.inputTokens)} · out {formatTokens(usageValue.outputTokens)} · cache r{' '}
            {formatTokens(usageValue.cacheReadTokens)} w {formatTokens(usageValue.cacheWriteTokens)}
            {usageValue.costUsd !== undefined ? ` · $${usageValue.costUsd.toFixed(2)}` : ''}
          </Text>
        )}
      </Box>
      <Box flexDirection="column">
        <Text weight="bold">Recent activity</Text>
        {recent.length === 0 && <Text dimColor>Nothing yet. Prompts, tools and subagents land here.</Text>}
        {recent.map(event => (
          <Text key={event.id} dimColor={event.kind === 'tool'}>
            <Text color={statusColor(colors, event.status)}>{statusGlyph(event.status)}</Text> {event.title}{' '}
            <Text dimColor>
              {clip(event.detail, Math.max(10, Math.floor((props.width - 30) / 2)))}
              {event.result !== undefined && event.result !== ''
                ? ` → ${clip(event.result, Math.max(8, Math.floor((props.width - 30) / 2)))}`
                : ''}
            </Text>
          </Text>
        ))}
      </Box>
      <Text dimColor>
        {conv.rows.length} conversation{conv.rows.length === 1 ? '' : 's'} · {agentValue.rows.length} agent
        {agentValue.rows.length === 1 ? '' : 's'} recorded
      </Text>
    </Box>
  )
}

function ConversationsPage(props: {
  Box: BoxEl
  Text: TextEl
  Button: ButtonEl
  Input?: InputEl
  colors: Palette
  snapshot: ConversationsSnapshot
  query: string
  selectedId?: string
  width: number
  onQuery: (value: string) => void
  onSelect: (id: string) => void
  onRefresh: () => void
}) {
  const { Box, Text, Button, Input, colors, snapshot } = props
  const query = props.query.trim().toLowerCase()
  const rows = snapshot.rows.filter(row =>
    query === '' ? true : `${row.title} ${row.summary}`.toLowerCase().includes(query),
  )
  const selected = rows.find(row => row.id === props.selectedId) ?? rows[0]
  const listWidth = Math.max(20, Math.floor(props.width * 0.48))

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={1}>
        {Input !== undefined ? (
          <Input
            key="conv-search"
            label="search"
            placeholder="filter conversations"
            value={props.query}
            onSubmit={value => props.onQuery(value)}
            onInput={value => props.onQuery(value)}
          />
        ) : (
          <Text dimColor>search: {props.query === '' ? '(none)' : props.query}</Text>
        )}
        {Input !== undefined && props.query !== '' && (
          <Button key="conv-clear" plain onPress={() => props.onQuery('')}>
            clear
          </Button>
        )}
        <Button key="conv-refresh" onPress={() => props.onRefresh()}>
          Refresh
        </Button>
      </Box>
      {snapshot.status === 'error' && (
        <Text color={colors.failed}>Could not read the transcript folder: {snapshot.error ?? 'unknown error'}</Text>
      )}
      {snapshot.status === 'ready' && snapshot.rows.length === 0 && snapshot.error !== undefined && (
        <Text dimColor>{snapshot.error}</Text>
      )}
      {snapshot.status === 'loading' && <Text dimColor>Reading conversations…</Text>}
      {snapshot.status === 'ready' && rows.length === 0 && snapshot.error === undefined && (
        <Text dimColor>
          No conversations for this project yet. They appear here after a prompt has been recorded.
        </Text>
      )}
      {rows.length > 0 && (
        <Box flexDirection="column">
          {rows.map(row => (
            <Button
              key={`conv-${row.id}`}
              plain
              dimColor={row.id !== selected?.id}
              onPress={() => props.onSelect(row.id)}
            >
              {row.isCurrent ? '● ' : row.id === selected?.id ? '▸ ' : '  '}
              {clip(row.title, listWidth - 6)}
              <Text dimColor> {formatAge(row.mtimeMs)}</Text>
            </Button>
          ))}
        </Box>
      )}
      {selected !== undefined && (
        <Box flexDirection="column" borderStyle="round" borderColor={colors.border} paddingX={1}>
          <Text weight="bold">{clip(selected.title, Math.max(16, props.width - 8))}</Text>
          <Text dimColor>{shortId(selected.id)}</Text>
          <Text>{clip(selected.summary || 'No summary recorded.', Math.max(20, props.width - 8))}</Text>
          <Text dimColor>
            {selected.messageCount} messages · {formatAge(selected.mtimeMs)}
            {selected.gitBranch !== undefined ? ` · ⎇ ${selected.gitBranch}` : ''}
          </Text>
          <Text dimColor>Switch with /resume {selected.id}</Text>
        </Box>
      )}
      <Text dimColor>Switching is the engine's /resume; this pane lists and selects only.</Text>
    </Box>
  )
}

function AgentsPage(props: {
  Box: BoxEl
  Text: TextEl
  Button: ButtonEl
  colors: Palette
  snapshot: AgentsSnapshot
  messages: AgentMessagesSnapshot
  selectedId?: string
  width: number
  onSelect: (id: string) => void
}) {
  const { Box, Text, Button, colors, snapshot, messages } = props
  const rows = snapshot.rows
  const selected = rows.find(row => row.id === props.selectedId) ?? rows[0]
  const tree = buildAgentTree(rows)

  return (
    <Box flexDirection="column" gap={1}>
      {snapshot.status === 'error' && <Text color={colors.failed}>{snapshot.error}</Text>}
      {rows.length === 0 && (
        <Text dimColor>No subagents in this session yet. Agents appear as they are spawned.</Text>
      )}
      <Box flexDirection="row" gap={2}>
        <Box flexDirection="column" width={Math.max(18, Math.floor(props.width * 0.48))}>
          {tree.map(node => renderAgentNode(node, 0, selected?.id, props.onSelect, Box, Button, Text, colors))}
        </Box>
        {selected !== undefined && (
          <Box flexDirection="column" flexGrow={1} borderStyle="round" borderColor={colors.border} paddingX={1}>
            <Text weight="bold">{selected.name || selected.type}</Text>
            <Text dimColor>{shortId(selected.id)}</Text>
            <Text>
              <Text dimColor>type </Text>
              {selected.type}
            </Text>
            <Text>
              <Text dimColor>status </Text>
              <Text color={statusColor(colors, selected.status)}>{selected.status}</Text>
            </Text>
            {selected.parentId !== undefined && (
              <Text>
                <Text dimColor>parent </Text>
                {shortId(selected.parentId)}
              </Text>
            )}
            {selected.spawnedBy !== undefined && (
              <Text>
                <Text dimColor>by </Text>
                {selected.spawnedBy}
              </Text>
            )}
            <Text>
              <Text dimColor>tools </Text>
              {selected.toolCalls}
              {selected.recentTools.length > 0 ? ` · ${selected.recentTools.join(' · ')}` : ''}
            </Text>
            {(selected.inputTokens > 0 || selected.outputTokens > 0) && (
              <Text>
                <Text dimColor>tokens </Text>
                in {formatTokens(selected.inputTokens)} · out {formatTokens(selected.outputTokens)}
              </Text>
            )}
            <Text>{clip(selected.description || 'No task description.', Math.max(16, props.width - 14))}</Text>
            {selected.lastText !== '' && (
              <Text dimColor>{clip(selected.lastText, Math.max(16, props.width - 10))}</Text>
            )}
            {messages.agentId === selected.id && (
              <Box flexDirection="column">
                <Text weight="bold">Messages</Text>
                {messages.status === 'loading' && <Text dimColor>Reading the transcript…</Text>}
                {messages.status === 'denied' && (
                  <Text dimColor>{messages.deny ?? 'No transcript is readable for this agent.'}</Text>
                )}
                {messages.status === 'ready' && messages.rows.length === 0 && (
                  <Text dimColor>No messages recorded.</Text>
                )}
                {messages.status === 'ready' &&
                  messages.rows.slice(-6).map((row, index) => (
                    <Text key={`msg-${index}`} dimColor={row.role === 'user'}>
                      <Text dimColor>{row.role === 'user' ? 'you ' : 'agent '}</Text>
                      {clip(row.text, Math.max(16, props.width - 16))}
                    </Text>
                  ))}
              </Box>
            )}
          </Box>
        )}
      </Box>
      <Text dimColor>Message a subagent through the engine's SendMessage; the pane observes only.</Text>
    </Box>
  )
}

function ActivityPage(props: {
  Box: BoxEl
  Text: TextEl
  Button: ButtonEl
  colors: Palette
  snapshot: ActivitySnapshot
  filter: ActivityKind | 'all'
  isDetailOpen: boolean
  width: number
  isShort: boolean
  onFilter: (kind: ActivityKind | 'all') => void
  onToggleDetail: () => void
}) {
  const { Box, Text, Button, colors, snapshot } = props
  const filters: Array<ActivityKind | 'all'> = ['all', 'prompt', 'response', 'tool', 'agent-start', 'agent-end', 'error']
  const rows = snapshot.events.filter(event => (props.filter === 'all' ? true : event.kind === props.filter))
  const visible = rows.slice(0, props.isShort ? 5 : props.isDetailOpen ? 24 : 12)

  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        {filters.map(kind => (
          <Button key={`filter-${kind}`} plain dimColor={kind !== props.filter} onPress={() => props.onFilter(kind)}>
            {kind === props.filter ? `▸ ${kind}` : `  ${kind}`}
          </Button>
        ))}
        <Button key="activity-more" plain onPress={() => props.onToggleDetail()}>
          {props.isDetailOpen ? 'fewer' : 'more'}
        </Button>
      </Box>
      {rows.length === 0 && <Text dimColor>No events of this kind yet.</Text>}
      {visible.map(event => (
        <Text key={event.id} dimColor={event.kind === 'tool'}>
          <Text dimColor>{formatClock(event.at)} </Text>
          <Text color={statusColor(colors, event.status)}>{statusGlyph(event.status)}</Text> {event.title}{' '}
          <Text dimColor>
            {clip(event.detail, Math.max(10, Math.floor((props.width - 28) / 2)))}
            {event.result !== undefined && event.result !== ''
              ? ` → ${clip(event.result, Math.max(8, Math.floor((props.width - 28) / 2)))}`
              : ''}
          </Text>
        </Text>
      ))}
      <Text dimColor>
        {rows.length} events · kept up to {MAX_EVENTS}, newest first
      </Text>
    </Box>
  )
}

function SettingsPage(props: {
  Box: BoxEl
  Text: TextEl
  Button: ButtonEl
  Select?: SelectEl
  colors: Palette
  current: WorkbenchSettings
  width: number
  onPatch: (patch: Partial<WorkbenchSettings>) => void
  onTogglePage: (page: PageId) => void
}) {
  const { Box, Text, Button, Select, current } = props
  return (
    <Box flexDirection="column" gap={1}>
      <Box flexDirection="row" gap={2}>
        <Text>Theme</Text>
        {Select !== undefined ? (
          <Select
            key="set-theme"
            options={THEMES.map(theme => ({ value: theme, label: theme }))}
            value={current.theme}
            onSelect={value => props.onPatch({ theme: value as ThemeName })}
          />
        ) : (
          <Button
            key="set-theme-cycle"
            plain
            onPress={() => props.onPatch({ theme: nextOf(THEMES, current.theme) })}
          >
            {current.theme} ›
          </Button>
        )}
      </Box>
      <Box flexDirection="row" gap={2}>
        <Text>Accent</Text>
        {Select !== undefined ? (
          <Select
            key="set-accent"
            options={ACCENTS.map(accent => ({ value: accent, label: accent }))}
            value={current.accent}
            onSelect={value => props.onPatch({ accent: value as AccentName })}
          />
        ) : (
          <Button
            key="set-accent-cycle"
            plain
            onPress={() => props.onPatch({ accent: nextOf(ACCENTS, current.accent) })}
          >
            {current.accent} ›
          </Button>
        )}
      </Box>
      <Box flexDirection="row" gap={1} flexWrap="wrap">
        <Button key="set-compact" plain onPress={() => props.onPatch({ isCompact: !current.isCompact })}>
          {current.isCompact ? '[x]' : '[ ]'} compact
        </Button>
        <Button key="set-topbar" plain onPress={() => props.onPatch({ showTopBar: !current.showTopBar })}>
          {current.showTopBar ? '[x]' : '[ ]'} top bar
        </Button>
        <Button
          key="set-context"
          plain
          onPress={() => props.onPatch({ showContextMeter: !current.showContextMeter })}
        >
          {current.showContextMeter ? '[x]' : '[ ]'} context meter
        </Button>
        <Button key="set-tokens" plain onPress={() => props.onPatch({ showTokens: !current.showTokens })}>
          {current.showTokens ? '[x]' : '[ ]'} token counts
        </Button>
      </Box>
      <Box flexDirection="column">
        <Text weight="bold">Pages</Text>
        {PAGES.map(page => (
          <Button key={`set-page-${page}`} plain onPress={() => props.onTogglePage(page)}>
            {current.showPages.includes(page) ? '[x]' : '[ ]'} {PAGE_LABELS[page]}
          </Button>
        ))}
      </Box>
      <Text dimColor>Settings are kept by this mod in its own store; the engine's settings file is untouched.</Text>
    </Box>
  )
}

type AgentNode = { row: AgentRow; children: AgentNode[] }

function buildAgentTree(rows: AgentRow[]): AgentNode[] {
  const byId = new Map(rows.map(row => [row.id, { row, children: [] as AgentNode[] }]))
  const roots: AgentNode[] = []
  for (const node of byId.values()) {
    const parent = node.row.parentId !== undefined ? byId.get(node.row.parentId) : undefined
    if (parent !== undefined) {
      parent.children.push(node)
    } else {
      roots.push(node)
    }
  }
  return roots
}

function renderAgentNode(
  node: AgentNode,
  depth: number,
  selectedId: string | undefined,
  onSelect: (id: string) => void,
  Box: BoxEl,
  Button: ButtonEl,
  Text: TextEl,
  colors: Palette,
): RenderEl {
  const row = node.row
  const indent = '  '.repeat(depth)
  return (
    <Box key={`agent-${row.id}`} flexDirection="column">
      <Button key={`agent-btn-${row.id}`} plain dimColor={row.id !== selectedId} onPress={() => onSelect(row.id)}>
        {row.id === selectedId ? '▸ ' : '  '}
        {indent}
        <Text color={statusColor(colors, row.status)}>{statusGlyph(row.status)}</Text> {row.name || row.type}
        <Text dimColor> {row.status}</Text>
      </Button>
      {node.children.map(child =>
        renderAgentNode(child, depth + 1, selectedId, onSelect, Box, Button, Text, colors),
      )}
    </Box>
  )
}

function toAgentRow(
  info: {
    id: string
    name?: string
    type: string
    description: string
    status: string
    parentId?: string
    spawnedBy?: string
  },
  runtime: Map<string, AgentRuntime>,
): AgentRow {
  const entry = runtime.get(info.id)
  return {
    id: info.id,
    name: info.name ?? '',
    type: info.type,
    description: info.description,
    status: info.status,
    parentId: info.parentId,
    spawnedBy: info.spawnedBy,
    toolCalls: entry?.toolCalls ?? 0,
    recentTools: entry?.recentTools ?? [],
    lastText: entry?.lastText ?? '',
    inputTokens: entry?.inputTokens ?? 0,
    outputTokens: entry?.outputTokens ?? 0,
  }
}

function parseTranscript(
  text: string,
  sessionId: string,
  mtimeMs: number,
  size: number,
): ConversationRow | undefined {
  const lines = text.split('\n').slice(0, CONVERSATION_LINES)
  let title = ''
  let summary = ''
  let messageCount = 0
  let gitBranch: string | undefined
  for (const line of lines) {
    if (line.trim() === '') continue
    let entry: Record<string, unknown>
    try {
      entry = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    if (entry.type === 'ai-title' && typeof entry.aiTitle === 'string') {
      title = entry.aiTitle
      continue
    }
    if (entry.type === 'summary' && typeof entry.summary === 'string' && summary === '') {
      summary = entry.summary
      continue
    }
    if (entry.type === 'user' || entry.type === 'assistant') {
      messageCount += 1
      if (gitBranch === undefined && typeof entry.gitBranch === 'string') {
        gitBranch = entry.gitBranch
      }
      if (
        summary === '' &&
        entry.type === 'user' &&
        entry.isSidechain !== true &&
        entry.isMeta !== true
      ) {
        const textValue = messageText(entry.message)
        if (textValue !== '' && !textValue.trimStart().startsWith('<')) {
          summary = clip(textValue, 160)
        }
      }
    }
  }
  if (title === '' && summary === '') {
    return undefined
  }
  return {
    id: sessionId,
    title: title || clip(summary, 60) || sessionId,
    summary,
    mtimeMs,
    size,
    gitBranch,
    messageCount,
    isCurrent: false,
  }
}

function messageText(message: unknown): string {
  if (message === null || typeof message !== 'object') {
    return ''
  }
  const content = (message as { content?: unknown }).content
  if (typeof content === 'string') {
    return content
  }
  if (Array.isArray(content)) {
    return content
      .filter(
        (block): block is { type: 'text'; text: string } =>
          block !== null &&
          typeof block === 'object' &&
          (block as { type?: string }).type === 'text' &&
          typeof (block as { text?: unknown }).text === 'string',
      )
      .map(block => block.text)
      .join(' ')
  }
  return ''
}

async function projectDir(
  $: import('claude-code').EngineInterface,
  root: string,
): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${home}/.claude`
  return `${configDir}/projects/${root.replace(/[^a-zA-Z0-9]/g, '-')}`
}

function newEventId(now: number): string {
  return `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

function nextOf<T>(values: readonly T[], current: T): T {
  const index = values.indexOf(current)
  return values[(index + 1) % values.length] ?? values[0]!
}

function visiblePages(current: WorkbenchSettings): PageId[] {
  const shown = PAGES.filter(page => current.showPages.includes(page))
  return shown.length > 0 ? shown : [...PAGES]
}

function parsePage(raw: string): PageId | undefined {
  const word = raw.trim().split(/\s+/)[0]?.toLowerCase()
  if (word === undefined || word === '') {
    return DEFAULT_UI.page
  }
  return PAGE_ALIASES[word]
}

function toolLabel(e: { tool: string } & Record<string, unknown>): string {
  const command = e.command
  if (typeof command === 'string') return command
  const path = e.file_path ?? e.path ?? e.notebook_path
  if (typeof path === 'string') return path
  const pattern = e.pattern
  if (typeof pattern === 'string') return pattern
  const url = e.url
  if (typeof url === 'string') return url
  const description = e.description
  if (typeof description === 'string') return description
  return ''
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, Math.max(0, max - 1))}…`
}

function shortId(id: string): string {
  if (id === '') return '—'
  return id.length <= 8 ? id : id.slice(0, 8)
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`
  if (count >= 1_000) return `${(count / 1_000).toFixed(count >= 10_000 ? 0 : 1)}k`
  return String(count)
}

function meter(percent: number, width: number): string {
  const clamped = Math.max(0, Math.min(100, percent))
  const filled = Math.round((clamped / 100) * width)
  return `${'█'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))}`
}

function formatAge(at: number): string {
  const seconds = Math.max(0, Math.round((Date.now() - at) / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h`
  return `${Math.round(hours / 24)}d`
}

function formatClock(at: number): string {
  const date = new Date(at)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(
    date.getSeconds(),
  ).padStart(2, '0')}`
}

function statusGlyph(status: string): string {
  if (status === 'ok' || status === 'completed') return '●'
  if (status === 'failed' || status === 'killed') return '✕'
  if (status === 'running' || status === 'pending') return '◐'
  return '○'
}

function statusColor(colors: Palette, status: string): string {
  if (status === 'ok' || status === 'completed') return colors.ok
  if (status === 'failed' || status === 'killed') return colors.failed
  if (status === 'running' || status === 'pending') return colors.running
  return colors.muted
}

function palette(current: WorkbenchSettings): Palette {
  const accent =
    current.accent === 'auto'
      ? 'claude'
      : ({
          blue: 'blue',
          violet: 'magenta',
          teal: 'cyan',
          amber: 'yellow',
          green: 'green',
          rose: 'red',
        }[current.accent] ?? 'claude')
  return {
    accent,
    running: 'warning',
    ok: 'success',
    failed: 'error',
    muted: 'gray',
    border: current.theme === 'nord' ? 'cyan' : 'gray',
  }
}

async function pushEvent(
  $: import('claude-code').EngineInterface,
  event: import('../types').ActivityEvent,
): Promise<void> {
  await update($, activity, value => ({
    ...value,
    events: [event, ...value.events].slice(0, MAX_EVENTS),
  }))
}

async function settleEvent(
  $: import('claude-code').EngineInterface,
  id: string,
  status: 'ok' | 'failed',
  result: string,
): Promise<void> {
  await update($, activity, value => ({
    ...value,
    events: value.events.map(event =>
      event.id === id
        ? { ...event, status, result: result === '' ? event.result : result }
        : event,
    ),
  }))
}

async function safe(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch {
    // Bookkeeping must never change what the engine settled.
  }
}

async function loadAgentMessages(
  $: import('claude-code').EngineInterface,
  agentId: string,
): Promise<void> {
  await update($, agentMessages, () => ({
    agentId,
    status: 'loading' as const,
    rows: [] as AgentMessage[],
  }))
  try {
    const found = await $.session.messages({ agentId })
    if ('deny' in found) {
      await update($, agentMessages, () => ({
        agentId,
        status: 'denied' as const,
        rows: [] as AgentMessage[],
        deny: found.deny,
      }))
      return
    }
    const rows: AgentMessage[] = found
      .filter(message => message.text.trim() !== '')
      .map(message => ({ role: message.role, text: message.text }))
      .slice(-40)
    await update($, agentMessages, () => ({
      agentId,
      status: 'ready' as const,
      rows,
    }))
  } catch (error) {
    await update($, agentMessages, () => ({
      agentId,
      status: 'denied' as const,
      rows: [] as AgentMessage[],
      deny: describeError(error),
    }))
  }
}

async function refreshUsage(
  $: import('claude-code').EngineInterface,
  turnUsage?: {
    input_tokens: number
    output_tokens: number
    cache_read_input_tokens: number
    cache_creation_input_tokens: number
  },
): Promise<void> {
  try {
    const [id, cwd, model, turns, repo, usageValue] = await Promise.all([
      $.session.id(),
      $.session.cwd(),
      $.session.model(),
      $.session.turns(),
      $.session.repo(),
      $.session.usage(),
    ])
    let branch: string | undefined
    if (repo !== null) {
      try {
        const git = await $.process.run(['git', '-C', repo.root, 'rev-parse', '--abbrev-ref', 'HEAD'])
        if (git.exitCode === 0 && git.stdout.trim() !== '') {
          branch = git.stdout.trim()
        }
      } catch {
        branch = undefined
      }
    }
    await update($, usage, value => ({
      ...value,
      sessionId: id,
      cwd,
      model,
      turns,
      contextTokens: usageValue.context.tokens ?? value.contextTokens,
      contextWindow: usageValue.context.window,
      contextPercent: usageValue.context.percent ?? value.contextPercent,
      inputTokens: value.inputTokens + (turnUsage?.input_tokens ?? 0),
      outputTokens: value.outputTokens + (turnUsage?.output_tokens ?? 0),
      cacheReadTokens: value.cacheReadTokens + (turnUsage?.cache_read_input_tokens ?? 0),
      cacheWriteTokens: value.cacheWriteTokens + (turnUsage?.cache_creation_input_tokens ?? 0),
      costUsd: usageValue.cost?.usd ?? value.costUsd,
      repoRoot: repo?.root,
      branch,
      startedAt: usageValue.startedAt,
      updatedAt: Date.now(),
    }))
  } catch {
    // A figure the engine does not have stays as it was.
  }
}

async function refreshAgents(
  $: import('claude-code').EngineInterface,
  runtime: Map<string, AgentRuntime>,
): Promise<void> {
  try {
    const list = await $.agent.list()
    await update($, agents, () => ({
      rows: list.map(info => toAgentRow(info, runtime)),
      status: 'ready' as const,
      loadedAt: Date.now(),
    }))
  } catch (error) {
    await update($, agents, value => ({
      ...value,
      status: 'error' as const,
      error: describeError(error),
    }))
  }
}

async function refreshConversations($: import('claude-code').EngineInterface): Promise<void> {
  await update($, conversations, value => ({ ...value, status: 'loading' as const }))
  try {
    const root = await $.session.root()
    const currentId = await $.session.id()
    const dir = await projectDir($, root)
    if (!(await $.fs.exists(dir))) {
      $.ui.log(`conversations: no transcript folder at ${dir}`, { to: 'debug' })
      await update($, conversations, () => ({
        rows: [] as ConversationRow[],
        status: 'ready' as const,
        loadedAt: Date.now(),
        root: dir,
        error: 'No transcripts for this project yet.',
      }))
      return
    }
    const entries = await $.fs.list(dir)
    const files = entries
      .filter(entry => entry.kind === 'file' && entry.name.endsWith('.jsonl'))
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, CONVERSATION_SCAN)
    const rows: ConversationRow[] = []
    for (const file of files) {
      const sessionId = file.name.slice(0, -'.jsonl'.length)
      try {
        const text = await $.fs.read(`${dir}/${file.name}`)
        const parsed = parseTranscript(text, sessionId, file.mtimeMs, file.size)
        if (parsed !== undefined) {
          rows.push({ ...parsed, isCurrent: sessionId === currentId })
        }
      } catch {
        // A transcript this process cannot read is left out of the list.
      }
    }
    $.ui.log(`conversations: ${rows.length} read from ${dir}`, { to: 'debug' })
    await update($, conversations, () => ({
      rows,
      status: 'ready' as const,
      loadedAt: Date.now(),
      root: dir,
    }))
  } catch (error) {
    $.ui.log(`conversations: ${describeError(error)}`, { to: 'debug' })
    await update($, conversations, value => ({
      ...value,
      status: 'error' as const,
      error: describeError(error),
    }))
  }
}
