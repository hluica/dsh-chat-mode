/**
 * Host-half contract probe for the chat-mode bundle.
 *
 * The Host row owns the early session-level permission pin, the prompt
 * fallback, the owner-only tools API, and the `$DSH_HOME` configuration file.
 * The preset-scope plugin owns the Agent-level permission shadow, tool
 * restrictions, projection, and commands. The probe checks the entry id, the
 * patch shape, the preset identity, the restricted composition, the API
 * (state/tools/candidates/POST/PATCH), and the early pin's fresh/seeded/switch
 * branches.
 *
 * It redirects `DSH_HOME` to a temporary directory before importing the Host
 * half, so it never reads or writes the user's real configuration file.
 *
 * @module scripts/host-contract
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';

import { runProbe } from './lib/probe-runner.mjs';

/**
 * Assert the Host-half and declaration contract.
 * @param context - `{ root, patchId, check }`.
 * @returns `{ identity }` — the entry id compared against the bundle patch id.
 */
export async function probeHost({ root, patchId, check }) {
  const previousHome = process.env.DSH_HOME;
  const testHome = mkdtempSync(join(tmpdir(), 'dsh-chat-mode-probe-'));
  process.env.DSH_HOME = testHome;

  try {
    const mod = await import(pathToFileURL(join(root, 'index.js')).href);
    const config = await import(pathToFileURL(join(root, 'config.js')).href);

    check('exports apply()', typeof mod.apply === 'function');
    check('ENTRY_ID is the bundle patch id', mod.ENTRY_ID === 'dsh-chat-mode', JSON.stringify(mod.ENTRY_ID));
    check('ENTRY_ID matches the supplied patch id', patchId === '' || mod.ENTRY_ID === patchId, `${mod.ENTRY_ID} vs ${patchId}`);
    check('Host half injects permissionPresets', Array.isArray(mod.inject) && mod.inject.includes('permissionPresets'), JSON.stringify(mod.inject));
    check('Host half injects systemPrompt', Array.isArray(mod.inject) && mod.inject.includes('systemPrompt'), JSON.stringify(mod.inject));

    const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8');
    check('patch inserts the Host row', patch.includes('id: dsh-chat-mode') && patch.includes('@local/dsh-chat-mode'));
    check('patch declares the preset row', patch.includes('id: preset-chat'));
    check('preset id is chat', /id:\s*chat\b/u.test(patch));
    check('preset is order 5', /order:\s*5\b/u.test(patch));
    check('preset mounts the package preset half', patch.includes('@local/dsh-chat-mode/preset'));
    check('restricted file tools are off', patch.includes('write: false') && patch.includes('edit: false') && patch.includes('applyPatch: false'));
    check('read tool is on', patch.includes('read: true'));
    check('web search is registered (then gated)', patch.includes('search: true') && patch.includes('fetch: true'));
    check('tool-result-pruner is mounted', patch.includes('@deepseek-ai/dsh-compaction-tool-result-pruner'));
    check('one-shot bash tool is mounted', patch.includes('@deepseek-ai/dsh-tool-bash') && !patch.includes('@deepseek-ai/dsh-tool-bash-persistent'));
    check('one-shot pwsh tool is mounted', patch.includes('@deepseek-ai/dsh-tool-pwsh') && !patch.includes('@deepseek-ai/dsh-tool-pwsh-persistent'));
    check('persistent terminal is not mounted', !patch.includes('@deepseek-ai/dsh-terminal') && !patch.includes('persistent-shell'));
    check('shell tools disable background jobs', (patch.match(/enableRunInBackground: false/gu) ?? []).length === 2, patch);
    check('persona describes one-shot shell calls and escalation', patch.includes('一次性调用') && patch.includes('sandbox_permissions'));
    check('persona is complete', patch.includes('complete: true'));
    check('persona references the chat tool guidance variable', patch.includes('{{chat_tool_guidance}}'));
    check('persona references the separate Agent Teams guidance variable', patch.includes('{{chat_team_guidance}}'));
    check('preset mounts the standard subagent control tool', patch.includes("name: '@deepseek-ai/dsh-tool-subagent-control'"));
    check('preset mounts the standard spawn and fork subagent tools',
      (patch.match(/name: '@deepseek-ai\/dsh-tool-subagent'/gu) ?? []).length === 2
      && patch.includes('provider: spawn')
      && patch.includes('provider: fork'));
    check('preset mounts the skill loader', patch.includes("name: '@deepseek-ai/dsh-tool-skill'"), patch);
    check('the skill registry stays host-plane', !patch.includes("name: '@deepseek-ai/dsh-skill'"), patch);
    check('preset-local skill discovery is not mounted', !patch.includes("name: '@deepseek-ai/dsh-skill-filesystem'"), patch);

    const preset = await import(pathToFileURL(join(root, 'preset.js')).href);
    check('preset half exports apply()', typeof preset.apply === 'function');
    check('preset half injects its required services', Array.isArray(preset.inject)
      && ['sessionProjections', 'permissionPresets', 'agents', 'systemPrompt', 'tools'].every(name => preset.inject.includes(name)), JSON.stringify(preset.inject));

    // ---- Host context and tools API mocks ---------------------------------

    const calls = [];
    const variables = [];
    const handlers = new Map();
    const routes = [];
    const emitted = [];
    const definitions = [
      { name: 'bash' },
      { name: 'mcp__WolframLanguage__WolframLanguageEvaluator', description: 'Evaluate Wolfram Language.' },
      { name: 'cua_run_code', description: 'Run a computer-use program.' },
      { name: 'timeline_tree', description: 'Start or select a timeline tree.' },
      { name: 'timeline_tasks', description: 'Patch timeline tasks.' },
      { name: 'timeline_pull', description: 'Pull unfinished timeline work.' },
      { name: 'timeline_read', description: 'Read a timeline plan.' },
      { name: 'timeline_reply', description: 'Reply to a timeline discussion.' },
      { name: 'list_mcp_resource_templates', description: 'List MCP resource URI templates.' },
      { name: 'list_mcp_resources', description: 'List MCP resources.' },
      { name: 'load_workspace_dependencies', description: 'Load workspace dependencies.' },
      { name: 'read_mcp_resource', description: 'Read an MCP resource.' },
      { name: 'team_task_create', description: 'Create a shared team task.' },
      { name: 'subagent', description: 'Start a teammate.' },
      { name: 'custom_host_tool', description: 'A configurable host tool.' },
      { name: 'custom_host_tool_two', description: 'Another configurable host tool.' },
    ];
    const apiCtx = {
      webServer: {
        register(route) {
          routes.push(route);
          return () => {};
        },
      },
      connection: {
        admit: () => ({ peer: { principal: { kind: 'owner' } } }),
      },
      tools: {
        getAll: () => definitions,
      },
      emit(name) {
        emitted.push(name);
      },
      effect(callback) {
        const cleanup = callback();
        return () => { cleanup?.(); };
      },
    };
    const ctx = {
      permissionPresets: {
        current: () => 'workspace-write',
        set: (session, name) => { calls.push([session, name]); },
      },
      systemPrompt: {
        variable(name, provider) {
          variables.push([name, provider]);
          return () => {};
        },
      },
      logger: { warn() {} },
      on(event, handler) {
        handlers.set(event, handler);
        return () => {};
      },
      inject(deps, callback) {
        if (deps.join(',') !== 'webServer,connection,connection:authentication,tools') throw new Error(`unexpected inject deps: ${deps}`);
        callback(apiCtx);
        return () => {};
      },
    };
    mod.apply(ctx);

    check('Host half materializes the default configuration file', existsSync(config.resolveConfigPath()), config.resolveConfigPath());
    check('Host half registers both guidance fallbacks',
      variables.length === 2 && variables[0][0] === 'chat_tool_guidance' && variables[1][0] === 'chat_team_guidance',
      JSON.stringify(variables.map(([name]) => name)));
    check('both guidance fallbacks are empty',
      variables.every(([, provider]) => provider() === ''), JSON.stringify(variables.map(([, provider]) => provider())));

    // ---- Pack-level skills declaration -----------------------------------
    const shippedConfig = config.defaultConfig();
    check('the shipped Wolfram pack declares skills', shippedConfig.tools[0]?.id === 'wolfram'
      && shippedConfig.tools[0]?.skills === true, JSON.stringify(shippedConfig.tools[0]));
    const normalizedPacks = config.normalizeConfig({
      version: 1,
      tools: [...shippedConfig.tools, { id: 'pack-x', label: 'X', icon: 'default', tools: ['custom_host_tool'] }],
    });
    check('packs without a skills declaration default to false', normalizedPacks.ok === true
      && normalizedPacks.config.tools[1].skills === false, JSON.stringify(normalizedPacks));
    const claimedSkill = config.normalizeConfig({
      version: 1,
      tools: [{ id: 'pack-skill', label: 'Skill', icon: 'default', tools: [config.SKILL_TOOL_NAME] }],
    });
    check('packs cannot claim the skill tool', claimedSkill.ok === false, JSON.stringify(claimedSkill.errors));
    for (const name of config.COLLABORATION_TOOL_NAMES) {
      const reservedTool = config.normalizeConfig({
        version: 1,
        tools: [{ id: 'pack-team', label: 'Team', icon: 'default', tools: [name] }],
      });
      if (reservedTool.ok !== false) throw new Error(`reserved collaboration tool was accepted: ${name}`);
    }
    const reservedPrefix = config.normalizeConfig({
      version: 1,
      tools: [{ id: 'pack-team-prefix', label: 'Team prefix', icon: 'default', prefix: 'team_task_' }],
    });
    check('packs cannot claim a prefix covering collaboration tools',
      reservedPrefix.ok === false, JSON.stringify(reservedPrefix.errors));
    check('Host half listens for session/created', typeof handlers.get('session/created') === 'function');
    check('Host half listens for session/event', typeof handlers.get('session/event') === 'function');
    check('Host half registers the tools route', routes.length === 1
      && routes[0].kind === 'prefix' && routes[0].path === '/dsh-chat-mode/api'
      && typeof routes[0].handler === 'function', JSON.stringify(routes.map(route => ({ kind: route.kind, path: route.path }))));

    const route = routes[0];
    const response = () => {
      const res = {
        statusCode: 0,
        headers: {},
        body: '',
        setHeader(name, value) { this.headers[name] = value; },
        end(body) { this.body = body; },
      };
      return res;
    };
    const request = async (url, method = 'GET', body) => {
      const req = body === undefined
        ? { method, url }
        : Object.assign(Readable.from([Buffer.from(JSON.stringify(body), 'utf8')]), { method, url });
      const res = response();
      await route.handler(req, res);
      return res;
    };
    const payload = (res) => JSON.parse(res.body);

    // ---- state ------------------------------------------------------------

    const state = await request('/dsh-chat-mode/api/state');
    const statePayload = payload(state);
    check('state route returns the Wolfram flag', state.statusCode === 200
      && statePayload.ok === true
      && statePayload.result.wolfram === true, state.body);
    check('state route returns the default custom pack', statePayload.result.custom?.length === 1
      && statePayload.result.custom[0].id === 'wolfram'
      && statePayload.result.custom[0].available === true
      && statePayload.result.custom[0].icon === 'wolfram', state.body);
    check('state route reports the configuration path', typeof statePayload.result.configPath === 'string'
      && statePayload.result.configPath.endsWith('tools.json'), state.body);

    const missingState = await (async () => {
      const saved = definitions.splice(0, definitions.length);
      definitions.push({ name: 'bash' });
      const res = await request('/dsh-chat-mode/api/state');
      definitions.splice(0, definitions.length, ...saved);
      return res;
    })();
    check('state route reports Wolfram absent', payload(missingState).result.wolfram === false, missingState.body);

    // ---- tools configuration ---------------------------------------------

    const tools = await request('/dsh-chat-mode/api/tools');
    const toolsPayload = payload(tools);
    check('tools route returns the default configuration', tools.statusCode === 200
      && toolsPayload.ok === true
      && toolsPayload.result.exists === true
      && toolsPayload.result.config.tools.length === 1
      && toolsPayload.result.config.tools[0].id === 'wolfram', tools.body);
    check('tools route reports the display path', toolsPayload.result.path.startsWith('$DSH_HOME')
      || toolsPayload.result.path.startsWith('~/.dsh'), tools.body);

    // ---- candidates -------------------------------------------------------

    const candidates = await request('/dsh-chat-mode/api/candidates');
    const candidatePayload = payload(candidates);
    const candidateNames = candidatePayload.result.tools.map(tool => tool.name);
    check('candidates exclude built-in tools', !candidateNames.includes('bash') && !candidateNames.includes('read'), candidates.body);
    check('candidates mark configured Wolfram tools', candidatePayload.result.tools
      .find(tool => tool.name.startsWith('mcp__WolframLanguage__'))?.configured === true, candidates.body);
    check('candidates name the configured pack', candidatePayload.result.tools
      .find(tool => tool.name.startsWith('mcp__WolframLanguage__'))?.configuredBy === 'Wolfram', candidates.body);
    check('candidates include configurable host-level tools', candidateNames.includes('custom_host_tool'), candidates.body);
    check('candidates exclude collaboration tools',
      config.COLLABORATION_TOOL_NAMES.every(name => !candidateNames.includes(name)), candidates.body);
    const alwaysInjected = [...config.ALWAYS_INJECTED_TOOL_NAMES];
    check('candidates exclude always-injected host tools', alwaysInjected.every(name => !candidateNames.includes(name)), candidates.body);
    check('candidates mark configured tools', candidatePayload.result.tools
      .find(tool => tool.name === 'custom_host_tool')?.configured === false, candidates.body);

    // ---- POST a new pack -------------------------------------------------

    emitted.length = 0;
    const added = await request('/dsh-chat-mode/api/tools', 'POST', {
      label: '研究工具',
      tools: ['custom_host_tool'],
      guidance: '团队任务工具：仅在用户要求时使用。',
    });
    const addedPayload = payload(added);
    check('POST tools appends a pack', added.statusCode === 200
      && addedPayload.ok === true
      && addedPayload.result.config.tools.length === 2, added.body);
    const addedPack = addedPayload.result.config.tools[1];
    check('POST tools generates a default-icon pack', addedPack.label === '研究工具'
      && addedPack.icon === 'default'
      && addedPack.guidance === '团队任务工具：仅在用户要求时使用。'
      && Array.isArray(addedPack.tools)
      && addedPack.tools.includes('custom_host_tool'), added.body);
    check('POST tools creates a pack without skill-catalog access', addedPack.skills === false, added.body);
    const skillsAdded = await request('/dsh-chat-mode/api/tools', 'POST', {
      label: '带技能包',
      tools: ['custom_host_tool_two'],
      skills: true,
    });
    check('POST tools accepts a skills declaration', skillsAdded.statusCode === 200
      && payload(skillsAdded).result.config.tools
        .some(pack => pack.label === '带技能包' && pack.skills === true), skillsAdded.body);
    check('POST tools emits the configuration-change event', emitted.includes('chat-mode/config-changed'), JSON.stringify(emitted));

    const stateAfterAdd = payload(await request('/dsh-chat-mode/api/state'));
    check('new pack is visible to the composer', stateAfterAdd.result.custom.some(pack => pack.id === addedPack.id && pack.available === true && pack.hidden === false), JSON.stringify(stateAfterAdd.result.custom));
    const candidatesAfterAdd = payload(await request('/dsh-chat-mode/api/candidates'));
    check('new pack marks its tool configured', candidatesAfterAdd.result.tools
      .find(tool => tool.name === 'custom_host_tool')?.configured === true, JSON.stringify(candidatesAfterAdd.result.tools));
    check('new pack names itself as the tool owner', candidatesAfterAdd.result.tools
      .find(tool => tool.name === 'custom_host_tool')?.configuredBy === '研究工具', JSON.stringify(candidatesAfterAdd.result.tools));

    // ---- PATCH guidance and hidden ---------------------------------------

    emitted.length = 0;
    const guidance = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      guidance: '自定义 Wolfram 指引',
    });
    check('PATCH tools updates guidance', guidance.statusCode === 200
      && payload(guidance).result.config.tools.find(pack => pack.id === 'wolfram').guidance === '自定义 Wolfram 指引'
      && payload(guidance).result.config.tools.find(pack => pack.id === 'wolfram').skills === true, guidance.body);
    check('PATCH guidance emits the configuration-change event', emitted.includes('chat-mode/config-changed'), JSON.stringify(emitted));

    const hidden = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      hidden: true,
    });
    check('PATCH tools hides a pack', hidden.statusCode === 200
      && payload(hidden).result.config.tools.find(pack => pack.id === 'wolfram').hidden === true, hidden.body);
    const stateAfterHide = payload(await request('/dsh-chat-mode/api/state'));
    check('hidden packs leave the composer menu', !stateAfterHide.result.custom.some(pack => pack.id === 'wolfram'), JSON.stringify(stateAfterHide.result.custom));

    const shown = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      hidden: false,
    });
    check('PATCH tools shows a pack again', shown.statusCode === 200
      && payload(shown).result.config.tools.find(pack => pack.id === 'wolfram').hidden !== true, shown.body);

    emitted.length = 0;
    const clearedSkills = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      skills: false,
    });
    check('PATCH tools clears the skills declaration', clearedSkills.statusCode === 200
      && payload(clearedSkills).result.config.tools.find(pack => pack.id === 'wolfram').skills === false, clearedSkills.body);
    check('PATCH skills emits the configuration-change event', emitted.includes('chat-mode/config-changed'), JSON.stringify(emitted));

    const restoredSkills = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      skills: true,
    });
    check('PATCH tools restores the skills declaration', restoredSkills.statusCode === 200
      && payload(restoredSkills).result.config.tools.find(pack => pack.id === 'wolfram').skills === true, restoredSkills.body);

    const invalidSkills = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      skills: 'yes',
    });
    check('PATCH tools rejects a non-boolean skills', invalidSkills.statusCode === 400, String(invalidSkills.statusCode));

    const missing = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'pack-missing',
      hidden: true,
    });
    check('PATCH tools reports an unknown pack', missing.statusCode === 404, String(missing.statusCode));

    const invalidPatch = await request('/dsh-chat-mode/api/tools', 'PATCH', {
      id: 'wolfram',
      hidden: 'yes',
    });
    check('PATCH tools rejects a non-boolean hidden', invalidPatch.statusCode === 400, String(invalidPatch.statusCode));

    const builtinAdd = await request('/dsh-chat-mode/api/tools', 'POST', {
      label: '内置工具',
      tools: ['read'],
    });
    check('POST tools rejects a built-in tool', builtinAdd.statusCode === 400, String(builtinAdd.statusCode));

    // ---- routing and authorization ---------------------------------------

    const unauthorized = await (async () => {
      apiCtx.connection.admit = () => ({ rejection: 401 });
      const res = await request('/dsh-chat-mode/api/state');
      apiCtx.connection.admit = () => ({ peer: { principal: { kind: 'owner' } } });
      return res;
    })();
    check('tools route refuses a non-owner', unauthorized.statusCode === 401, String(unauthorized.statusCode));

    const wrongPath = await request('/dsh-chat-mode/api/other');
    check('tools route rejects an unknown path', wrongPath.statusCode === 404, String(wrongPath.statusCode));

    const wrongMethod = await request('/dsh-chat-mode/api/tools', 'DELETE');
    check('tools route rejects an unsupported method', wrongMethod.statusCode === 405, String(wrongMethod.statusCode));

    // ---- early permission pin --------------------------------------------

    const flush = () => new Promise(resolve => queueMicrotask(resolve));
    const fresh = { header: { agentPreset: 'chat', isSeeded: false } };
    handlers.get('session/created')(fresh);
    await flush();
    check('fresh chat session is pinned read-only', calls.length === 1 && calls[0][1] === 'read-only', JSON.stringify(calls));
    calls.length = 0;
    const seeded = { header: { agentPreset: 'chat', isSeeded: true } };
    handlers.get('session/created')(seeded);
    await flush();
    check('seeded chat session is not repinned', calls.length === 0, JSON.stringify(calls));
    calls.length = 0;
    const switched = { header: { agentPreset: 'ptc', isSeeded: false } };
    handlers.get('session/event')(switched, { type: 'agent-preset/selected', data: { agentPreset: 'chat' } });
    await flush();
    check('a blank session switched to chat is pinned read-only', calls.length === 1 && calls[0][1] === 'read-only', JSON.stringify(calls));
    calls.length = 0;
    handlers.get('session/event')(fresh, { type: 'agent-preset/selected', data: { agentPreset: 'standard' } });
    await flush();
    check('a non-chat selection is not pinned', calls.length === 0, JSON.stringify(calls));

    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    check('exports the preset subpath', manifest.exports?.['./preset'] === './preset.js');
    check('exports the client subpath', manifest.exports?.['./client'] === './client.js');
    check('bundle patch is declared', manifest.dsh?.bundle?.patch === './cordis.patch.yml');
    check('client platform is web', manifest.dsh?.client?.platform === 'web');
    check('config.js is packaged', Array.isArray(manifest.files) && manifest.files.includes('config.js'), JSON.stringify(manifest.files));

    return { identity: mod.ENTRY_ID };
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    try {
      rmSync(testHome, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup.
    }
  }
}

runProbe(import.meta.url, probeHost);
