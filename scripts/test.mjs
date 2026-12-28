/**
 * Logic-level tests for the preset-scope chat-mode plugin.
 *
 * These exercise the plugin's own decisions — permission pinning, tool
 * restrictions, dynamic built-in/config packs, hidden-pack suspension, command
 * grammar, prompt guidance, and the command-derived projection — against
 * stubbed Cordis services. They do not replace a live Web-session check; they
 * catch the regressions that are cheap to catch outside the Host.
 *
 * The test process points `DSH_HOME` at a temporary directory before importing
 * the preset half, so it never reads or writes the user's real configuration.
 * The harness mirrors the real command path: `command/run` is appended before
 * the handler, `command/done` after it, and the projection folds both.
 */
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const testHome = mkdtempSync(join(tmpdir(), 'dsh-chat-mode-test-'))
process.env.DSH_HOME = testHome

const configModule = await import(pathToFileURL(join(root, 'config.js')).href)
const preset = await import(pathToFileURL(join(root, 'preset.js')).href)
const teamPrompt = await import(pathToFileURL(join(root, 'team-prompt.js')).href)

/** Replace the whole configuration document and drop the read cache. */
function setConfig(document) {
  const written = configModule.writeToolsConfig(document)
  assert.equal(written.ok, true, written.error)
  configModule.invalidateConfigCache()
}

/** Restore the shipped default configuration. */
function resetConfig() {
  setConfig(configModule.defaultConfig())
}

resetConfig()
process.on('exit', () => {
  try {
    rmSync(testHome, { recursive: true, force: true })
  } catch {
    // Best-effort cleanup.
  }
})

/** Build one isolated harness with a fresh set of stubs. */
function harness(options = {}) {
  const {
    current: initialCurrent = 'workspace-write',
    tools: availableTools = ['bash', 'web_search'],
    team = false,
    agentTeamsAvailable = true,
  } = options
  const events = []
  const commands = []
  const agentCommands = []
  const permissionSets = []
  const variables = new Map()
  const restrictions = []
  const hostFilters = []
  const handlers = new Map()
  const handlerOptions = new Map()
  let current = initialCurrent
  let projected = { shell: false, webSearch: false, custom: {}, pending: {} }
  let projectionDefinition
  let commandCounter = 0
  let hostFilter
  let nextSeq = 0
  let teamActive = team === true
  const surfaceNodes = []

  const session = {
    id: 's1',
    header: { agentPreset: 'chat' },
    get seq() { return nextSeq },
    surface: { get nodes() { return surfaceNodes } },
    append(type, data) {
      const event = { seq: nextSeq++, type, data }
      events.push(event)
      if (type === 'user/message') surfaceNodes.push(event.seq)
      if (projectionDefinition !== undefined) {
        projected = projectionDefinition.apply(projected, event)
      }
      return event
    },
    async readEvents() { return events },
  }

  const available = new Set(availableTools)
  const rawTools = {
    get(name) { return available.has(name) ? { name } : undefined },
    getAll() { return [...available].map(name => ({ name })) },
  }
  const tools = {
    get(name, scope) {
      if (scope !== undefined && hostFilter !== undefined) return hostFilter.get(name, scope)
      return rawTools.get(name)
    },
    getAll(scope) {
      if (scope !== undefined && hostFilter !== undefined) return hostFilter.getAll(scope)
      return rawTools.getAll()
    },
    setHosts(registry) {
      assert.equal(hostFilter, undefined, 'one host filter per scope')
      hostFilter = registry
      hostFilters.push(registry)
      const undo = registry.include({
        get: (name) => rawTools.get(name),
        getAll: () => rawTools.getAll(),
      })
      return () => {
        if (hostFilter === registry) hostFilter = undefined
        undo?.()
      }
    },
    restrict(filter) {
      restrictions.push({ kind: 'restrict', filter })
      // Real DSH emits an unfiltered `tools/change` on every restriction
      // registration and lift; the stub mirrors that so reentrancy bugs fail
      // the logic tests instead of only appearing at runtime.
      handlers.get('tools/change')?.()
      let active = true
      return () => {
        if (!active) return
        active = false
        restrictions.push({ kind: 'lift', filter })
        handlers.get('tools/change')?.()
      }
    },
  }

  const agent = {
    session,
    ctx: {
      tools,
      effect(callback, label) {
        const cleanup = callback()
        return () => { cleanup?.(); void label }
      },
      inject(deps, callback) {
        assert.deepEqual(deps, ['commands'])
        callback({
          commands: {
            register(definition) {
              agentCommands.push(definition)
              return () => {}
            },
          },
        })
        return () => {}
      },
    },
  }

  const ctx = {
    logger: { warn() {} },
    tools,
    get(name) {
      if (name !== 'agentTeams' || !agentTeamsAvailable) return undefined
      return { isEnabled: () => teamActive }
    },
    systemPrompt: {
      variable(name, provider) {
        variables.set(name, provider)
        return () => {}
      },
    },
    sessionProjections: {
      async register(definition) {
        projectionDefinition = definition
        return { stateOf: () => projected }
      },
    },
    permissionPresets: {
      current() { return current },
      set(_session, name) {
        permissionSets.push(name)
        current = name
      },
    },
    agents: {
      get(id) { return id === session.id ? agent : undefined },
    },
    effect(callback) {
      const cleanup = callback()
      return () => { cleanup?.() }
    },
    on(event, handler, options) {
      handlers.set(event, handler)
      handlerOptions.set(event, options)
      return () => {}
    },
    inject(deps, callback) {
      assert.deepEqual(deps, ['commands'])
      callback({
        commands: {
          register(definition) {
            commands.push(definition)
            return () => {}
          },
        },
      })
      return () => {}
    },
  }

  /** Mirror the command runner: log run, invoke the handler, log done. */
  function runCommand(name, args, options = {}) {
    const definition = commands.find(entry => entry.name === name)
    assert.ok(definition, `missing command /${name}`)
    const commandId = `cmd-${++commandCounter}`
    session.append('command/run', { commandId, name, args, source: { kind: 'user' } })
    const result = definition.handler({ agent, rawInput: args })
    const kind = options.kind ?? (result?.kind === 'success' ? 'success' : 'error')
    session.append('command/done', {
      commandId,
      kind,
      text: result?.text ?? '',
    })
    return result
  }

  return {
    ctx,
    agent,
    session,
    events,
    commands,
    agentCommands,
    permissionSets,
    restrictions,
    hostFilters,
    handlers,
    handlerOptions,
    variables,
    runCommand,
    get projection() { return projected },
    get projectionDefinition() { return projectionDefinition },
    get teamEnabled() { return teamActive },
    setTeam(enabled) {
      teamActive = enabled === true
      const handler = handlers.get('session/event')
      handler?.(session, { type: 'team/mode', data: { enabled: teamActive } })
    },
    registerTool(name) { available.add(name) },
    removeTool(name) { available.delete(name) },
    get current() { return current },
  }
}

