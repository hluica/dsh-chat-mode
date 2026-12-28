/**
 * Custom tool-pack configuration for chat mode.
 *
 * The built-in packs — the always-visible read/search tools, the one-shot
 * shell, and web_search — stay hard-coded in `preset.js` and cannot be
 * configured. Every other pack is described by a JSON document in the DSH data
 * directory:
 *
 *     $DSH_HOME/dsh-chat-mode/tools.json   (default: ~/.dsh/...)
 *
 * The file is plugin-owned state, not DSH profile configuration: it survives
 * disable/re-enable, is safe to edit by hand, and is read by both Host halves
 * through this one module. The module imports only Node builtins so the
 * package keeps its empty dependency tree.
 *
 * A pack is one Tools-menu item and one or more model-facing tools:
 *
 *     { id, label, icon, prefix?, tools?, skills, guidance, hidden? }
 *
 * - `prefix` matches a dynamic tool family (the Wolfram MCP namespace);
 * - `tools` lists exact model-facing tool names;
 * - `skills` declares that the pack's capability includes skill-catalog
 *   access: while such a pack is enabled, the chat composition exposes the
 *   `skill` tool and the platform guidance about the merged catalog. It is
 *   `true` by default for the shipped Wolfram pack (whose 0.2.0 revision serves
 *   its skills through the built-in skill registry) and `false` for every other
 *   pack; the settings page does not edit it yet;
 * - `icon` selects a renderer from the Client half's icon table; unknown
 *   values fall back to the shared default icon;
 * - `guidance` is folded under the chat persona's `chat_tool_guidance`
 *   placeholder while the pack is visible, enabled, available, and non-empty;
 * - `hidden` removes the pack from the Tools menu and suspends its tools and
 *   guidance without deleting the configuration.
 */

import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** Only configuration document version this module understands. */
export const CONFIG_VERSION = 1;

/** Directory under `$DSH_HOME` owned by this plugin. */
export const CONFIG_DIR_NAME = 'dsh-chat-mode';

/** Configuration file name inside {@link CONFIG_DIR_NAME}. */
export const CONFIG_FILE_NAME = 'tools.json';

/** Environment variable that overrides the default DSH home. */
export const DSH_HOME_ENV = 'DSH_HOME';

/** Stable id of the default Wolfram pack. */
export const WOLFRAM_PACK_ID = 'wolfram';

/** Stable model-facing namespace of the Wolfram MCP server. */
export const WOLFRAM_PREFIX = 'mcp__WolframLanguage__';

/** Model-facing name of the skill loader tool the chat composition mounts. */
export const SKILL_TOOL_NAME = 'skill';

/**
 * Tool names owned by the built-in chat composition. They never appear in the
 * configuration file's `tools` lists and are excluded from the settings page's
 * candidate list. `skill` is owned by the composition through the pack-level
 * `skills` flag instead of any single pack.
 */
export const BUILTIN_TOOL_NAMES = Object.freeze([
  'read',
  'read_image',
  'glob',
  'grep',
  'web_fetch',
  'ask_user_question',
  'bash',
  'pwsh',
  'web_search',
  'write',
  'edit',
  'apply_patch',
  SKILL_TOOL_NAME,
]);

/**
 * Host-provided tools that the chat preset always filters out of its
 * model-facing tool list (`preset.js` installs the preset-scope host filter).
 * They cannot be gated or configured by a pack, so they are permanently
 * excluded from the settings page's candidate list and rejected by
 * configuration validation. CUA's per-Agent program entry and Timeline's
 * global tools are included because they are injected whenever those Host
 * plugins are enabled, independently of chat's own composition.
 */
export const ALWAYS_INJECTED_TOOL_NAMES = Object.freeze([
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
]);

/**
 * DSH Agent Team task-board tools. The Host `tool-agent-team` plugin exposes
 * them only while the caller's root Session has Team mode enabled, so they are
 * owned by the standard Team switch and cannot be repackaged as ordinary
 * custom tools.
 */
export const TEAM_TASK_TOOL_NAMES = Object.freeze([
  'team_task_create',
  'team_task_list',
  'team_task_get',
  'team_task_update',
]);

