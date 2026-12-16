import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { parseJsonStrict, recordDigest, sha256Bytes } from '../contracts/index.js';
import type { JsonObject } from '../contracts/types.js';
import type { NativeParticipation } from '../core/client.js';
import { ContributeError } from '../shared/errors.js';
import { withoutSubmissionCredentials } from './discovery.js';
import { object, probeCommand } from './probe.js';

interface Skill { path: string; scope: string; enabled: boolean }
interface Catalog { skills: Skill[]; warning_count: number; warnings_digest: string }
const MAX_BYTES = 4 * 1024 * 1024;
const blocked = () => new ContributeError('CODEX_SKILL_DISCOVERY_UNVERIFIED', 'The selected Codex client could not confirm the task skill allowlist for this workspace.', 3, 'Check that the selected CLI supports app-server skills/list and that all task skills are enabled. Keep the prepared run. No model request was made by this check.');

/** A bounded, read-only native metadata request. Never create a thread or turn. */
async function listNative(executable: string, cwd: string, env: NodeJS.ProcessEnv, settings: string[],
  method: 'skills/list' | 'hooks/list', configurationProfile?: string): Promise<JsonObject> {
  return new Promise((done, reject) => {
    const args = [...(configurationProfile ? ['--profile', configurationProfile] : []), ...configArgs(settings), 'app-server'];
    const child = spawn(executable, args, { cwd, env, shell:false, detached:process.platform !== 'win32', windowsHide:true, stdio:['pipe','pipe','ignore'] });
    let settled = false, initialized = false, total = 0, pending = '';
    const finish = (data?: JsonObject) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.destroy();
      child.stdout.destroy();
      try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGTERM'); else child.kill(); } catch { /* Child already exited. */ }
      if (data) done(data); else reject(blocked());
    };
    const timer = setTimeout(() => finish(), 20_000);
    const send = (message: unknown) => child.stdin.write(JSON.stringify(message) + '\n');
    child.once('error', () => finish());
    child.once('close', () => finish());
    child.stdin.once('error', () => finish());
    child.once('spawn', () => send({ id:1, method:'initialize', params:{ clientInfo:{ name:'agent_contribution_kit', version:'1' }, capabilities:{ experimentalApi:true } } }));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (settled) return;
      total += Buffer.byteLength(chunk);
      if (total > MAX_BYTES) { finish(); return; }
      pending += chunk;
      let newline: number;
      while (!settled && (newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        try {
          const message = object(parseJsonStrict(Buffer.from(line), { maxBytes:MAX_BYTES }));
          if (message.id === 1 && !initialized) {
            if (!message.result || message.error) { finish(); return; }
            initialized = true;
            send({ method:'initialized' });
            send({ id:2, method, params:{ cwds:[cwd], ...(method === 'skills/list' ? { forceReload:true } : {}) } });
          } else if (message.id === 2 && initialized) {
            const data = object(message.result).data;
            if (message.error || !Array.isArray(data) || data.length !== 1) { finish(); return; }
            const entry = object(data[0]);
            if (entry.cwd !== cwd || !Array.isArray(entry.errors) || entry.errors.length > 2048) { finish(); return; }
            finish(entry);
          }
        } catch { finish(); }
      }
    });
  });
}

async function listSkills(executable: string, cwd: string, env: NodeJS.ProcessEnv, settings: string[], configurationProfile?: string): Promise<Catalog> {
  const entry = await listNative(executable, cwd, env, settings, 'skills/list', configurationProfile);
  if (!Array.isArray(entry.skills) || entry.skills.length > 2048 || !Array.isArray(entry.errors)) throw blocked();
  const skills: Skill[] = [];
  for (const value of entry.skills) {
    const row = object(value);
    if (typeof row.path !== 'string' || !isAbsolute(row.path) || /[\x00-\x1f]/.test(row.path) ||
        typeof row.scope !== 'string' || typeof row.enabled !== 'boolean') throw blocked();
    skills.push({ path:row.path, scope:row.scope, enabled:row.enabled });
  }
  return { skills, warning_count:entry.errors.length, warnings_digest:recordDigest(entry.errors) };
}

/** Native trust is scoped by the installed client. Never write its trust store,
 * transfer approval across profiles or infer approval from an old kit receipt. */
