import { expect, test } from 'claude-code/testing'

const BAND = {
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isWorking: false,
    maxRows: 8,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 8 },
    view: {},
  },
} as const

const PANE = {
  component: 'Pane',
  requestId: 'workbench',
  props: {
    title: 'Claude Workbench',
    isFocused: false,
    bodyColumns: 70,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 30 },
    view: {},
  },
} as const

test('the top bar draws the workbench identity and pages', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 3 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 42000, window: 200000, percent: 21 },
      rateLimits: [],
      cost: { usd: 0.42 },
    },
  }))
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'cc-workbench', surface, ...BAND })
    expect(await ui.find({ type: 'Text', text: /workbench/ })).toBeDefined()
    expect(await ui.find({ key: 'nav-overview' })).toBeDefined()
    expect(await ui.find({ key: 'nav-agents' })).toBeDefined()
    await ui.unmount()
  }
})

test('a hidden top bar passes the band through', async ($, on) => {
  on('store.get', () => ({
    value: {
      theme: 'midnight',
      accent: 'auto',
      isCompact: false,
      showTopBar: false,
      showContextMeter: true,
      showTokens: true,
      showPages: ['overview', 'conversations', 'agents', 'activity', 'settings'],
    },
  }))
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.render', ($2, e) => {
    const { Text } = $2.ui.resolve(e)
    return <Text>engine</Text>
  })

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...BAND })
  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
  await ui.unmount()
})

test('the pane lists its pages and opens another on a press', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 3 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'cc-workbench', surface, ...PANE })
    expect(await ui.find({ type: 'Text', text: /Claude Workbench/ })).toBeDefined()
    await ui.press({ key: 'page-agents' })
    expect(await ui.find({ type: 'Text', text: /No subagents/ })).toBeDefined()
    await ui.unmount()
  }
})

test('/ccw agents opens the pane on the agents page', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 0 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run({
    command: 'ccw',
    args: 'agents',
    origin: { kind: 'plugin', name: 'test' },
    presentation: { isFullscreen: true, columns: 120 },
  })
  expect(ran.text).toContain('Agents')
  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...PANE })
  expect(await ui.find({ key: 'agent-btn' })).toBeUndefined()
  expect(JSON.stringify(await ui.drawn())).toContain('No subagents')
  await ui.unmount()
})

test('the pane closes from its own control', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 0 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...PANE })
  await ui.press({ key: 'pane-close' })
  expect(await ui.find({ key: 'page-overview' })).toBeDefined()
  await ui.unmount()
})

test('the pane shows conversations read from the transcript folder', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'current-00000000' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 1 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('fs.exists', () => ({ value: true }))
  on('fs.list', () => ({
    value: [
      { name: 'older-11111111.jsonl', kind: 'file', size: 2048, mtimeMs: 1_700_000_000_000, isLink: false },
      { name: 'current-00000000.jsonl', kind: 'file', size: 1024, mtimeMs: 1_700_000_100_000, isLink: false },
    ],
  }))
  on('fs.read', (_, e) => {
    if (e.path.endsWith('older-11111111.jsonl')) {
      return {
        value: [
          JSON.stringify({ type: 'ai-title', aiTitle: 'Older session' }),
          JSON.stringify({
            type: 'user',
            message: { role: 'user', content: 'Fix the flaky test' },
            gitBranch: 'main',
          }),
        ].join('\n'),
      }
    }
    return { value: JSON.stringify({ type: 'ai-title', aiTitle: 'Current session' }) }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...PANE })
  await ui.press({ key: 'page-conversations' })
  expect(JSON.stringify(await ui.drawn())).toContain('conv-older-11111111')
  await ui.press({ key: 'conv-older-11111111' })
  const tree = JSON.stringify(await ui.drawn())
  expect(tree).toContain('Fix the flaky test')
  expect(tree).toContain('Switch with /resume ')
  await ui.unmount()
})

test('the top bar keeps its width on a narrow terminal', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 0 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { tokens: 1200, window: 200000, percent: 1 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({
    plugin: 'cc-workbench',
    surface: 'terminal',
    ...BAND,
    props: { ...BAND.props, bodyColumns: 40 },
  })
  expect(await ui.find({ key: 'nav-open' })).toBeDefined()
  expect(await ui.find({ key: 'nav-overview' })).toBeUndefined()
  await ui.unmount()
})

test('the agents page draws the tree and reads a selected agent', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 0 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({
    value: [
      {
        id: 'agent-parent-1',
        name: 'explorer',
        type: 'Explore',
        description: 'Map the repository',
        status: 'completed',
      },
      {
        id: 'agent-child-2',
        type: 'general-purpose',
        description: 'Read the tests',
        status: 'running',
        parentId: 'agent-parent-1',
        spawnedBy: 'cc-workbench',
      },
    ],
  }))
  on('session.messages', (_, e) => ({
    value: [
      { role: 'user', text: 'Read the tests and report', toolUses: [] },
      { role: 'assistant', text: 'Three test files found.', toolUses: [] },
    ],
  }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })

  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...PANE })
  await ui.press({ key: 'page-agents' })
  expect(await ui.find({ key: 'agent-btn-agent-parent-1' })).toBeDefined()
  expect(await ui.find({ key: 'agent-btn-agent-child-2' })).toBeDefined()
  await ui.press({ key: 'agent-btn-agent-child-2' })
  const tree = JSON.stringify(await ui.drawn())
  expect(tree).toContain('Three test files found.')
  expect(tree).toContain('general-purpose')
  await ui.unmount()
})

test('a tool call lands in the activity list and settles when the call ends', async ($, on) => {
  on('command.register', () => ({ value: { command: 'ccw' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.id', () => ({ value: 'abcdef123456' }))
  on('session.cwd', () => ({ value: '/home/xibie' }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  on('session.turns', () => ({ value: 0 }))
  on('session.repo', () => ({ value: null }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000 }, rateLimits: [] },
  }))
  on('agent.list', () => ({ value: [] }))
  on('session.root', () => ({ value: '/home/xibie' }))
  on('fs.list', () => ({ value: [] }))
  on('env.get', () => ({ value: '/home/xibie' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))

  await $.session.start({ cwd: '/home/xibie', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'git status' })

  const ui = await $.ui.mount({ plugin: 'cc-workbench', surface: 'terminal', ...PANE })
  await ui.press({ key: 'page-activity' })
  expect(await ui.find({ type: 'Text', text: /Bash/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /ok/ })).toBeDefined()
  await ui.unmount()
})