/**
 * Tools from the standard subagent runtime. The first five are mounted by the
 * Chat preset and are gated inside Chat on the root Session's Team mode;
 * `interrupt_agent` and `list_subagent_models` are reserved against future
 * preset overrides even though this preset does not mount them.
 */
export const TEAM_DELEGATION_TOOL_NAMES = Object.freeze([
  'subagent',
  'subagent_fork',
  'send_message',
  'list_agents',
  'wait_agent',
  'interrupt_agent',
  'list_subagent_models',
]);

/**
 * Every collaboration tool owned by DSH rather than by a user-defined pack.
 * The settings candidate list must omit these names, and config validation
 * must reject names or prefixes that would claim them.
 */
export const COLLABORATION_TOOL_NAMES = Object.freeze([
  ...TEAM_TASK_TOOL_NAMES,
  ...TEAM_DELEGATION_TOOL_NAMES,
]);

const BUILTIN_TOOL_SET = new Set(BUILTIN_TOOL_NAMES);
const ALWAYS_INJECTED_TOOL_SET = new Set(ALWAYS_INJECTED_TOOL_NAMES);
const COLLABORATION_TOOL_SET = new Set(COLLABORATION_TOOL_NAMES);

/**
 * Return the reason a model-facing name may not belong to a custom pack.
 * @param {string} name - trimmed tool name.
 * @returns {string | null} validation message, or null when configurable.
 */
function customPackToolNameError(name) {
  if (BUILTIN_TOOL_SET.has(name)) return `"${name}" 是内置工具，不能配置`;
  if (ALWAYS_INJECTED_TOOL_SET.has(name)) return `"${name}" 是 Host 始终注入的工具，不能配置`;
  if (COLLABORATION_TOOL_SET.has(name)) return `"${name}" 是智能体协作能力使用的保留工具，不能纳入自定义工具包`;
  return null;
}

/**
 * Whether a prefix would claim any reserved collaboration tool.
 * @param {string} prefix - non-empty trimmed pack prefix.
 * @returns {boolean}
 */
function prefixClaimsCollaborationTool(prefix) {
  return COLLABORATION_TOOL_NAMES.some((name) => name.startsWith(prefix));
}

/** Pack ids reserved by the built-in packs and the default Wolfram pack. */
export const RESERVED_PACK_IDS = Object.freeze(['shell', 'search', WOLFRAM_PACK_ID]);

/** Guidance injected while the default Wolfram pack is enabled and available. */
export const WOLFRAM_GUIDANCE = [
  'Wolfram 工具：',
  '- 当前会话已启用 Wolfram Language 工具（mcp__WolframLanguage__*），它们已经出现在工具列表中，可直接调用，无需再向用户确认是否启用。',
  '- 当任务涉及心算容易出错或需要高可靠性的计算（复杂数值计算、符号推导、方程求解、数据处理、单位与科学实体换算、数学可视化、形式化验证等）时，应当调用 Wolfram 工具，而不是凭近似估算作答。',
  '- 当问题属于简单常识算术、观点讨论、创意写作、纯粹的语言任务，或定性解释即可满足需求时，直接以文字作答，不要调用 Wolfram 工具。',
  '- 需要更详细的用法时，调用 skill 工具加载 wolfram-language、wolfram-notebooks、wolfram-paclets 或 wolfram-debugging 技能，再按技能说明操作。',
].join('\n');

/** Maximum characters accepted for a pack label. */
const MAX_LABEL_LENGTH = 64;

/** Maximum characters accepted for one pack's guidance. */
const MAX_GUIDANCE_LENGTH = 16_000;

/** Maximum characters accepted for one prefix. */
const MAX_PREFIX_LENGTH = 200;

/**
 * Return whether a value is a plain JSON object.
 * @param {unknown} value - candidate.
 * @returns {boolean}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Render validation errors as one human-readable line.
 * @param {Array<{ path: string, message: string }>} errors - validation errors.
 * @returns {string}
 */
export function errorText(errors) {
  return errors.map((error) => `${error.path}: ${error.message}`).join('; ');
}

/** Expand a leading `~` and resolve the path. */
function expandHome(value) {
  if (value === '~') return homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2));
  return resolve(value);
}

/**
 * Resolve the DSH data root with the same precedence as `@deepseek-ai/dsh-home-paths`.
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {string} absolute DSH home.
 */