export async function nativeRecorderTrusted(executable: string, cwd: string, env: NodeJS.ProcessEnv,
  path: string, command: string, version: string, configurationProfile?: string): Promise<boolean> {
  try {
    const entry = await listNative(executable, cwd, env, [], 'hooks/list', configurationProfile);
    if (!Array.isArray(entry.errors) || entry.errors.length || !Array.isArray(entry.hooks)) return false;
    const required = new Set(['sessionStart','sessionEnd','userPromptSubmit','subagentStart','subagentStop','stop','interrupt']);
    if (!version.startsWith('0.161.')) { required.add('preModelRequest'); required.add('postModelRequest'); }
    for (const item of entry.hooks) {
      const hook = object(item);
      if (hook.sourcePath !== path || hook.command !== command) continue;
      if (hook.source !== 'project' || hook.handlerType !== 'command' || hook.enabled !== true || hook.trustStatus !== 'trusted' ||
          typeof hook.eventName !== 'string' || !required.delete(hook.eventName)) return false;
    }
    return required.size === 0;
  } catch { return false; }
}

/** Keep account location and authentication checks intact. A scored child is not a
 * continuation of the desktop session that happened to launch the donor CLI. */
export function codexTrialEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(withoutSubmissionCredentials(env)).filter(([key]) =>
    !/^CLAUDE(?:CODE|_.*)$/i.test(key) && !/^CODEX_(?:INTERNAL_ORIGINATOR_OVERRIDE|APP_.*|MCP_.*|SESSION_ID|THREAD_ID|TOOL_CALL_ID|SAGE_.*|TASK_WORKSPACE_.*)$/i.test(key)));
}

const configArgs = (settings: string[]) => settings.flatMap(value => ['-c', value]);
const promptBlocked = () => new ContributeError('CODEX_PROMPT_UNVERIFIED',
  'The native Codex prompt could not be verified free of undeclared skill guidance.', 3,
  'Keep the prepared run. Check that the selected CLI supports debug prompt-input. Review plugins and local instruction files privately. Use a clean signed-in Codex profile if needed. No model request was made by this check.');

interface NativeSelection { model: string; effort: string | null; accessMode: string; instructionHashes: string[]; participation?: NativeParticipation; configurationProfile?: string }

/** Inspect native context before the seed is appended. Never put prompt or skill
 * contents on the command line, in the recorder or in an error message. */
