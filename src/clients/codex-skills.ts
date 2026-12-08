import { spawn } from 'node:child_process';
import { isAbsolute, resolve } from 'node:path';
import { parseJsonStrict, recordDigest } from '../contracts/index.js';
import { ContributeError } from '../shared/errors.js';
import { object } from './probe.js';

interface Skill { path: string; scope: string; enabled: boolean }
interface Catalog { skills: Skill[]; warning_count: number; warnings_digest: string }
const MAX_BYTES = 4 * 1024 * 1024;
const blocked = () => new ContributeError('CODEX_SKILL_DISCOVERY_UNVERIFIED', 'The pinned Codex client could not confirm the user-skill discovery policy for this workspace.', 3, 'Check the selected native client and its local skills. Keep the prepared run. No model request was made by the skill discovery check.');

/** A local stdio metadata exchange. The only RPCs are initialize, initialized and skills/list. */
async function listSkills(executable: string, cwd: string, env: NodeJS.ProcessEnv, config?: string): Promise<Catalog> {
  return new Promise((done, reject) => {
    const args = config ? ['-c', config, 'app-server'] : ['app-server'];
    const child = spawn(executable, args, { cwd, env, shell:false, detached:process.platform !== 'win32', windowsHide:true, stdio:['pipe','pipe','ignore'] });
    let settled = false, initialized = false, total = 0, pending = '';
    const finish = (data?: Catalog) => {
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
            send({ id:2, method:'skills/list', params:{ cwds:[cwd], forceReload:true } });
          } else if (message.id === 2 && initialized) {
            const data = object(message.result).data;
            if (message.error || !Array.isArray(data) || data.length !== 1) { finish(); return; }
            const entry = object(data[0]);
            if (entry.cwd !== cwd || !Array.isArray(entry.skills) || entry.skills.length > 2048 ||
                !Array.isArray(entry.errors) || entry.errors.length > 2048) { finish(); return; }
            const skills: Skill[] = [];
            for (const value of entry.skills) {
              const row = object(value);
              if (typeof row.path !== 'string' || !isAbsolute(row.path) || /[\x00-\x1f]/.test(row.path) ||
                  typeof row.scope !== 'string' || typeof row.enabled !== 'boolean') { finish(); return; }
              skills.push({ path:row.path, scope:row.scope, enabled:row.enabled });
            }
            finish({ skills, warning_count:entry.errors.length, warnings_digest:recordDigest(entry.errors) });
          }
        } catch { finish(); }
      }
    });
  });
}

/** Only the native catalog is queried. Personal skill contents and credentials are never read. */
export async function codexSkillDiscovery(executable: string, cwd: string, taskSkills: string[], env: NodeJS.ProcessEnv) {
  const beforeCatalog = await listSkills(executable, cwd, env);
  const before = beforeCatalog.skills;
  const declared = new Set(taskSkills.map(path => resolve(cwd, path)));
  const ambient = (s: Skill) => s.scope === 'user' && !declared.has(s.path);
  const expected = new Map(before.map(s => [s.path, { scope:s.scope, enabled:s.enabled && !ambient(s) }]));
  if (expected.size !== before.length) throw blocked();
  const disabled = [...expected].filter(([,s]) => !s.enabled).map(([path]) => path).sort();
  const removed = before.filter(s => s.enabled && ambient(s)).length;
  const config = removed ? 'skills.config=[' + disabled.map(p => `{path=${JSON.stringify(p)},enabled=false}`).join(',') + ']' : null;
  if (config && Buffer.byteLength(config) > (process.platform === 'win32' ? 16_384 : 65_536)) throw blocked();
  const afterCatalog = config ? await listSkills(executable, cwd, env, config) : beforeCatalog;
  if (beforeCatalog.warnings_digest !== afterCatalog.warnings_digest) throw blocked();
  const after = afterCatalog.skills;
  const observed = new Map(after.map(s => [s.path,s]));
  if (observed.size !== after.length || observed.size !== expected.size ||
      [...expected].some(([path, s]) => observed.get(path)?.enabled !== s.enabled || observed.get(path)?.scope !== s.scope)) throw blocked();
  return { config, summary:{
    policy:'exclude-ambient-user-skills-v1', source:'codex-app-server-skills-list',
    native_catalog_warnings:afterCatalog.warning_count, enabled_ambient_user_skills_before:removed, enabled_ambient_user_skills_after:after.filter(s => s.enabled && ambient(s)).length,
    enabled_task_skill_paths:after.filter(s => s.enabled && declared.has(s.path)).length,
    enabled_other_scopes:after.filter(s => s.enabled && s.scope !== 'user').length,
    scope:'Native skill discovery only. File access, system skills and other instruction sources retain their existing permissions.'
  } };
}