/** Run the plugin body against one harness. */
async function boot(options) {
  const h = harness(options)
  await preset.apply(h.ctx)
  return h
}

/** Find one registered slash command by name. */
function command(list, name) {
  const found = list.find(definition => definition.name === name)
  assert.ok(found, `missing command /${name}`)
  return found
}

const WOLFRAM_EVALUATOR = 'mcp__WolframLanguage__WolframLanguageEvaluator'
const WOLFRAM_CONTEXT = 'mcp__WolframLanguage__WolframLanguageContext'
const TEST_TOOL = 'custom_test_tool'
const TEST_TOOL_2 = 'custom_test_tool_two'
const TEAM_DIRECT_TOOLS = ['subagent', 'subagent_fork', 'send_message', 'list_agents', 'wait_agent']

// 1. Fresh Agent: read-only permission and both built-in advanced tools hidden.
// Without Wolfram tools there is no Wolfram deny entry, and the projection is
// the empty command-derived state.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.permissionSets, ['read-only'], 'fresh chat should pin read-only')
  assert.equal(h.restrictions.length, 1, 'one restriction should be installed')
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search'] })
  assert.ok(command(h.commands, 'chat-tools'), '/chat-tools should be registered in the preset scope')
  assert.ok(command(h.commands, 'permission'), '/permission should be registered in the preset scope')
  assert.deepEqual(h.projection, { shell: false, webSearch: false, custom: {}, pending: {} })
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '', 'no guidance when Wolfram is off')
  assert.equal(h.variables.get('chat_team_guidance')({ agent: h.agent }), '', 'no team guidance while Team is off')
  assert.deepEqual(h.events, [], 'the plugin must not append plugin-defined session events')
}

// 2. Resumed Agent keeps an allowed permission; a wider one is corrected.
{
  const h = await boot({ current: 'workspace-write' })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'resume' })
  assert.deepEqual(h.permissionSets, [], 'resume should preserve workspace-write')
}
{
  const h = await boot({ current: 'danger-full-access' })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'resume' })
  assert.deepEqual(h.permissionSets, ['read-only'], 'resume with a wider preset should be corrected')
}

// 3. `/chat-tools mode shell` is persisted through command/run + command/done
// and lifts only the shell mask.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  const result = h.runCommand('chat-tools', ' mode shell')
  assert.equal(result.kind, 'success')
  assert.deepEqual(h.events.map(event => event.type), ['command/run', 'command/done'])
  assert.deepEqual(h.events[0].data, {
    commandId: 'cmd-1',
    name: 'chat-tools',
    args: ' mode shell',
    source: { kind: 'user' },
  })
  assert.equal(h.events[1].data.kind, 'success')
  assert.deepEqual(h.projection, { shell: true, webSearch: false, custom: {}, pending: {} })
  assert.deepEqual(h.restrictions.at(-2), { kind: 'lift', filter: { deny: ['bash', 'web_search'] } })
  assert.deepEqual(h.restrictions.at(-1), { kind: 'restrict', filter: { deny: ['web_search'] } })
}