export function inspectCodexPrompt(input: unknown, cwd: string, declared: ReadonlySet<string>, approvedInstructions: ReadonlySet<string>) {
  if (!Array.isArray(input) || !input.length) throw promptBlocked();
  let messages = 0, instructions = 0, undeclaredInstructions = 0, skillBlocks = 0, entries = 0;
  const seen = new Set<string>();
  for (const item of input) {
    const row = object(item);
    if (row.type === 'additional_tools' && Array.isArray(row.tools)) continue;
    if (row.type !== 'message' || !Array.isArray(row.content) || !['user', 'developer', 'system'].includes(String(row.role))) throw promptBlocked();
    for (const part of row.content) {
      const text = object(part).text;
      if (typeof text !== 'string') throw promptBlocked();
      messages++;
      const guidance = [...text.matchAll(/<(INSTRUCTIONS|user_instructions)>([\s\S]*?)<\/\1>/gi)];
      if ((text.match(/<(?:INSTRUCTIONS|user_instructions)>/gi) ?? []).length !== guidance.length ||
          (!guidance.length && /^# AGENTS\.md instructions/im.test(text))) throw promptBlocked();
      for (const block of guidance) {
        instructions++;
        const body = block[2]!.replace(/^\r?\n/, '');
        if (![body, body.replace(/\r?\n$/, '')].some(value => approvedInstructions.has(sha256Bytes(value)))) {
          undeclaredInstructions++;
        }
      }
      // Built-in developer prose explains SKILL.md generically. Actual catalogs
      // use a skills block and (file: ...) entries, often with aliased roots.
      if (/<recommended_plugins>|<app-context>|[\\/]plugins[\\/]cache[\\/]/i.test(text)) throw promptBlocked();
      const blocks = [...text.matchAll(/<skills_instructions>([\s\S]*?)<\/skills_instructions>/gi)];
      if ((text.match(/<skills_instructions>/gi) ?? []).length !== blocks.length) throw promptBlocked();
      const outside = text.replace(/<skills_instructions>[\s\S]*?<\/skills_instructions>/gi, '');
      if (/(?:[\\/]skills[\\/]|[\\/]SKILL\.md\b|\(file:\s*[^\n)]*SKILL\.md|^### Available skills\s*$)/im.test(outside)) throw promptBlocked();
      for (const block of blocks) {
        if (!declared.size) throw promptBlocked();
        skillBlocks++;
        const body = block[1]!;
        const roots = new Map<string, string>();
        for (const m of body.matchAll(/^- `(r\d+)`\s*=\s*`([^`\n]+)`/gm)) {
          if (roots.has(m[1]!) || !isAbsolute(m[2]!)) throw promptBlocked();
          roots.set(m[1]!, m[2]!);
        }
        const files = [...body.matchAll(/\(file:\s*([^\n)]+\/SKILL\.md)\)/gi)];
        if (!files.length || (body.match(/\(file:/gi) ?? []).length !== files.length || /### Host skills|plugin:\/\//i.test(body)) throw promptBlocked();
        for (const file of files) {
          const path = file[1]!, alias = /^(r\d+)\/(.+)$/.exec(path);
          if (alias && !roots.has(alias[1]!)) throw promptBlocked();
          const full = alias ? resolve(roots.get(alias[1]!)!, alias[2]!) : resolve(cwd, path);
          if (!declared.has(full) || seen.has(full)) throw promptBlocked();
          seen.add(full); entries++;
        }
      }
    }
  }
  if (!messages || seen.size !== declared.size) throw promptBlocked();
  return { rendered_messages: messages, skill_blocks: skillBlocks, advertised_task_skills: entries,
    advertised_undeclared_skills: 0, instruction_blocks: instructions, undeclared_instruction_blocks: undeclaredInstructions };
}

export async function codexSkillDiscovery(executable: string, cwd: string, taskSkills: string[],
  environment: NodeJS.ProcessEnv, selection: NativeSelection) {
  const env = codexTrialEnvironment(environment);
  const profileArgs = selection.configurationProfile ? ['--profile', selection.configurationProfile] : [];
  const declared = new Set(taskSkills.map(path => resolve(cwd, path)));
  // debug prompt-input defaults to interactive permissions. Mirror noninteractive
  // exec's approval policy only in this render, leaving actual sandbox flags intact.
  const renderSettings = [
    `model=${JSON.stringify(selection.model)}`, ...(selection.accessMode === 'native' ? [] : [`sandbox_mode=${JSON.stringify(selection.accessMode)}`]),
    'model_provider="openai"', 'forced_login_method="chatgpt"', 'approval_policy="never"',
    ...(selection.participation?.setup === 'existing' ? [] : ['memories.use_memories=false', 'memories.generate_memories=false']),
    ...(selection.participation && selection.accessMode === 'workspace-write' ? ['sandbox_workspace_write.network_access=' + String(selection.participation.network)] : []),
    ...(selection.effort === null ? [] : [`model_reasoning_effort=${JSON.stringify(selection.effort)}`]),
  ];
  if (selection.participation?.setup === 'existing') {
    // This lane intentionally leaves skills, plugins and local guidance in place.
    // An older CLI missing an introspection API is an observation, not a veto.
    const catalog = await listSkills(executable, cwd, env, [], selection.configurationProfile).catch(() => null);
    const result = await probeCommand(executable, [...profileArgs,'debug','prompt-input',...configArgs(renderSettings)], env, cwd);
    let prompt = null;
    if (result.code === 0 && result.complete) {
      try {
        const rows = parseJsonStrict(result.stdout, { maxBytes: MAX_BYTES });
        if (Array.isArray(rows)) {
          const messages = rows.map(object).flatMap(row => row.type === 'message' && Array.isArray(row.content) ?
            row.content.map(part => object(part).text).filter((v): v is string => typeof v === 'string') : []);
          const contents = messages.join('\n');
          const instructions = [...contents.matchAll(/<(INSTRUCTIONS|user_instructions)>([\s\S]*?)<\/\1>/gi)];
          const unapproved = instructions.filter(match => {
            const body = match[2]!.replace(/^\r?\n/, '');
            return ![body, body.replace(/\r?\n$/, '')].some(value => selection.instructionHashes.includes(sha256Bytes(value)));
          });
          if (messages.length) prompt = { rendered_messages: messages.length,
            skill_blocks: (contents.match(/<skills_instructions>/gi) ?? []).length,
            instruction_blocks: instructions.length, undeclared_instruction_blocks: unapproved.length,
            plugin_indicators: (contents.match(/<recommended_plugins>|[\\/]plugins[\\/]cache[\\/]/gi) ?? []).length };
        }
      } catch { /* Only a bounded, parseable preview is reported. */ }
    }
    const ambient = catalog?.skills.filter(s => s.enabled && !declared.has(s.path)).length ?? null;
    return { argv: [] as string[], summary: {
      policy:'existing-profile', source:'codex-app-server-skills-list-and-debug-prompt-input',
      native_catalog_warnings:catalog?.warning_count ?? null, catalog_observed:!!catalog,
      enabled_ambient_skills_before:ambient, enabled_ambient_skills_after:ambient,
      enabled_task_skill_paths:catalog?.skills.filter(s => s.enabled && declared.has(s.path)).length ?? null,
      plugins_enabled:null, prompt,
      scope:'Native settings retained. Counts are observations only. Missing previews are unknown. Review the recorded trial before sharing.'
    } };
  }
  const settings = [
    'features.plugins=false', 'features.remote_plugin=false', 'features.apps=false',
    'features.recommended_plugins=false', 'features.skill_search=false',
    'features.skill_mcp_dependency_install=false', 'features.skip_host_skill_discovery=true',
    'skills.bundled.enabled=false', 'skills.include_instructions=' + (declared.size > 0),
  ];
  // Plugin skills are delivered separately from skills/list. Turn that source
  // off first, then apply an exact task allowlist across every native scope.
  const initial = await listSkills(executable, cwd, env, settings, selection.configurationProfile);
  const before = initial.skills;
  const ambient = (s: Skill) => !declared.has(s.path);
  const expected = new Map(before.map(s => [s.path, { scope:s.scope, enabled:s.enabled && !ambient(s) }]));
  if (expected.size !== before.length || [...declared].some(path => !expected.get(path)?.enabled)) throw blocked();
  const disabled = [...expected].filter(([,s]) => !s.enabled).map(([path]) => path).sort();
  if (disabled.length) settings.push('skills.config=[' + disabled.map(p => `{path=${JSON.stringify(p)},enabled=false}`).join(',') + ']');
  if (Buffer.byteLength(settings.join(' ')) > (process.platform === 'win32' ? 16_384 : 65_536)) throw blocked();
  const verified = await listSkills(executable, cwd, env, settings, selection.configurationProfile);
  const after = verified.skills, observed = new Map(after.map(s => [s.path,s]));
  if (initial.warnings_digest !== verified.warnings_digest || observed.size !== after.length || observed.size !== expected.size ||
      [...expected].some(([path,s]) => observed.get(path)?.enabled !== s.enabled || observed.get(path)?.scope !== s.scope)) throw blocked();

  const argv = configArgs(settings);
  const result = await probeCommand(executable, [...profileArgs,'debug','prompt-input',...argv,...configArgs(renderSettings)], env, cwd);
  if (result.code !== 0 || !result.complete) throw promptBlocked();
  let prompt;
  try { prompt = inspectCodexPrompt(parseJsonStrict(result.stdout, { maxBytes: MAX_BYTES }), cwd, declared, new Set(selection.instructionHashes)); }
  catch { throw promptBlocked(); }
  const summary = {
    policy:'task-only-skills-v2', source:'codex-app-server-skills-list-and-debug-prompt-input',
    native_catalog_warnings:verified.warning_count,
    enabled_ambient_skills_before:before.filter(s => s.enabled && ambient(s)).length,
    enabled_ambient_skills_after:after.filter(s => s.enabled && ambient(s)).length,
    enabled_task_skill_paths:after.filter(s => s.enabled && !ambient(s)).length,
    plugins_enabled:false, prompt,
    scope:'Native discovery and pre-seed prompt preview only. Filesystem permissions remain in effect. Inspect recorded activity after execution.'
  };
  if (prompt.undeclared_instruction_blocks) {
    throw new ContributeError('CODEX_UNDECLARED_INSTRUCTIONS',
      'Codex would include local instructions outside the task. The trial has not started.', 3,
      'Use a separate clean CODEX_HOME with native sign-in and fresh hook review. Keep your normal profile intact. Never copy credentials or hook trust.', summary);
  }
  return { argv, summary };
}