export function resolveDshHome(env = process.env) {
  const raw = typeof env?.[DSH_HOME_ENV] === 'string' ? env[DSH_HOME_ENV].trim() : '';
  return raw === '' ? join(homedir(), '.dsh') : expandHome(raw);
}

/**
 * Resolve the absolute configuration file path.
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {string} absolute path.
 */
export function resolveConfigPath(env = process.env) {
  return join(resolveDshHome(env), CONFIG_DIR_NAME, CONFIG_FILE_NAME);
}

/**
 * Resolve the symbolic path shown to users (`~/.dsh/...` or `$DSH_HOME/...`).
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {string} display path.
 */
export function displayConfigPath(env = process.env) {
  const raw = typeof env?.[DSH_HOME_ENV] === 'string' ? env[DSH_HOME_ENV].trim() : '';
  const relative = `${CONFIG_DIR_NAME}/${CONFIG_FILE_NAME}`;
  return raw === '' ? `~/.dsh/${relative}` : `$DSH_HOME/${relative}`;
}

/**
 * Build a fresh default configuration holding only the Wolfram pack.
 * @returns {{ version: number, tools: Array<Record<string, unknown>> }}
 */
export function defaultConfig() {
  return {
    version: CONFIG_VERSION,
    tools: [
      {
        id: WOLFRAM_PACK_ID,
        label: 'Wolfram',
        icon: 'wolfram',
        prefix: WOLFRAM_PREFIX,
        skills: true,
        guidance: WOLFRAM_GUIDANCE,
      },
    ],
  };
}

/**
 * Whether a pack claims one model-facing tool name.
 * @param {Record<string, unknown>} pack - normalized pack.
 * @param {string} name - tool name.
 * @returns {boolean}
 */
export function toolInConfig(pack, name) {
  if (typeof pack?.prefix === 'string' && name.startsWith(pack.prefix)) return true;
  return Array.isArray(pack?.tools) && pack.tools.includes(name);
}

/**
 * Whether two packs claim overlapping tool names.
 * @param {Record<string, unknown>} left - normalized pack.
 * @param {Record<string, unknown>} right - normalized pack.
 * @returns {boolean}
 */
function packsOverlap(left, right) {
  const leftPrefix = typeof left.prefix === 'string' ? left.prefix : undefined;
  const rightPrefix = typeof right.prefix === 'string' ? right.prefix : undefined;
  const leftTools = Array.isArray(left.tools) ? left.tools : [];
  const rightTools = Array.isArray(right.tools) ? right.tools : [];
  const prefixesOverlap = (a, b) => a !== undefined && b !== undefined && (a.startsWith(b) || b.startsWith(a));
  if (prefixesOverlap(leftPrefix, rightPrefix)) return true;
  if (leftPrefix !== undefined && rightTools.some((name) => name.startsWith(leftPrefix) || leftPrefix.startsWith(name))) {
    return true;
  }
  if (rightPrefix !== undefined && leftTools.some((name) => name.startsWith(rightPrefix) || rightPrefix.startsWith(name))) {
    return true;
  }
  return leftTools.some((name) => rightTools.includes(name));
}

/**
 * Strip collaboration tool names from a previously hand-edited document before
 * validation. Earlier releases offered these Host tools as candidates, so an
 * existing file may legitimately contain them; rejecting the whole document
 * would silently discard every other custom pack. Explicit tool entries are
 * removed from their pack; a pack whose prefix claims the collaboration family,
 * or whose only contents were reserved names, is removed as a whole.
 * @param {unknown} raw - parsed JSON document.
 * @returns {{ raw: unknown, removedTools: string[], droppedPacks: string[], changed: boolean }}
 */