// 4. The projection folds known command events, ignores other events, and has
// no plugin-defined event vocabulary.
{
  const h = await boot()
  const definition = h.projectionDefinition
  assert.equal(definition.stateVersion, 3, 'config-pack state is stateVersion 3')
  const initial = { shell: false, webSearch: false, custom: {}, pending: {} }
  const running = definition.apply(initial, {
    type: 'command/run',
    data: { commandId: 'cmd-9', name: 'chat-tools', args: ' mode both', source: { kind: 'user' } },
  })
  assert.deepEqual(running, { ...initial, pending: { 'cmd-9': ' mode both' } })
  const done = definition.apply(running, {
    type: 'command/done',
    data: { commandId: 'cmd-9', kind: 'success', text: 'ok' },
  })
  assert.deepEqual(done, { shell: true, webSearch: true, custom: {}, pending: {} })
  assert.deepEqual(definition.wire.view(done), { shell: true, webSearch: true, custom: {} })

  // A failed command removes its pending entry without changing the flags.
  const failedRun = definition.apply(initial, {
    type: 'command/run',
    data: { commandId: 'cmd-10', name: 'chat-tools', args: ' wolfram on', source: { kind: 'user' } },
  })
  assert.deepEqual(
    definition.apply(failedRun, { type: 'command/done', data: { commandId: 'cmd-10', kind: 'error', text: 'no' } }),
    initial,
  )

  // A report (no arguments) succeeds but changes nothing.
  const reportRun = definition.apply(initial, {
    type: 'command/run',
    data: { commandId: 'cmd-11', name: 'chat-tools', args: '', source: { kind: 'user' } },
  })
  assert.deepEqual(
    definition.apply(reportRun, { type: 'command/done', data: { commandId: 'cmd-11', kind: 'success', text: 'ok' } }),
    initial,
  )

  // Other commands and old plugin-defined events are ignored by reference.
  assert.equal(definition.apply(initial, { type: 'command/run', data: { name: 'permission' } }), initial)
  assert.equal(definition.apply(initial, { type: 'chat-mode/tools', data: { shell: true } }), initial)
  assert.equal(definition.apply(initial, { type: 'chat-mode/availability', data: { availability: {} } }), initial)

  // Historical state (pre-v3) normalizes without the removed availability map
  // and migrates the old top-level wolfram flag into the custom map.
  assert.deepEqual(definition.stateSchema.parse({ shell: true, webSearch: false }), {
    shell: true,
    webSearch: false,
    custom: {},
    pending: {},
  })
  assert.deepEqual(definition.stateSchema.parse({ shell: true, webSearch: false, wolfram: true }), {
    shell: true,
    webSearch: false,
    custom: { wolfram: true },
    pending: {},
  })
  assert.throws(() => definition.stateSchema.parse(null))
  assert.throws(() => definition.stateSchema.parse({ shell: 'yes', webSearch: false }))
  assert.throws(() => definition.stateSchema.parse({ shell: false, webSearch: false, pending: { cmd: 1 } }))
  assert.throws(() => definition.stateSchema.parse({ shell: false, webSearch: false, custom: { 'Bad Id': true } }))
}

// 5. `/permission` refuses full access and accepts the two allowed presets.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  const refused = h.runCommand('permission', ' danger-full-access')
  assert.equal(refused.kind, 'error')
  assert.deepEqual(h.permissionSets, ['read-only'], 'refusal must not change the permission')
  const accepted = h.runCommand('permission', ' workspace-write')
  assert.equal(accepted.kind, 'success')
  assert.deepEqual(h.permissionSets, ['read-only', 'workspace-write'])
}

// 6. The pre-execute guard denies a disabled gated tool and allows an enabled one.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: 'bash' }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /Shell 命令/u)
  h.runCommand('chat-tools', ' mode shell')
  const allowed = await guard({ agent: h.agent, name: 'bash' }, async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')
  const webDenied = await guard({ agent: h.agent, name: 'web_search' }, async () => ({ kind: 'allow' }))
  assert.equal(webDenied.kind, 'deny')
}

// 7. The creation listener is prepend, and a late tool registration is caught by tools/change.
{
  const h = await boot({ tools: [] })
  assert.equal(h.handlerOptions.get('agent/created')?.prepend, true, 'creation listener should run before ordinary observers')
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.equal(h.restrictions.length, 0, 'nothing to restrict before the tools register')
  h.registerTool('bash')
  h.registerTool('web_search')
  h.handlers.get('tools/change')()
  assert.equal(h.restrictions.at(-1).kind, 'restrict')
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
}

// 8. Switching an already-created Agent to Chat applies the restriction from
// the selection event, before the next tools.resolve().
{
  const h = await boot()
  assert.equal(h.restrictions.length, 0, 'no restriction before the switch')
  h.handlers.get('session/event')(
    h.session,
    { type: 'agent-preset/selected', data: { agentPreset: 'chat' } },
  )
  assert.equal(h.restrictions.length, 1, 'switch should apply the restriction')
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search'] })
}

// 9. Wolfram tools appear: the default pack is discovered, denied by default,
// enabled through the command path, and the guidance follows the projected flags.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search'] })

  h.registerTool(WOLFRAM_EVALUATOR)
  h.registerTool(WOLFRAM_CONTEXT)
  h.handlers.get('tools/change')()
  assert.deepEqual(h.restrictions.at(-1).filter, {
    deny: ['bash', 'web_search', WOLFRAM_EVALUATOR, WOLFRAM_CONTEXT],
  })

  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: WOLFRAM_EVALUATOR }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /Wolfram/u)

  const enabled = h.runCommand('chat-tools', ' wolfram on')
  assert.equal(enabled.kind, 'success')
  assert.deepEqual(h.projection, {
    shell: false,
    webSearch: false,
    custom: { wolfram: true },
    pending: {},
  })
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  const allowed = await guard({ agent: h.agent, name: WOLFRAM_EVALUATOR }, async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /Wolfram 工具/u)
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /wolfram-language/u)

  const disabled = h.runCommand('chat-tools', ' wolfram off')
  assert.equal(disabled.kind, 'success')
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '')
  assert.deepEqual(h.restrictions.at(-1).filter, {
    deny: ['bash', 'web_search', WOLFRAM_EVALUATOR, WOLFRAM_CONTEXT],
  })
}

