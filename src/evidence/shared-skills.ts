import { realpath } from 'node:fs/promises';
import { basename, isAbsolute, resolve } from 'node:path';
import { parseJsonStrict, sha256Bytes, type ArtifactV1, type SubmissionV1, type JsonValue } from '../contracts/index.js';
import { ContributeError } from '../shared/errors.js';
import { readBounded, resolveWithin } from '../shared/io.js';
import { evidenceNeedsPrivacyChange } from './export.js';

const maxSkillBytes = 1024 * 1024;
const maxSkills = 16;
function invalid(message: string): never {
  throw new ContributeError('SKILL_SELECTION_INVALID', message, 3,
    'Keep skills private by omitting --share-skills. To share, inspect each SKILL.md and select its absolute real path and exact SHA-256 in a private JSON array.');
}
export function privateText(text: string): boolean {
  return evidenceNeedsPrivacyChange(text) ||
    /(?:\/(?:Users|home)\/|[A-Z]:[\\/]Users[\\/]|~\/(?:\.codex|\.claude|\.agents)\/|\b[^\s<>@]+@[^\s<>@]+\.[A-Za-z]{2,}\b|-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|\b(?:[a-z0-9_]*(?:api_key|auth_token|access_token|refresh_token|client_secret|password|private_key))\s*[:=]\s*["']?[^\s"']+)/i.test(text);
}
function inspect(bytes: Buffer, expected: string) {
  if (sha256Bytes(bytes) !== expected) invalid('The selected skill changed since inspection.');
  const content = bytes.toString('utf8');
  if (!content.trim() || !Buffer.from(content).equals(bytes) || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(content) || privateText(content))
    invalid('A selected skill is not plain UTF-8 Markdown or contains a credential, account or private path marker.');
}
function descriptor(index: number, bytes: Buffer, sha256: string) {
  inspect(bytes, sha256);
  const id = `shared-skill-${index + 1}`, name = `${id}.md`;
  // No host folder, plugin, author or file path is copied into the public name.
  return { id, name, role: 'shared-skill', path: name, size_bytes: bytes.length, sha256 };
}
function selections(value: JsonValue, withPath: boolean) {
  if (!Array.isArray(value) || !value.length || value.length > maxSkills) invalid(`Select between 1 and ${maxSkills} individual skill files.`);
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
      Object.keys(item).sort().join(',') !== (withPath ? 'path,sha256' : 'sha256,size_bytes') ||
      typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256) || seen.has(item.sha256)) invalid('Each file must have a distinct reviewed digest and exactly the required fields.');
    seen.add(item.sha256);
    return { sha256: item.sha256, path: item.path, size: item.size_bytes };
  });
}
/** No auto-discovery, directory traversal, globbing, adjacent files or linked files. */
export async function readSharedSkills(selection: string) {
  const entries = selections(parseJsonStrict(await readBounded(resolve(selection), 64 * 1024)), true);
  return Promise.all(entries.map(async ({ path, sha256 }, index) => {
    if (typeof path !== 'string' || !isAbsolute(path) || basename(path) !== 'SKILL.md' || await realpath(path) !== path)
      invalid('A selected path is not the canonical absolute path of a regular SKILL.md.');
    const bytes = await readBounded(path, maxSkillBytes);
    return { file: descriptor(index, bytes, sha256), bytes };
  }));
}
/** Publication can use only the previously selected bytes, never a live skill directory. */
export async function verifySharedSkills(directory: string, plan: JsonValue) {
  return Promise.all(selections(plan, false).map(async ({ sha256, size }, index) => {
    const data = await readBounded(await resolveWithin(directory, `shared-skill-${index + 1}.md`), maxSkillBytes);
    if (data.length !== size) invalid('An exported skill no longer matches the inspected copy.');
    return descriptor(index, data, sha256);
  }));
}

/** Manual submissions must disclose each supplemental file separately. These
 * public checks bind the inventory, not proof of local review or ownership. */
export function publicSharedSkillsValid(submission: Pick<SubmissionV1, 'extensions'>,
  artifacts: Pick<ArtifactV1, 'id' | 'role' | 'name' | 'media_type' | 'size_bytes' | 'sha256'>[]): boolean {
  const files = artifacts.filter(file => file.role === 'shared-skill');
  const selected = submission.extensions?.shared_skills;
  if (!files.length) return selected === undefined;
  if (!Array.isArray(selected) || selected.length !== files.length || selected.length > maxSkills ||
    new Set(files.map(file => file.sha256)).size !== files.length) return false;
  return selected.every((item, index) => {
    const id = `shared-skill-${index + 1}`, file = files.find(entry => entry.id === id);
    return Boolean(file && file.name === `${id}.md` && file.media_type === 'text/markdown' &&
      file.size_bytes > 0 && file.size_bytes <= maxSkillBytes && item && typeof item === 'object' && !Array.isArray(item) &&
      Object.keys(item).sort().join(',') === 'id,sha256,size_bytes' && item.id === id &&
      item.sha256 === file.sha256 && item.size_bytes === file.size_bytes);
  });
}