function sanitizeLegacyCollaborationTools(raw) {
  if (!isPlainObject(raw) || !Array.isArray(raw.tools)) {
    return { raw, removedTools: [], droppedPacks: [], changed: false };
  }
  const removed = new Set();
  const dropped = new Set();
  const tools = [];
  let changed = false;
  const packName = (entry) => (
    typeof entry?.id === 'string' && entry.id !== ''
      ? entry.id
      : typeof entry?.label === 'string' && entry.label !== ''
        ? entry.label
        : '未命名工具包'
  );
  for (const entry of raw.tools) {
    if (!isPlainObject(entry)) {
      tools.push(entry);
      continue;
    }
    let next = entry;
    if (typeof entry.prefix === 'string' && entry.prefix.trim() !== '') {
      const prefix = entry.prefix.trim();
      if (prefixClaimsCollaborationTool(prefix)) {
        for (const name of COLLABORATION_TOOL_NAMES) {
          if (name.startsWith(prefix)) removed.add(name);
        }
        dropped.add(packName(entry));
        changed = true;
        continue;
      }
    }
    if (Array.isArray(entry.tools)) {
      const kept = [];
      for (const value of entry.tools) {
        const name = typeof value === 'string' ? value.trim() : value;
        if (typeof name === 'string' && COLLABORATION_TOOL_SET.has(name)) {
          removed.add(name);
          changed = true;
        } else {
          kept.push(value);
        }
      }
      if (kept.length !== entry.tools.length) next = { ...entry, tools: kept };
    }
    if (next.prefix === undefined && Array.isArray(next.tools) && next.tools.length === 0) {
      dropped.add(packName(entry));
      changed = true;
      continue;
    }
    tools.push(next);
  }
  return {
    raw: changed ? { ...raw, tools } : raw,
    removedTools: [...removed],
    droppedPacks: [...dropped],
    changed,
  };
}

/**
 * Validate one pack and append its normalized form to `tools`.
 * @param {unknown} raw - candidate pack.
 * @param {number} index - array index for error paths.
 * @param {{ errors: Array<{path: string, message: string}>, tools: Array<Record<string, unknown>>, ids: Set<string>, labels: Set<string> }} state - accumulated validation state.
 */
function normalizePack(raw, index, state) {
  const base = `$.tools[${index}]`;
  if (!isPlainObject(raw)) {
    state.errors.push({ path: base, message: '必须是对象' });
    return;
  }
  if (typeof raw.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/u.test(raw.id)) {
    state.errors.push({ path: `${base}.id`, message: '必须是小写字母/数字/连字符组成的非空字符串' });
    return;
  }
  if (raw.id === 'shell' || raw.id === 'search') {
    state.errors.push({ path: `${base}.id`, message: `"${raw.id}" 是内置工具包保留 id` });
    return;
  }
  if (state.ids.has(raw.id)) {
    state.errors.push({ path: `${base}.id`, message: `重复的包 id：${raw.id}` });
    return;
  }
  const label = typeof raw.label === 'string' ? raw.label.trim() : '';
  if (label === '') {
    state.errors.push({ path: `${base}.label`, message: '必须是非空字符串' });
    return;
  }
  if (label.length > MAX_LABEL_LENGTH) {
    state.errors.push({ path: `${base}.label`, message: `不能超过 ${MAX_LABEL_LENGTH} 个字符` });
    return;
  }
  const labelKey = label.toLowerCase();
  if (state.labels.has(labelKey)) {
    state.errors.push({ path: `${base}.label`, message: `重复的菜单名称：${label}` });
    return;
  }
  let icon = 'default';
  if (raw.icon !== undefined) {
    if (typeof raw.icon !== 'string') {
      state.errors.push({ path: `${base}.icon`, message: '必须是字符串' });
      return;
    }
    icon = raw.icon === 'wolfram' ? 'wolfram' : 'default';
  }
  let prefix;
  if (raw.prefix !== undefined) {
    if (typeof raw.prefix !== 'string') {
      state.errors.push({ path: `${base}.prefix`, message: '必须是字符串' });
      return;
    }
    prefix = raw.prefix.trim();
    if (prefix === '' || prefix.length > MAX_PREFIX_LENGTH) {
      state.errors.push({ path: `${base}.prefix`, message: `必须是非空字符串且不超过 ${MAX_PREFIX_LENGTH} 个字符` });
      return;
    }
    if (prefixClaimsCollaborationTool(prefix)) {
      state.errors.push({ path: `${base}.prefix`, message: `"${prefix}" 覆盖了智能体协作能力保留的工具，不能作为工具包前缀` });
      return;
    }
  }
  let names;
  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools)) {
      state.errors.push({ path: `${base}.tools`, message: '必须是数组' });
      return;
    }
    names = [];
    for (const value of raw.tools) {
      if (typeof value !== 'string' || value.trim() === '') {
        state.errors.push({ path: `${base}.tools`, message: '每项必须是非空字符串' });
        return;
      }
      const name = value.trim();
      const nameError = customPackToolNameError(name);
      if (nameError !== null) {
        state.errors.push({ path: `${base}.tools`, message: nameError });
        return;
      }
      if (!names.includes(name)) names.push(name);
    }
  }
  if (prefix === undefined && (names === undefined || names.length === 0)) {
    state.errors.push({ path: base, message: 'prefix 与 tools 至少提供一个' });
    return;
  }
  const guidance = raw.guidance === undefined ? '' : raw.guidance;
  if (typeof guidance !== 'string') {
    state.errors.push({ path: `${base}.guidance`, message: '必须是字符串' });
    return;
  }
  if (guidance.length > MAX_GUIDANCE_LENGTH) {
    state.errors.push({ path: `${base}.guidance`, message: `不能超过 ${MAX_GUIDANCE_LENGTH} 个字符` });
    return;
  }
  // Legacy documents predate the pack-level `skills` flag. The shipped Wolfram
  // pack keeps its catalog access by default; every other pack opts in by
  // setting `skills: true` in the file.
  const skills = raw.skills === undefined ? raw.id === WOLFRAM_PACK_ID : raw.skills;
  if (typeof skills !== 'boolean') {
    state.errors.push({ path: `${base}.skills`, message: '必须是布尔值' });
    return;
  }
  if (raw.hidden !== undefined && typeof raw.hidden !== 'boolean') {
    state.errors.push({ path: `${base}.hidden`, message: '必须是布尔值' });
    return;
  }
  const pack = { id: raw.id, label, icon, skills };
  if (prefix !== undefined) pack.prefix = prefix;
  if (names !== undefined && names.length > 0) pack.tools = names;
  pack.guidance = guidance;
  if (raw.hidden === true) pack.hidden = true;
  for (const previous of state.tools) {
    if (packsOverlap(pack, previous)) {
      state.errors.push({ path: `${base}.tools`, message: `与工具包 "${previous.id}" 的工具范围重叠` });
      return;
    }
  }
  state.ids.add(pack.id);
  state.labels.add(labelKey);
  state.tools.push(pack);
}