// 10. Wolfram tools disappear: the next restriction drops the now-unknown
// names instead of throwing, and enabling the pack returns an error.
{
  const h = await boot({ tools: ['bash', 'web_search', WOLFRAM_EVALUATOR] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search', WOLFRAM_EVALUATOR] })

  h.removeTool(WOLFRAM_EVALUATOR)
  h.handlers.get('tools/change')()
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  const rejected = h.runCommand('chat-tools', ' wolfram on')
  assert.equal(rejected.kind, 'error')
  assert.match(rejected.text, /not available/u)
  assert.deepEqual(h.projection, { shell: false, webSearch: false, custom: {}, pending: {} })
}

// 11. Switching away from Chat disposes the restriction and stops replays.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  const before = h.restrictions.length
  h.handlers.get('session/event')(
    h.session,
    { type: 'agent-preset/selected', data: { agentPreset: 'standard' } },
  )
  assert.equal(h.restrictions.length, before + 1, 'switching away should lift the restriction')
  assert.equal(h.restrictions.at(-1).kind, 'lift')
  h.handlers.get('tools/change')()
  assert.equal(h.restrictions.length, before + 1, 'no restriction should be replayed after the switch')
}

// 12. The registry's global selection event is the fallback cleanup path for a
// switch that the preset revision's own session/event listener does not observe.
{
  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  const before = h.restrictions.length
  h.handlers.get('agent-preset/selected')('s1', 'standard')
  assert.equal(h.restrictions.length, before + 1, 'global selection should lift the restriction')
  h.handlers.get('tools/change')()
  assert.equal(h.restrictions.length, before + 1, 'global cleanup should stop replays')
}

// 13. A real log sequence replays to the same state from scratch.
{
  const h = await boot()
  const definition = h.projectionDefinition
  let state = definition.init()
  const sequence = [
    { type: 'command/run', data: { commandId: 'cmd-1', name: 'chat-tools', args: ' wolfram on', source: { kind: 'user' } } },
    { type: 'command/done', data: { commandId: 'cmd-1', kind: 'success', text: 'ok' } },
    { type: 'command/run', data: { commandId: 'cmd-2', name: 'chat-tools', args: ' mode both', source: { kind: 'user' } } },
    { type: 'command/done', data: { commandId: 'cmd-2', kind: 'success', text: 'ok' } },
  ]
  for (const event of sequence) state = definition.apply(state, event)
  assert.deepEqual(state, { shell: true, webSearch: true, custom: {}, pending: {} })
}

// 14. A user-created config pack joins the deny list, can be enabled, and its
// guidance follows the same rule. Hiding suspends tools and guidance without
// losing the saved per-session choice; showing it restores both.
{
  const defaultDoc = configModule.defaultConfig()
  setConfig({
    version: 1,
    tools: [
      ...defaultDoc.tools,
      {
        id: 'pack-workdir',
        label: '团队任务',
        icon: 'default',
        tools: [TEST_TOOL],
        guidance: '团队任务工具：\n- 仅在用户要求时使用。',
      },
    ],
  })

  const h = await boot({ tools: ['bash', 'web_search', TEST_TOOL] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search', TEST_TOOL] })

  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: TEST_TOOL }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /团队任务/u)

  const enabled = h.runCommand('chat-tools', ' pack-workdir on')
  assert.equal(enabled.kind, 'success')
  assert.deepEqual(h.projection.custom, { 'pack-workdir': true })
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /团队任务工具/u)

  const hidden = configModule.updateToolPack(
    configModule.getToolsConfig().config,
    'pack-workdir',
    { hidden: true },
  )
  assert.equal(hidden.ok, true)
  setConfig(hidden.config)
  h.handlers.get('chat-mode/config-changed')()
  assert.deepEqual(h.projection.custom, { 'pack-workdir': true }, 'hiding must not rewrite the session choice')
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search', TEST_TOOL] })
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '')
  const rejected = h.runCommand('chat-tools', ' pack-workdir on')
  assert.equal(rejected.kind, 'error')
  assert.match(rejected.text, /hidden/u)

  const shown = configModule.updateToolPack(
    configModule.getToolsConfig().config,
    'pack-workdir',
    { hidden: false },
  )
  assert.equal(shown.ok, true)
  setConfig(shown.config)
  h.handlers.get('chat-mode/config-changed')()
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /团队任务工具/u)

  resetConfig()
}

// 15. Editing a pack's guidance through the same update path changes the next
// prompt assembly immediately.
{
  resetConfig()
  const h = await boot({ tools: ['bash', 'web_search', WOLFRAM_EVALUATOR] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  h.runCommand('chat-tools', ' wolfram on')
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /Wolfram 工具/u)

  const updated = configModule.updateToolPack(
    configModule.getToolsConfig().config,
    'wolfram',
    { guidance: '自定义 Wolfram 指引：仅在复杂计算时调用。' },
  )
  assert.equal(updated.ok, true)
  setConfig(updated.config)
  h.handlers.get('chat-mode/config-changed')()
  const guidance = h.variables.get('chat_tool_guidance')({ agent: h.agent })
  assert.match(guidance, /^自定义 Wolfram 指引：仅在复杂计算时调用。/u)
  // The Wolfram pack declares skills, so the platform catalog note follows the
  // pack guidance in the same `chat_tool_guidance` block.
  assert.match(guidance, /技能目录（skill catalog）/u)
  resetConfig()
}

// 16. An invalid configuration file falls back to the default Wolfram pack and
// reports an error instead of throwing into Agent creation or command handling.
{
  const path = configModule.resolveConfigPath()
  writeFileSync(path, '{not json', 'utf8')
  configModule.invalidateConfigCache()
  const snapshot = configModule.getToolsConfig()
  assert.equal(snapshot.exists, true)
  assert.match(snapshot.error, /JSON/u)
  assert.equal(snapshot.config.tools[0].id, 'wolfram')

  const h = await boot()
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, { deny: ['bash', 'web_search'] })
  const report = h.runCommand('chat-tools', '')
  assert.equal(report.kind, 'success')
  assert.match(report.text, /wolfram=unavailable/u)
  resetConfig()
}

// 17. Host-provided tools that the chat composition always injects are never
// configurable: the settings page candidate list hides them and the config
// validator rejects a hand-edited entry.
{
  for (const name of configModule.ALWAYS_INJECTED_TOOL_NAMES) {
    const rejected = configModule.normalizeConfig({
      version: 1,
      tools: [{ id: 'pack-host', label: `Host ${name}`, icon: 'default', tools: [name] }],
    })
    assert.equal(rejected.ok, false, `${name} must be rejected`)
    assert.match(configModule.errorText(rejected.errors), /始终注入/u)
  }
}

// 17b. Agent Teams owns its task-board and subagent tools. They cannot be
// repackaged as custom tools, and a pack prefix cannot claim the family.
{
  for (const name of configModule.COLLABORATION_TOOL_NAMES) {
    const byName = configModule.normalizeConfig({
      version: 1,
      tools: [{ id: 'pack-team', label: 'Team', icon: 'default', tools: [name] }],
    })
    assert.equal(byName.ok, false, `${name} must be reserved`)
    assert.match(configModule.errorText(byName.errors), /协作能力/u)

    const byPrefix = configModule.normalizeConfig({
      version: 1,
      tools: [{ id: 'pack-team-prefix', label: 'Team prefix', icon: 'default', prefix: name }],
    })
    assert.equal(byPrefix.ok, false, `${name} prefix must be reserved`)
    assert.match(configModule.errorText(byPrefix.errors), /协作能力/u)

    const appended = configModule.appendToolPack(configModule.defaultConfig(), {
      label: `Team ${name}`,
      tools: [name],
    })
    assert.equal(appended.ok, false, `${name} must be rejected when adding a pack`)
    assert.match(configModule.errorText(appended.errors), /协作能力/u)
  }
  const broadPrefix = configModule.normalizeConfig({
    version: 1,
    tools: [{ id: 'pack-team-broad', label: 'Team broad', icon: 'default', prefix: 'team_task_' }],
  })
  assert.equal(broadPrefix.ok, false, 'a prefix covering team tools must be reserved')
  assert.match(configModule.errorText(broadPrefix.errors), /协作能力/u)
}

// 18. The mounted `skill` tool follows the pack-level skills declaration: the
// default Wolfram pack declares it, so the tool and catalog stay hidden while
// the pack is off and become visible once it is enabled. The platform catalog
// note joins `chat_tool_guidance` in the same step.
{
  const SKILL = configModule.SKILL_TOOL_NAME
  const h = await boot({ tools: ['bash', 'web_search', SKILL, WOLFRAM_EVALUATOR] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, {
    deny: ['bash', 'web_search', WOLFRAM_EVALUATOR, SKILL],
  })

  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: SKILL }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /skill/u)

  const enabled = h.runCommand('chat-tools', ' wolfram on')
  assert.equal(enabled.kind, 'success')
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  const allowed = await guard({ agent: h.agent, name: SKILL }, async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')

  const guidance = h.variables.get('chat_tool_guidance')({ agent: h.agent })
  assert.match(guidance, /Wolfram 工具/u)
  assert.match(guidance, /技能目录（skill catalog）/u)
  assert.match(guidance, /全局所有可用技能/u)
  assert.match(guidance, /应当忽略/u)

  const disabled = h.runCommand('chat-tools', ' wolfram off')
  assert.equal(disabled.kind, 'success')
  assert.deepEqual(h.restrictions.at(-1).filter, {
    deny: ['bash', 'web_search', WOLFRAM_EVALUATOR, SKILL],
  })
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '')
}