/**
 * Validate and normalize a whole configuration document.
 * @param {unknown} raw - parsed JSON value.
 * @returns {{ ok: boolean, config: object | null, errors: Array<{path: string, message: string}> }}
 */
export function normalizeConfig(raw) {
  const errors = [];
  if (!isPlainObject(raw)) {
    return { ok: false, config: null, errors: [{ path: '$', message: '配置必须是 JSON 对象' }] };
  }
  const version = raw.version === undefined ? CONFIG_VERSION : raw.version;
  if (version !== CONFIG_VERSION) {
    return {
      ok: false,
      config: null,
      errors: [{ path: '$.version', message: `不支持的配置版本：${String(version)}（当前为 ${CONFIG_VERSION}）` }],
    };
  }
  if (!Array.isArray(raw.tools)) {
    return { ok: false, config: null, errors: [{ path: '$.tools', message: '必须是数组' }] };
  }
  const state = { errors, tools: [], ids: new Set(), labels: new Set() };
  raw.tools.forEach((entry, index) => {
    normalizePack(entry, index, state);
  });
  if (errors.length > 0) return { ok: false, config: null, errors };
  return { ok: true, config: { version: CONFIG_VERSION, tools: state.tools }, errors: [] };
}

/** Process-level cache keyed by the absolute configuration path. */
const configCache = new Map();

/**
 * Drop one path's cached read, or the whole cache.
 * @param {string} [path] - absolute configuration path.
 */
export function invalidateConfigCache(path) {
  if (path === undefined) configCache.clear();
  else configCache.delete(path);
}

/**
 * Read one configuration file, using the mtime/size cache when possible.
 * @param {string} path - absolute configuration path.
 * @returns {{ config: object, error: string | null, notice: string | null, exists: boolean }}
 */