// 19. `skills` is a generic custom-pack field, not a Wolfram special case: a
// non-Wolfram pack that declares it enables the loader, and packs without the
// declaration never do.
{
  const SKILL = configModule.SKILL_TOOL_NAME
  const defaultDoc = configModule.defaultConfig()
  setConfig({
    version: 1,
    tools: [
      ...defaultDoc.tools,
      {
        id: 'pack-skills',
        label: '技能包',
        icon: 'default',
        tools: [TEST_TOOL],
        skills: true,
        guidance: '技能包：仅在任务需要时使用。',
      },
      {
        id: 'pack-plain',
        label: '普通包',
        icon: 'default',
        tools: [TEST_TOOL_2],
      },
    ],
  })

  const h = await boot({ tools: ['bash', 'web_search', SKILL, TEST_TOOL, TEST_TOOL_2] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.ok(h.restrictions[0].filter.deny.includes(SKILL), 'skills stay gated initially')

  const plain = h.runCommand('chat-tools', ' pack-plain on')
  assert.equal(plain.kind, 'success')
  assert.ok(h.restrictions.at(-1).filter.deny.includes(SKILL), 'a pack without skills must not reveal the loader')
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '')

  h.runCommand('chat-tools', ' pack-plain off')
  const skills = h.runCommand('chat-tools', ' pack-skills on')
  assert.equal(skills.kind, 'success')
  assert.ok(!h.restrictions.at(-1).filter.deny.includes(SKILL), 'a skills pack lifts the loader mask')
  const guidance = h.variables.get('chat_tool_guidance')({ agent: h.agent })
  assert.match(guidance, /技能包：仅在任务需要时使用。/u)
  assert.match(guidance, /技能目录（skill catalog）/u)

  // Hiding the skills pack suspends the loader and the note again.
  const hidden = configModule.updateToolPack(
    configModule.getToolsConfig().config,
    'pack-skills',
    { hidden: true },
  )
  assert.equal(hidden.ok, true)
  setConfig(hidden.config)
  h.handlers.get('chat-mode/config-changed')()
  assert.ok(h.restrictions.at(-1).filter.deny.includes(SKILL), 'a hidden skills pack must gate the loader')
  assert.equal(h.variables.get('chat_tool_guidance')({ agent: h.agent }), '')
  resetConfig()
}

// 20. Configuration contract for the pack-level `skills` flag: the shipped
// Wolfram pack defaults to true (including legacy documents without the field),
// every other pack opts in, a non-boolean value is rejected, and packs cannot
// claim the composition-owned `skill` tool by name.
{
  const defaultDoc = configModule.defaultConfig()
  assert.equal(defaultDoc.tools[0].id, 'wolfram')
  assert.equal(defaultDoc.tools[0].skills, true)

  const legacy = configModule.normalizeConfig({
    version: 1,
    tools: [
      { id: 'wolfram', label: 'Wolfram', icon: 'wolfram', prefix: configModule.WOLFRAM_PREFIX },
      { id: 'pack-x', label: 'X', icon: 'default', tools: [TEST_TOOL] },
    ],
  })
  assert.equal(legacy.ok, true)
  assert.equal(legacy.config.tools[0].skills, true, 'legacy Wolfram pack keeps catalog access')
  assert.equal(legacy.config.tools[1].skills, false, 'other packs default to no catalog access')

  const bad = configModule.normalizeConfig({
    version: 1,
    tools: [{ id: 'pack-y', label: 'Y', icon: 'default', tools: [TEST_TOOL_2], skills: 'yes' }],
  })
  assert.equal(bad.ok, false)
  assert.match(configModule.errorText(bad.errors), /skills/u)

  const claimed = configModule.normalizeConfig({
    version: 1,
    tools: [{ id: 'pack-z', label: 'Z', icon: 'default', tools: [configModule.SKILL_TOOL_NAME] }],
  })
  assert.equal(claimed.ok, false, 'the skill tool is owned by the composition')
  assert.match(configModule.errorText(claimed.errors), /内置工具/u)

  // The settings page can declare the flag while adding a pack; the default
  // stays off and a non-boolean value is rejected.
  const appended = configModule.appendToolPack(configModule.defaultConfig(), {
    label: '带技能包',
    tools: [TEST_TOOL],
    skills: true,
  })
  assert.equal(appended.ok, true, appended.errors === undefined ? '' : configModule.errorText(appended.errors))
  assert.equal(appended.pack.skills, true)

  const appendedDefault = configModule.appendToolPack(configModule.defaultConfig(), {
    label: '普通包',
    tools: [TEST_TOOL],
  })
  assert.equal(appendedDefault.ok, true)
  assert.equal(appendedDefault.pack.skills, false)

  const appendedBad = configModule.appendToolPack(configModule.defaultConfig(), {
    label: '坏包',
    tools: [TEST_TOOL],
    skills: 'yes',
  })
  assert.equal(appendedBad.ok, false)
  assert.match(configModule.errorText(appendedBad.errors), /skills/u)
}

// 21. The settings-facing skills toggle takes effect through the same
// config-changed path: enabling it reveals the loader for an already-enabled
// pack, clearing it hides the loader again, and a non-boolean is rejected.
{
  resetConfig()
  const SKILL = configModule.SKILL_TOOL_NAME
  const h = await boot({ tools: ['bash', 'web_search', SKILL, WOLFRAM_EVALUATOR] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  h.runCommand('chat-tools', ' wolfram on')
  assert.ok(!h.restrictions.at(-1).filter.deny.includes(SKILL), 'the default skills pack reveals the loader')
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /技能目录/u)

  const off = configModule.updateToolPack(configModule.getToolsConfig().config, 'wolfram', { skills: false })
  assert.equal(off.ok, true, off.errors === undefined ? '' : configModule.errorText(off.errors))
  setConfig(off.config)
  h.handlers.get('chat-mode/config-changed')()
  assert.ok(h.restrictions.at(-1).filter.deny.includes(SKILL), 'clearing skills hides the loader immediately')
  assert.doesNotMatch(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /技能目录/u)

  const on = configModule.updateToolPack(configModule.getToolsConfig().config, 'wolfram', { skills: true })
  assert.equal(on.ok, true, on.errors === undefined ? '' : configModule.errorText(on.errors))
  setConfig(on.config)
  h.handlers.get('chat-mode/config-changed')()
  assert.ok(!h.restrictions.at(-1).filter.deny.includes(SKILL), 'restoring skills reveals the loader again')
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /技能目录/u)

  const bad = configModule.updateToolPack(configModule.getToolsConfig().config, 'wolfram', { skills: 'yes' })
  assert.equal(bad.ok, false)
  assert.match(configModule.errorText(bad.errors), /skills/u)
  resetConfig()
}

// 22. The preset-scope host filter removes every Host-injected tool that chat
// does not use, from both `get()` and `getAll()` view of a scoped request. The
// unscoped discovery view (used to find configurable pack tools) stays intact.
{
  resetConfig()
  const blocked = [...configModule.ALWAYS_INJECTED_TOOL_NAMES]
  for (const name of [
    'cua_run_code',
    'timeline_tree',
    'timeline_tasks',
    'timeline_pull',
    'timeline_read',
    'timeline_reply',
    'list_mcp_resource_templates',
    'list_mcp_resources',
    'load_workspace_dependencies',
    'read_mcp_resource',
  ]) {
    assert.ok(blocked.includes(name), `${name} must be in the fixed host filter list`)
  }
  assert.ok(!blocked.includes('working_directory'), 'working_directory is not a 0.3.0 tool')
  const allowed = ['bash', 'web_search', 'read', 'team_task_create', WOLFRAM_EVALUATOR]
  const h = await boot({ tools: [...allowed, ...blocked] })
  assert.equal(h.hostFilters.length, 1, 'preset apply installs one host filter')
  const registry = h.hostFilters[0]
  const scopedNames = registry.getAll('agent-scope').map(tool => tool.name)
  for (const name of blocked) assert.ok(!scopedNames.includes(name), `${name} must be filtered from getAll`)
  for (const name of allowed) assert.ok(scopedNames.includes(name), `${name} must stay visible`)
  for (const name of blocked) assert.equal(registry.get(name, 'agent-scope'), undefined, `${name} must be filtered from get`)
  assert.ok(registry.get('read', 'agent-scope'), 'ordinary tools stay visible through the filter')
  assert.equal(h.agent.ctx.tools.get('cua_run_code', h.agent), undefined)
  for (const name of blocked) assert.ok(!h.agent.ctx.tools.getAll(h.agent).some(tool => tool.name === name))
  assert.ok(h.ctx.tools.getAll().some(tool => tool.name === 'cua_run_code'), 'unscoped discovery remains unfiltered')
  assert.ok(h.agent.ctx.tools.getAll(h.agent).some(tool => tool.name === WOLFRAM_EVALUATOR),
    'Wolfram MCP tools stay visible to chat scopes after the MCP resource tools are filtered')
  assert.ok(h.ctx.tools.getAll().some(tool => tool.name === WOLFRAM_EVALUATOR),
    'Wolfram availability discovery stays intact in the unscoped view')

  // The host filter does not replace the pack restrict(): those remain unaffected.
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.ok(h.restrictions.length > 0)
  for (const name of blocked) assert.ok(!h.restrictions[0].filter.deny.includes(name))
  resetConfig()
}

// 23. Timeline's runtime-context entries never reach a chat prompt assembly,
// while unrelated contexts (for example the working directory) stay present.
{
  const h = await boot()
  const assemble = h.handlers.get('system-prompt/assemble')
  assert.equal(typeof assemble, 'function', 'preset registers a prompt-assembly filter')
  const presentation = {
    sections: [{ name: 'persona', order: 0, text: 'persona' }],
    contexts: [
      { name: 'timeline:state', text: 'tree state' },
      { name: 'timeline:maintenance', text: 'checkpoint' },
      { name: 'working-directory:current', text: 'cwd' },
    ],
    variables: {},
  }
  const filtered = await assemble({ sections: [], contexts: [], variables: {} }, { agent: h.agent }, async () => presentation)
  assert.deepEqual(filtered.contexts.map(context => context.name), ['working-directory:current'])
  assert.deepEqual(filtered.sections.map(section => section.name), ['persona'])
  const unchanged = await assemble({ sections: [], contexts: [], variables: {} }, { agent: h.agent }, async () => ({
    sections: [],
    contexts: [{ name: 'working-directory:current', text: 'cwd' }],
    variables: {},
  }))
  assert.deepEqual(unchanged.contexts.map(context => context.name), ['working-directory:current'])
}

// 24. Timeline's automatic priority notice is removed from the pre-step
// decision for chat, while user messages and ordinary messages pass through.
{
  const h = await boot()
  const preStep = h.handlers.get('agent/pre-step')
  assert.equal(typeof preStep, 'function')
  const notice = { id: 'notice', source: { kind: 'timeline-priority' }, content: [] }
  const user = { id: 'user', source: { kind: 'user' }, content: [] }
  const decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [notice, user] }))
  assert.equal(decision.kind, 'enter')
  assert.deepEqual(decision.messages.map(message => message.id), ['user'])
  const untouched = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user] }))
  assert.deepEqual(untouched.messages.map(message => message.id), ['user'])
  const rejected = await preStep({ agent: h.agent }, async () => ({ kind: 'reject' }))
  assert.equal(rejected.kind, 'reject')
}

// 25. DSH 0.3's tool-skill publishes the skill catalog from its registration
// scope, not from `skill` tool visibility. The chat gate must therefore wrap
// that listener (prepend), drop a catalog produced while no skills-enabled
// pack is active, keep it while one is active, and retire an earlier published
// catalog with one empty replacement when the pack is turned off or hidden.
{
  resetConfig()
  const SKILL = configModule.SKILL_TOOL_NAME
  const h = await boot({ tools: ['bash', 'web_search', SKILL, WOLFRAM_EVALUATOR] })
  assert.equal(h.handlerOptions.get('agent/pre-step')?.prepend, true,
    'the catalog gate must be the outermost pre-step wrapper around tool-skill')
  const preStep = h.handlers.get('agent/pre-step')
  const user = { id: 'user', source: { kind: 'user' }, content: [] }
  const catalog = {
    id: 'catalog',
    source: {
      kind: 'skill-catalog',
      form: 'catalog',
      entries: [{ name: 'wolfram-language', description: 'Wolfram Language' }],
    },
    content: [{ type: 'text', text: '<available_skills>wolfram-language</available_skills>' }],
  }

  let decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user, catalog] }))
  assert.deepEqual(decision.messages, [user], 'a catalog injected while the default pack is off must be dropped')

  h.runCommand('chat-tools', ' wolfram on')
  decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user, catalog] }))
  assert.deepEqual(decision.messages, [user, catalog], 'an enabled skills-enabled pack keeps the catalog')

  // The agent loop appends the enter-decision messages to the session surface.
  h.session.append('user/message', catalog)
  h.runCommand('chat-tools', ' wolfram off')
  decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user, catalog] }))
  assert.equal(decision.messages.includes(user), true)
  assert.equal(decision.messages.includes(catalog), false, 'the disabled pack still drops the injected catalog')
  const retired = decision.messages.find(message => message.source?.kind === 'skill-catalog')
  assert.ok(retired, 'turning the pack off retires the earlier non-empty catalog')
  assert.equal(retired.role, 'user')
  assert.deepEqual(retired.source, { kind: 'skill-catalog', form: 'catalog', update: true, entries: [] })
  assert.match(retired.content[0].text, /No skills are currently available through the `skill` tool/u)
  assert.deepEqual(decision.messages.map(message => message.id), ['user', retired.id])

  h.session.append('user/message', retired)
  decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user, catalog] }))
  assert.deepEqual(decision.messages, [user], 'the empty replacement is one-shot and the catalog stays gated')
  decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user] }))
  assert.equal(decision.messages.some(message => message.source?.kind === 'skill-catalog'), false,
    'a disabled session never receives another catalog or replacement')

  // Hiding a skills-enabled pack has the same effect as turning it off.
  h.runCommand('chat-tools', ' wolfram on')
  h.session.append('user/message', catalog)
  const hidden = configModule.updateToolPack(configModule.getToolsConfig().config, 'wolfram', { hidden: true })
  assert.equal(hidden.ok, true, hidden.errors === undefined ? '' : configModule.errorText(hidden.errors))
  setConfig(hidden.config)
  h.handlers.get('chat-mode/config-changed')()
  decision = await preStep({ agent: h.agent }, async () => ({ kind: 'enter', messages: [user, catalog] }))
  assert.deepEqual(decision.messages.filter(message => message.source?.kind === 'skill-catalog')
    .map(message => message.source), [{ kind: 'skill-catalog', form: 'catalog', update: true, entries: [] }],
  'hiding the skills pack retires its published catalog too')
  resetConfig()
}