function readConfigFromDisk(path) {
  let stat;
  try {
    stat = statSync(path);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { config: defaultConfig(), error: null, notice: null, exists: false };
    }
    return {
      config: defaultConfig(),
      error: `无法读取工具配置：${error instanceof Error ? error.message : String(error)}`,
      notice: null,
      exists: false,
    };
  }
  const cached = configCache.get(path);
  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.result;
  }
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    return {
      config: defaultConfig(),
      error: `无法读取工具配置：${error instanceof Error ? error.message : String(error)}`,
      notice: null,
      exists: true,
    };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const result = {
      config: defaultConfig(),
      error: `工具配置不是有效 JSON：${error instanceof Error ? error.message : String(error)}`,
      notice: null,
      exists: true,
    };
    configCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, result });
    return result;
  }
  const sanitized = sanitizeLegacyCollaborationTools(raw);
  const normalized = normalizeConfig(sanitized.raw);
  const notices = [];
  if (sanitized.removedTools.length > 0) {
    notices.push(`已忽略不再作为自定义工具配置的协作工具：${sanitized.removedTools.join('、')}`);
  }
  if (sanitized.droppedPacks.length > 0) {
    notices.push(`已忽略与协作能力冲突的工具包：${sanitized.droppedPacks.join('、')}`);
  }
  const result = normalized.ok
    ? { config: normalized.config, error: null, notice: notices.length > 0 ? notices.join('；') : null, exists: true }
    : { config: defaultConfig(), error: `工具配置校验失败：${errorText(normalized.errors)}`, notice: null, exists: true };
  configCache.set(path, { mtimeMs: stat.mtimeMs, size: stat.size, result });
  return result;
}

/**
 * Read the effective configuration.
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {{ config: object, error: string | null, notice: string | null, exists: boolean, path: string, displayPath: string }}
 */
export function getToolsConfig(env = process.env) {
  const path = resolveConfigPath(env);
  const read = readConfigFromDisk(path);
  return { ...read, path, displayPath: displayConfigPath(env) };
}

/**
 * Write one configuration document atomically and refresh the cache.
 * @param {unknown} config - candidate document.
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {{ ok: boolean, config?: object, path?: string, error?: string }}
 */
export function writeToolsConfig(config, env = process.env) {
  const normalized = normalizeConfig(config);
  if (!normalized.ok) return { ok: false, error: errorText(normalized.errors) };
  const path = resolveConfigPath(env);
  let temporary;
  try {
    mkdirSync(dirname(path), { recursive: true });
    temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(temporary, `${JSON.stringify(normalized.config, null, 2)}\n`, 'utf8');
    renameSync(temporary, path);
  } catch (error) {
    if (temporary !== undefined) {
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Best-effort cleanup.
      }
    }
    return { ok: false, error: `无法写入工具配置：${error instanceof Error ? error.message : String(error)}` };
  }
  try {
    const stat = statSync(path);
    configCache.set(path, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      result: { config: normalized.config, error: null, notice: null, exists: true },
    });
  } catch {
    // The next read repopulates the cache.
  }
  return { ok: true, config: normalized.config, path };
}

/**
 * Create the default configuration file when it is absent.
 * @param {Record<string, string | undefined>} [env] - environment mapping.
 * @returns {{ created: boolean, path: string, error?: string }}
 */