// 26. Standard Agent Teams mode owns the collaboration tools. With Team off
// the mounted subagent tools are hidden, their calls are guarded, and the
// separate team prompt is empty; enabling the root mode reveals the tools and
// the prompt together, and disabling it restores the masks.
{
  resetConfig()
  const h = await boot({ tools: ['bash', 'web_search', ...TEAM_DIRECT_TOOLS] })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, {
    deny: ['bash', 'web_search', ...TEAM_DIRECT_TOOLS],
  })
  assert.equal(h.variables.get('chat_team_guidance')({ agent: h.agent }), '')
  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: 'subagent' }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
  assert.match(denied.reason, /智能体团队协作/u)

  h.setTeam(true)
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  assert.equal(
    h.variables.get('chat_team_guidance')({ agent: h.agent }),
    teamPrompt.CHAT_TEAM_GUIDANCE,
  )
  const allowed = await guard({ agent: h.agent, name: 'subagent' }, async () => ({ kind: 'allow' }))
  assert.equal(allowed.kind, 'allow')

  h.setTeam(false)
  assert.deepEqual(h.restrictions.at(-1).filter, {
    deny: ['bash', 'web_search', ...TEAM_DIRECT_TOOLS],
  })
  assert.equal(h.variables.get('chat_team_guidance')({ agent: h.agent }), '')
}

// 26b. A root Session that starts with Team mode on gets the collaboration
// tools and prompt without a toggle event, and the prompt stays independent of
// the custom-tool guidance variable.
{
  resetConfig()
  const h = await boot({
    tools: ['bash', 'web_search', WOLFRAM_EVALUATOR, ...TEAM_DIRECT_TOOLS],
    team: true,
  })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, {
    deny: ['bash', 'web_search', WOLFRAM_EVALUATOR],
  })
  assert.equal(
    h.variables.get('chat_team_guidance')({ agent: h.agent }),
    teamPrompt.CHAT_TEAM_GUIDANCE,
  )
  const enabled = h.runCommand('chat-tools', ' wolfram on')
  assert.equal(enabled.kind, 'success')
  assert.deepEqual(h.restrictions.at(-1).filter, { deny: ['bash', 'web_search'] })
  assert.match(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /Wolfram 工具/u)
  assert.doesNotMatch(h.variables.get('chat_tool_guidance')({ agent: h.agent }), /协作机制与团队职责/u)
  assert.match(h.variables.get('chat_team_guidance')({ agent: h.agent }), /协作机制与团队职责/u)
  assert.doesNotMatch(h.variables.get('chat_team_guidance')({ agent: h.agent }), /Wolfram 工具/u)
  resetConfig()
}

// 26c. Without the Host Team service, Chat still loads but the collaboration
// tools stay hidden and both the guard and prompt degrade safely.
{
  resetConfig()
  const h = await boot({
    tools: ['bash', 'web_search', ...TEAM_DIRECT_TOOLS],
    agentTeamsAvailable: false,
  })
  h.handlers.get('agent/created')({ agent: h.agent, source: 'startup' })
  assert.deepEqual(h.restrictions[0].filter, {
    deny: ['bash', 'web_search', ...TEAM_DIRECT_TOOLS],
  })
  assert.equal(h.variables.get('chat_team_guidance')({ agent: h.agent }), '')
  const guard = h.handlers.get('tools/pre-execute')
  const denied = await guard({ agent: h.agent, name: 'send_message' }, async () => ({ kind: 'allow' }))
  assert.equal(denied.kind, 'deny')
}

// 27. Legacy configs that already listed a Host collaboration tool are cleaned
// on read: unrelated packs survive, the reserved entry is reported, and a pack
// that only claimed reserved tools (or a reserved prefix) is dropped.
{
  resetConfig()
  const path = configModule.resolveConfigPath()
  writeFileSync(path, JSON.stringify({
    version: 1,
    tools: [
      ...configModule.defaultConfig().tools,
      { id: 'keep', label: 'Keep', icon: 'default', tools: [TEST_TOOL, 'team_task_create'], guidance: '' },
      { id: 'drop', label: 'Drop', icon: 'default', tools: ['send_message'] },
      { id: 'prefix', label: 'Prefix', icon: 'default', prefix: 'subagent' },
    ],
  }, null, 2), 'utf8')
  configModule.invalidateConfigCache()
  const snapshot = configModule.getToolsConfig()
  assert.equal(snapshot.error, null)
  assert.equal(snapshot.config.tools.length, 2, 'Wolfram and the unrelated pack survive')
  const kept = snapshot.config.tools.find(pack => pack.id === 'keep')
  assert.deepEqual(kept.tools, [TEST_TOOL])
  assert.equal(snapshot.config.tools.some(pack => pack.id === 'drop' || pack.id === 'prefix'), false)
  assert.match(snapshot.notice, /team_task_create/u)
  assert.match(snapshot.notice, /drop/u)
  assert.match(snapshot.notice, /prefix/u)
  resetConfig()
}

console.log('chat-mode preset: all logic checks passed')