export function ensureConfigFile(env = process.env) {
  const path = resolveConfigPath(env);
  if (existsSync(path)) return { created: false, path };
  const text = `${JSON.stringify(defaultConfig(), null, 2)}\n`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' });
    return { created: true, path };
  } catch (error) {
    if (error?.code === 'EEXIST') return { created: false, path };
    return {
      created: false,
      path,
      error: `无法创建工具配置：${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

/**
 * Validate a settings-page add request and append a new pack.
 * @param {object} config - current normalized configuration.
 * @param {unknown} input - `{ label, tools, guidance?, skills? }`.
 * @returns {{ ok: boolean, config?: object, pack?: object, errors: Array<{path: string, message: string}> }}
 */
export function appendToolPack(config, input) {
  const errors = [];
  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '$', message: '请求体必须是对象' }] };
  }
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (label === '') errors.push({ path: 'label', message: '菜单名称不能为空' });
  else if (label.length > MAX_LABEL_LENGTH) errors.push({ path: 'label', message: `不能超过 ${MAX_LABEL_LENGTH} 个字符` });
  const guidance = input.guidance === undefined ? '' : input.guidance;
  if (typeof guidance !== 'string') errors.push({ path: 'guidance', message: '提示词必须是字符串' });
  else if (guidance.length > MAX_GUIDANCE_LENGTH) errors.push({ path: 'guidance', message: `不能超过 ${MAX_GUIDANCE_LENGTH} 个字符` });
  const skills = input.skills === undefined ? false : input.skills;
  if (typeof skills !== 'boolean') errors.push({ path: 'skills', message: 'skills 必须是布尔值' });
  if (!Array.isArray(input.tools) || input.tools.length === 0) {
    errors.push({ path: 'tools', message: '至少选择一个工具' });
  }
  const names = [];
  if (Array.isArray(input.tools)) {
    for (const value of input.tools) {
      if (typeof value !== 'string' || value.trim() === '') {
        errors.push({ path: 'tools', message: '每项必须是非空字符串' });
        continue;
      }
      const name = value.trim();
      const nameError = customPackToolNameError(name);
      if (nameError !== null) {
        errors.push({ path: 'tools', message: nameError });
        continue;
      }
      if (!names.includes(name)) names.push(name);
    }
  }
  if (errors.length > 0) return { ok: false, errors };
  let id;
  do {
    id = `pack-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`;
  } while (config.tools.some((pack) => pack.id === id));
  // The settings page can now declare skill-catalog access while creating a
  // pack; a pack created without the flag defaults to no catalog access.
  const pack = { id, label, icon: 'default', tools: names, skills, guidance };
  const normalized = normalizeConfig({ version: CONFIG_VERSION, tools: [...config.tools, pack] });
  if (!normalized.ok) return { ok: false, errors: normalized.errors };
  return { ok: true, config: normalized.config, pack };
}

/**
 * Apply a settings-page patch to one existing pack.
 *
 * The guidance, the hidden flag, and the skills declaration are editable from
 * the page; the menu name, tools, and icon stay as created (or as edited by
 * hand in the file).
 *
 * @param {object} config - current normalized configuration.
 * @param {string} id - target pack id.
 * @param {{ guidance?: unknown, hidden?: unknown, skills?: unknown }} patch - supported fields.
 * @returns {{ ok: boolean, config?: object, pack?: object, notFound?: boolean, errors: Array<{path: string, message: string}> }}
 */
export function updateToolPack(config, id, patch) {
  const errors = [];
  const target = config.tools.find((pack) => pack.id === id);
  if (target === undefined) {
    return { ok: false, notFound: true, errors: [{ path: 'id', message: `找不到工具包：${String(id)}` }] };
  }
  if (!isPlainObject(patch)) {
    return { ok: false, errors: [{ path: '$', message: '请求体必须是对象' }] };
  }
  const next = { ...target };
  let requested = false;
  if (patch.guidance !== undefined) {
    requested = true;
    if (typeof patch.guidance !== 'string') {
      errors.push({ path: 'guidance', message: '提示词必须是字符串' });
    } else if (patch.guidance.length > MAX_GUIDANCE_LENGTH) {
      errors.push({ path: 'guidance', message: `不能超过 ${MAX_GUIDANCE_LENGTH} 个字符` });
    } else {
      next.guidance = patch.guidance;
    }
  }
  if (patch.hidden !== undefined) {
    requested = true;
    if (typeof patch.hidden !== 'boolean') {
      errors.push({ path: 'hidden', message: 'hidden 必须是布尔值' });
    } else if (patch.hidden) {
      next.hidden = true;
    } else {
      delete next.hidden;
    }
  }
  if (patch.skills !== undefined) {
    requested = true;
    if (typeof patch.skills !== 'boolean') {
      errors.push({ path: 'skills', message: 'skills 必须是布尔值' });
    } else if (patch.skills) {
      next.skills = true;
    } else {
      next.skills = false;
    }
  }
  if (!requested) {
    errors.push({ path: '$', message: '只支持修改 guidance、hidden 或 skills' });
  }
  if (errors.length > 0) return { ok: false, errors };
  const normalized = normalizeConfig({
    version: CONFIG_VERSION,
    tools: config.tools.map((pack) => (pack.id === id ? next : pack)),
  });
  if (!normalized.ok) return { ok: false, errors: normalized.errors };
  const updated = normalized.config.tools.find((pack) => pack.id === id);
  return { ok: true, config: normalized.config, pack: updated };
}
