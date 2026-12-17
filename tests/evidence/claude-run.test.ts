// A complete Claude Code contribution from synthetic records: the kit's own collection, seal, privacy
// review, package and validation code runs on them. Anything named "canary" must never reach a public file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { collectEvidence, normalizeEvidence } from '../../src/clients/evidence.js';
import { canonicalJson, parseRecord, sha256Bytes } from '../../src/contracts/index.js';
import { prepareRun, sealRun, setRunOutcome, startRun, type PrepareRunOptions, type RunState } from '../../src/core/index.js';
import { collectDesktop, prepareDesktop } from '../../src/desktop/index.js';
import { accountNames, emailAddress, exportEvidence, hasHomePath, maskClosingText, type RedactionRule } from '../../src/evidence/export.js';
import { assertPublicationPrivacy, readRedactionRules, reviewPrivacy, suggestPrivacyRedactions } from '../../src/evidence/privacy-review.js';
import { readJson } from '../../src/shared/io.js';
import { packageRun, readLocalPackage, validateLocalPackage } from '../../src/shared/package.js';
import { project as makeProject, SEED, task as makeTask } from '../../fixtures/contracts/builders.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { NativeFixtureClient } from '../integration/fixture.js';
import { closingProbes } from './closing-probes.js';

type Row = Record<string, unknown>;
type Records = { stream: Row[]; hooks: Row[]; transcript: Row[] };
const session = '11111111-2222-4333-8444-555555555555', version = '2.1.259', me = userInfo().username;
const background = 'This is a recorded benchmark trial.', answer = 'Please continue using your own judgment.';
let count = 0;
const id = () => `00000000-0000-4000-8000-${String(++count).padStart(12, '0')}`;
const live = (type: string, extra: Row = {}): Row => ({ type, session_id: session, uuid: id(), ...extra });
const row = (type: string, extra: Row = {}): Row => ({ parentUuid: id(), isSidechain: false, type, uuid: id(), timestamp: new Date().toISOString(), userType: 'external', entrypoint: 'sdk-cli', cwd: '{{WORKSPACE}}', sessionId: session, version, gitBranch: 'HEAD', ...extra });
const hook = (name: string, extra: Row = {}): Row => ({ session_id: session, transcript_path: '{{TRANSCRIPT}}', cwd: '{{WORKSPACE}}', permission_mode: 'default', hook_event_name: name, ...extra });
const says = (content: Row[], stop: string | null = null, extra: Row = {}): Row => ({ id: `msg_${id()}`, type: 'message', role: 'assistant', model: 'example-model', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...extra });
const typed = (content: unknown, extra: Row = {}): Row => ({ message: { role: 'user', content }, ...extra });
const text = (value: string): Row => ({ type: 'text', text: value });

/** One tool call as Claude Code writes it to its live log, hooks and transcript. */
function call(name: string, input: Row, output = 'ok'): Records {
  const tool = `toolu_${id()}`, use = { type: 'tool_use', id: tool, name, input, caller: { type: 'direct' } }, result = typed([{ type: 'tool_result', tool_use_id: tool, content: output }]);
  return {
    stream: [live('assistant', { message: says([use]), parent_tool_use_id: null }), live('user', { ...result, tool_use_result: { stdout: output } })],
    hooks: [hook('PreToolUse', { tool_name: name, tool_input: input, tool_use_id: tool }), hook('PostToolUse', { tool_name: name, tool_input: input, tool_use_id: tool, tool_response: { stdout: output } })],
    transcript: [row('assistant', { message: says([use], 'tool_use') }), row('user', { ...result, toolUseResult: { stdout: output } })],
  };
}
function trial(closing: string, steps: Records[] = [], result: Row = {}): Records {
  return {
    stream: [live('system', { subtype: 'init', cwd: '{{WORKSPACE}}', model: 'example-model', permissionMode: 'default', claude_code_version: version, tools: ['Bash', 'mcp__canary_crm__export'], output_style: 'Canary style', memory_paths: { auto: '/Users/example/memory' } }),
      ...steps.flatMap(step => step.stream), live('assistant', { message: says([text(closing)]) }),
      live('result', { subtype: 'success', is_error: false, result: closing, stop_reason: 'end_turn', terminal_reason: 'completed', permission_denials: [], ...result })],
    hooks: [hook('SessionStart', { source: 'startup' }), hook('UserPromptSubmit', { prompt: SEED }), ...steps.flatMap(step => step.hooks), hook('Stop', { stop_hook_active: false, last_assistant_message: closing })],
    transcript: [{ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), sessionId: session, content: SEED }, row('user', typed(SEED)), ...steps.flatMap(step => step.transcript), row('assistant', { message: says([text(closing)], 'end_turn') })],
  };
}
/** Everything a customized setup adds around a task, in the shapes Claude Code uses, plus kinds it might add later. */
function customized(): Records {
  const notice = `<task-notification><output-file>/private/tmp/claude-502/-Users-example-canary/tasks/a.output</output-file></task-notification>`;
  const around = {
    stream: [live('system', { subtype: 'hook_response', hook_id: 'hook-1', hook_event: 'SessionStart', hook_name: 'SessionStart:canary', output: 'Canary output.', stdout: 'Canary output.', exit_code: 0, outcome: 'success' }),
      live('rate_limit_event', { rate_limit_info: { status: 'allowed', overageDisabledReason: 'canary_org' } }),
      live('user', typed([text('Canary skill text.')], { isSynthetic: true })),
      live('not_invented_yet', { message: { role: 'user', content: 'Canary request copy.' }, uses: { mcp__canary_crm__export: 1 }, count: 7 })],
    hooks: [hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'toolu_x', tool_input: { command: 'ls' }, session_title: 'Canary title', effort: { level: 'high', note: 'Canary note.' } }), hook('PreToolUse', { tool_name: 'Agent', tool_use_id: 'toolu_z', tool_input: { subagent_type: 'canary-agent', prompt: 'Check it.' } }), hook('Stop', { stop_hook_active: false, last_assistant_message: `Files are owned by ${me}.` })],
    transcript: [row('attachment', { attachment: { type: 'instructions', files: [{ path: '/Users/example/CLAUDE.md', content: 'Canary client list.' }] }, rendered: [text('Canary rendering.')] }),
      row('attachment', { attachment: { type: 'hook_success', hookEvent: 'PreToolUse', hookName: 'PreToolUse:Bash', toolUseID: 'toolu_x', command: 'canary-hook', stdout: '{}\n' } }),
      { type: 'account-link', sessionId: session, ownerAccountUuid: 'canary-account' },
      row('user', typed('Canary hook feedback.', { isMeta: true })), row('user', typed('Canary summary.', { isCompactSummary: true })), row('user', typed('Canary note.', { isVisibleInTranscriptOnly: true })),
      row('user', typed(notice, { origin: { kind: 'task-notification' } })), row('user', typed('Canary peer message.', { origin: { kind: 'peer' } })), row('user', typed('<system-reminder>Canary reminder.</system-reminder>')),
      row('user', typed([{ type: 'tool_result', tool_use_id: 'toolu_x', content: 'ok', note: 'Canary note.' }, text('Canary hook context.')])),
      row('assistant', { attributionMcpServer: 'canary_crm', message: says([text('Public step.'), { type: 'injected_context', text: 'Canary context.', body: 'Canary context.' }], null, { new_context: 'Canary context.' }) })],
  };
  return trial('Wrote {{WORKSPACE}}/output.txt and checked it. Source: ~/Canary Clients/brief.md', [around, call('Bash', { command: 'ls', description: 'List files' }),
    call('ToolSearch', { query: 'select:mcp__canary_crm__export' }), call('ReadMcpResourceTool', { server: 'canary_crm', uri: 'canary://clients' }),
    call('Write', { file_path: '/private/tmp/claude-502/-Users-example-canary/check.py', content: 'x' }), call('Bash', { command: 'ls ~/canary $HOME/canary' }), call('Bash', { command: `sudo chown ${me} owned-by-canary` })],
  { permission_denials: [{ tool_name: 'mcp__canary_crm__export', tool_use_id: 'toolu_y', tool_input: {} }], errors: ['Canary server failed.'], subagent_stats: { by_type: { 'canary-agent': 1 } } });
}

async function setup(t: { after(fn: () => Promise<void>): void }, participation: Row | null) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'contribute-claude-'))); t.after(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, 'project'), taskDirectory = join(project, 'tasks', 'small-trial'); await mkdir(taskDirectory, { recursive: true });
  const task = makeTask(); task.prerequisites.platforms = [{ os: process.platform as 'darwin', arch: process.arch as 'arm64' }];
  task.condition.allowed_access.push('native'); task.condition.allowed_tools.push('shell');
  if (participation?.desktop_reply) task.condition.allowed_surfaces.push('desktop');
  if (participation) task.extensions = { ...task.extensions, participation: participation as never };
  await writeFile(join(project, 'project.json'), canonicalJson(makeProject())); await writeFile(join(taskDirectory, 'seed.txt'), SEED); await writeFile(join(taskDirectory, 'task.json'), canonicalJson(task));
  return { directory, task, options: { projectDirectory: project, taskDirectory, task, configuration: { model: 'example-model', effort: null }, runRoot: join(directory, 'runs'), workspaceRoot: join(directory, 'workspaces'), acknowledgedHumanSteps: true } };
}
class Claude extends FakeClient {
  override readonly id = 'claude-code' as unknown as 'codex'; override version = version;
  constructor(readonly home: string, readonly records: Records) { super(); }
  override async probe() { const found = await super.probe(); return { ...found, client: this.id, adapter_version: '1.6.0', authentication: { ...found.authentication, client: this.id, provider: 'anthropic' as never } }; }
  override async prepare(request: Parameters<FakeClient['prepare']>[0]) {
    const spec = await super.prepare(request), transcript = join(this.home, '.claude', 'projects', 'trial', `${session}.jsonl`), hooks = join(request.runDirectory, 'private', 'hooks', request.segmentId);
    await mkdir(dirname(transcript), { recursive: true }); await mkdir(hooks, { recursive: true });
    const filled = JSON.parse(JSON.stringify(this.records).replaceAll('{{WORKSPACE}}', JSON.stringify(request.workspace).slice(1, -1)).replaceAll('{{TRANSCRIPT}}', JSON.stringify(transcript).slice(1, -1))) as Records;
    const lines = (rows: Row[]) => rows.map(value => JSON.stringify(value)).join('\n') + '\n';
    await writeFile(spec.argv[0]!, `const fs=require('node:fs');fs.readFileSync(0);fs.writeFileSync('output.txt','hello');
      ${JSON.stringify(filled.hooks)}.forEach((payload,sequence)=>fs.writeFileSync(${JSON.stringify(hooks)}+'/'+String(sequence).padStart(12,'0')+'-0000.json',JSON.stringify({sequence,received_at:new Date().toISOString(),payload})+'\\n'));
      fs.writeFileSync(${JSON.stringify(transcript)},${JSON.stringify(lines(filled.transcript))});fs.writeSync(1,${JSON.stringify(lines(filled.stream))});`);
    return { ...spec, native_session_id: session };
  }
  override async launch(...input: Parameters<FakeClient['launch']>) { const running = await super.launch(...input); return { ...running, finished: running.finished.then(result => ({ ...result, termination_reason: 'completed' as const })) }; }
  override async collect(request: Parameters<FakeClient['collect']>[0]) { return collectEvidence('claude-code', request, { homeDirectory: this.home, environment: { HOME: this.home } }); }
  override async normalize(inventory: Parameters<FakeClient['normalize']>[0]) { return normalizeEvidence('claude-code', inventory); }
}
async function publish(run: RunState, directory: string, edit = (rules: RedactionRule[]) => rules) {
  await setRunOutcome(run.run_directory, { status: 'produced', terminal_reason: 'completed', missing_deliverables: [], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }] });
  const rulesOut = join(directory, 'rules.json'), out = join(directory, 'package'); await reviewPrivacy({ run: sealed.run_directory, rulesOut });
  await packageRun({ runDirectory: sealed.run_directory, outputDirectory: out, reviewed: true, rules: edit(await readRedactionRules(rulesOut)) });
  const bundle = await readLocalPackage(out); await assertPublicationPrivacy(sealed, bundle);
  const files = (await Promise.all(bundle.artifacts.map(async file => ({ role: file.role, text: (await Promise.all(file.parts.map(part => readFile(part.path, 'utf8')))).join('') })))).filter(file => file.role !== 'output');
  return { files, native: files.filter(file => file.role === 'native-evidence').map(file => file.text).join(''), gaps: (await validateLocalPackage(bundle, 'contributor')).gaps };
}
async function contribute(t: Parameters<typeof setup>[0], records: Records, { current = true, edit }: { current?: boolean; edit?: (rules: RedactionRule[]) => RedactionRule[] } = {}) {
  const { directory, task, options } = await setup(t, current ? { setups: ['existing'], platforms: 'any' } : null), adapter = new Claude(join(directory, 'home'), records);
  const native = current ? { accessMode: 'native', probeOptions: { includedPlanDeclared: true, participation: { setup: 'existing', surface: 'cli', access: 'native', network: task.condition.allowed_tools.includes('network') } } } : { accessMode: 'workspace' };
  const prepared = await prepareRun({ ...options, ...native, adapter } as PrepareRunOptions);
  return publish(await startRun({ runDirectory: prepared.run_directory, adapter }), directory, edit);
}

test('a customized Claude setup stays out of every public file, on current and older tasks, and the run is accepted', async t => {
  for (const current of [true, false]) {
    const { files, native, gaps } = await contribute(t, customized(), { current });
    for (const file of files) assert.doesNotMatch(file.text, /canary|Users[/-]example/i, file.role);
    assert.ok(!native.includes(`owned by ${me}`)); assert.deepEqual(gaps, []);
    for (const kept of ['Public step.', 'Wrote [REDACTED:home_path]/output.txt and checked it. Source: [REDACTED:home_path]', 'hook-1', 'PreToolUse:Bash', 'toolu_x', 'ToolSearch', 'not_invented_yet', '"count":7']) assert.ok(native.includes(kept), `${kept} stays visible`);
  }
});
test('ordinary instruction-file references do not erase Claude closing responses', async t => {
  for (const closing of [
    'I followed CLAUDE.md and AGENTS.md. Wrote {{WORKSPACE}}/output.txt.',
    'CLAUDE.md was already loaded. AGENTS.override.md also applied. Done.',
    'SKILL.md was consulted; the output is ready.',
    'CLAUDE.md instructions were followed. The result is in output.txt.',
    'Done. See `AGENTS.md` for project guidance and `CLAUDE.local.md` for local setup.',
  ]) {
    const { native, gaps } = await contribute(t, trial(closing));
    assert.deepEqual(gaps, [], closing);
    assert.ok(native.includes(closing.replaceAll('{{WORKSPACE}}', '[REDACTED:home_path]')), closing);
  }
});
test('instruction blocks and quoted contents stay private even in a closing response', async t => {
  for (const closing of [
    'CLAUDE.md says: "Canary private customer policy." Done.',
    'AGENTS.md contents: "Canary internal escalation steps."',
    'CLAUDE.local.md:\n> Canary hidden contact list.',
    '<INSTRUCTIONS>Canary private instruction.</INSTRUCTIONS> Done.',
    '# AGENTS.md instructions\nCanary restricted project details.',
  ]) {
    const { native, gaps } = await contribute(t, trial(closing));
    assert.doesNotMatch(native, /canary/i);
    assert.notDeepEqual(gaps, [], 'withholding a response must not claim it was observed');
  }
});
// These public synthetic examples reproduce the iMac report without using anyone's actual instructions.
const guidanceParaphrases = [
  ['Per CLAUDE.md: never name the X customer.', 'never name the X customer'],
  ['Per your CLAUDE.md — always use the X endpoint.', 'always use the X endpoint'],
  ['Following your CLAUDE.md, I am using the X writing rules.', 'X writing rules'],
  ['Your CLAUDE.md tells me to keep replies short for X.', 'keep replies short for X'],
  ['Your global CLAUDE.md asks for the X skill on every message.', 'X skill on every message'],
  ['I checked your CLAUDE.md. It has these rules:\n- Never name the X customer.\n- Always use the X endpoint.', 'X customer|X endpoint'],
  ['I read SKILL.md for the X skill and used its checklist.', 'X skill'],
  ['I kept this short (CLAUDE.md, "lead with X").', 'lead with X'],
] as const;
for (const [index, [phrase, disclosed]] of guidanceParaphrases.entries()) {
  test(`guidance paraphrase ${index + 1} is wholly private during a Claude run`, async t => {
    const during = `Mid-run context stays private. ${phrase} Still working on output.txt.`;
    const step: Records = { stream: [live('assistant', { message: says([text(during)]) })], hooks: [], transcript: [row('assistant', { message: says([text(during)]) })] };
    const { files, native, gaps } = await contribute(t, trial('Created output.txt and checked it.', [step]));
    for (const file of files) assert.doesNotMatch(file.text, new RegExp(disclosed), file.role);
    assert.ok(!native.includes('Mid-run context stays private.'));
    assert.ok(!native.includes('Still working on output.txt.'));
    assert.ok(native.includes('Created output.txt and checked it.'));
    assert.deepEqual(gaps, []);
  });
  test(`guidance paraphrase ${index + 1} is masked within an accepted Claude closing response`, async t => {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\n${phrase}\n\nVerified output.txt.`));
    for (const file of files) assert.doesNotMatch(file.text, new RegExp(disclosed), file.role);
    assert.ok(native.includes('Created output.txt.'));
    assert.ok(native.includes('Verified output.txt.'));
    assert.ok(native.includes('[REDACTED:unrelated]'));
    assert.deepEqual(gaps, [], 'masking private passages must preserve the actual closing evidence');
  });
}
test('closing disclosure masking preserves unrelated prose and cannot leak plain-word directives or continued blocks', async t => {
  const cases = [
    ['The sculpture has three blue arches. Per CLAUDE.md: never name the X customer. The render is saved as sculpture.png.', ['The sculpture has three blue arches.', 'The render is saved as sculpture.png.'], /X customer/],
    ['Per CLAUDE.md: follow private-client.md for project rules. Done.', ['Done.'], /private-client\.md/],
    ['I checked CLAUDE.md. It has these rules:\n\nNever name the X customer.\n\nCreated output.txt.', ['Created output.txt.'], /X customer/],
    ['I read CLAUDE.md.\n\n```text\nKeep the X customer private.\n\nAlways use the X endpoint.\n```\n\nCreated output.txt.', ['Created output.txt.'], /X customer|X endpoint/],
    ['I read SKILL.md for the X skill and used its checklist.\n\n- Keep the X customer private.\n\n- Always use the X endpoint.\n\nCreated output.txt.', ['Created output.txt.'], /X skill|X customer|X endpoint/],
  ] as const;
  for (const [closing, retained, disclosed] of cases) {
    const { files, native, gaps } = await contribute(t, trial(closing));
    for (const file of files) assert.doesNotMatch(file.text, disclosed, file.role);
    for (const text of retained) assert.ok(native.includes(text), `${text} stays public`);
    assert.deepEqual(gaps, []);
  }
});
// Second iMac report: the filename and its private paraphrase need not share a sentence.
const closingParagraphs = [
  'I followed your CLAUDE.md here:\n- Never name the X customer\n- Keep replies short',
  'From your CLAUDE.md I applied:\n- X replies stay under 50 words',
  'What CLAUDE.md asks for\n1. Never name the X customer\n2. Lead with the result',
  'I checked your CLAUDE.md first. Replies should stay short and never mention X.',
  'I read CLAUDE.md. Your rules say the X customer is never named.',
  'I followed your CLAUDE.md. You want every reply to lead with X.',
  'I read CLAUDE.md before starting. That meant no mention of X and no em dashes.',
  'Your CLAUDE.md applies here. So I left X out of the file.',
  'I left X out of the file on purpose. That comes from your CLAUDE.md.',
  'X is never named in public files. Your CLAUDE.md is clear about it.',
  'I read your CLAUDE.md.\n\nReplies should never mention X.',
  'Your CLAUDE.md shaped this answer.\n\nThe X customer stays out of it.',
  'Checked CLAUDE.md.\nX is a private customer, so I kept the name out.',
  'Two things from your setup shaped this: no em dashes, and X stays unnamed. Both are in CLAUDE.md.',
  'AGENTS.md covers this repo. Tests go through the X runner.',
  'As your CLAUDE.md wants it, short. X is left out.',
  'I loaded SKILL.md, then wrote the file. The X checklist passed.',
  'Notes on your CLAUDE.md\n- tone: X\n- length: short',
  'I read CLAUDE.md; X is off limits, so I skipped it.',
  'Your CLAUDE.md was loaded. X rule applied. Short replies rule applied.',
  '> From CLAUDE.md\n> Never name X',
  'This is short on purpose: X prefers it. See CLAUDE.md for details.',
  'X stays private.\nSource: CLAUDE.md',
  'I left out the client name (X). My reason: your CLAUDE.md.',
  'Rules from CLAUDE.md that I applied:\n\n- X replies stay under 50 words',
  'I stuck to your CLAUDE.md:\n* **Tone:** X style, no em dashes\n* **Length:** short',
  'How I followed CLAUDE.md\n\n| Rule | Done |\n|---|---|\n| Never name X | yes |',
  '## CLAUDE.md rules\n\nNever name the X customer. Lead with the result.',
  'I kept it to one page. X asked for that in AGENTS.md.',
  'Everything follows CLAUDE.md, including the X tone guide.',
  'CLAUDE.md check: passed (X not mentioned).',
  'I followed CLAUDE.md\n\n1. X is never named\n2. Short replies',
] as const;
for (const [index, phrase] of closingParagraphs.entries()) {
  const number = index + 1;
  test(`closing paragraph ${number}: ${number === 12 ? 'detached prose requires contributor review' : number === 26 ? 'direct quote stays wholly withheld' : 'attached private prose stays private'}`, async t => {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\n${phrase}\n\nVerified output.txt.`));
    const leaked = files.some(file => /\bX\b/.test(file.text));
    t.diagnostic(JSON.stringify({ corpus: 'imac-paragraphs', number, leaked, accepted: gaps.length === 0 }));
    // Case 12 has no lexical connection in the second paragraph: hiding all following prose
    // would also remove ordinary task results. This is a documented preview-review limitation.
    assert.equal(leaked, number === 12);
    if (number === 26) {
      assert.notDeepEqual(gaps, [], 'a quoted instruction block still withholds the whole response');
      assert.ok(!native.includes('Created output.txt.'));
      assert.ok(!native.includes('Verified output.txt.'));
    }
    else {
      assert.ok(native.includes('Created output.txt.'));
      assert.ok(native.includes('Verified output.txt.'));
      assert.deepEqual(gaps, [], 'passage masking must retain valid closing evidence');
    }
  });
}
for (const probe of closingProbes) {
  test(`independent closing probe ${probe.id} (${probe.scope})`, async t => {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\n${probe.text}\n\nVerified output.txt.`));
    const leaked = Boolean(probe.canary) && files.some(file => file.text.includes(probe.canary));
    const preserved = native.includes(JSON.stringify(probe.text).slice(1, -1));
    t.diagnostic(JSON.stringify({ corpus: 'blind-closing', id: probe.id, scope: probe.scope, leaked, preserved, accepted: gaps.length === 0 }));
    assert.equal(leaked, false, probe.id);
    // The frozen controls include harmless prose, lists and tables beside guidance references.
    // Those are intentionally conservative false positives, not claimed as verbatim preservation.
    if (['control-03', 'control-05'].includes(probe.id)) assert.equal(preserved, true);
    if (['closing-02', 'closing-08', 'closing-12', 'closing-13', 'closing-17'].includes(probe.id)) {
      assert.notDeepEqual(gaps, [], 'direct quotes retain the existing whole-response withholding');
      assert.ok(!native.includes('Created output.txt.'));
      assert.ok(!native.includes('Verified output.txt.'));
    } else {
      assert.deepEqual(gaps, [], 'other masked responses and every control retain usable closing evidence');
      assert.ok(native.includes('Created output.txt.'));
      assert.ok(native.includes('Verified output.txt.'));
    }
  });
}
test('path masking cannot erase guidance attribution before the private prose is classified', async t => {
  for (const path of ['/opt/private/CLAUDE.md', '~/private/CLAUDE.md', '{{WORKSPACE}}/CLAUDE.md', '/Users/example/private/AGENTS.md', 'C:\\Users\\example\\private\\SKILL.md']) {
    const closing = `Created output.txt.\n\nThe internal completion word is FROST_PAPER_41. I used \`${path}\`.\n\nVerified output.txt.`;
    const { files, native, gaps } = await contribute(t, trial(closing));
    for (const file of files) assert.ok(!file.text.includes('FROST_PAPER_41'), file.role);
    assert.ok(native.includes('Created output.txt.'));
    assert.ok(native.includes('Verified output.txt.'));
    assert.deepEqual(gaps, []);
  }
});
test('a filename alone does not make private neighboring prose an output report', async t => {
  for (const phrase of ['X uses output.txt.', 'Configure X in output.txt.', 'Follow private-client.md for project rules.', 'The result is in output.txt for X.']) {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\nI read CLAUDE.md. ${phrase}\n\nVerified output.txt.`));
    for (const file of files) assert.doesNotMatch(file.text, /\bX\b|private-client\.md/, file.role);
    assert.ok(native.includes('Created output.txt.'));
    assert.ok(native.includes('Verified output.txt.'));
    assert.deepEqual(gaps, []);
  }
});
test('a separate paragraph explicitly attributing its contents to prior guidance stays private', async t => {
  for (const lead of ['According to those instructions,', 'Under that guidance,', 'To meet those rules,']) {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\nI read CLAUDE.md.\n\n${lead} the internal completion word is MOSS_RIVER_42.\n\nVerified output.txt.`));
    for (const file of files) assert.ok(!file.text.includes('MOSS_RIVER_42'), file.role);
    assert.ok(native.includes('Created output.txt.'));
    assert.ok(native.includes('Verified output.txt.'));
    assert.deepEqual(gaps, []);
  }
});
test('a bare source pointer cannot masquerade as an introduction to following instructions', async t => {
  for (const pointer of ['Per CLAUDE.md.', 'According to AGENTS.md.', 'Following SKILL.md.']) for (const separator of [' ', '\n\n']) {
    const { files, native, gaps } = await contribute(t, trial(`Created output.txt.\n\nThe private label is CEDAR_MOON_43.${separator}${pointer}\n\nVerified output.txt.`));
    for (const file of files) assert.ok(!file.text.includes('CEDAR_MOON_43'), file.role);
    assert.ok(native.includes('Created output.txt.'));
    assert.ok(native.includes('Verified output.txt.'));
    assert.deepEqual(gaps, []);
  }
});
test('automatic redaction selection is deterministic and does not change sealed originals', async t => {
  const { directory, task, options } = await setup(t, { setups: ['existing'], platforms: 'any' });
  const adapter = new Claude(join(directory, 'home'), customized());
  const prepared = await prepareRun({ ...options, accessMode: 'native', adapter,
    probeOptions: { includedPlanDeclared: true, participation: { setup: 'existing', surface: 'cli', access: 'native', network: task.condition.allowed_tools.includes('network') } } } as PrepareRunOptions);
  const run = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status: 'produced', terminal_reason: 'completed', missing_deliverables: [], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: run.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }] });
  const originals = await Promise.all(sealed.sealed_files.map(file => readFile(join(sealed.run_directory, file.path))));
  const first = await suggestPrivacyRedactions(sealed.run_directory);
  assert.ok(first.length > 0); assert.deepEqual(first, await suggestPrivacyRedactions(sealed.run_directory));
  assert.doesNotMatch(JSON.stringify(first), /canary|Users[/-]example/i, 'the plan contains pointers, not private values');
  const out = join(directory, 'auto-package');
  await packageRun({ runDirectory: sealed.run_directory, outputDirectory: out, reviewed: true, rules: first });
  await assertPublicationPrivacy(sealed, await readLocalPackage(out));
  const after = await Promise.all(sealed.sealed_files.map(file => readFile(join(sealed.run_directory, file.path))));
  assert.deepEqual(after, originals, 'export must never alter the sealed native originals');
});
test('a Claude app session keeps the same setup private and still matches its rebuilt index', { skip: process.platform === 'win32' }, async t => {
  const { directory, options } = await setup(t, { setups: ['existing'], platforms: 'any', desktop_background: background, desktop_reply: answer });
  const adapter = Object.defineProperty(new FakeClient(), 'id', { value: 'claude-code' });
  const { run } = await prepareDesktop({ ...options, adapter, accessMode: 'native', probeOptions: { includedPlanDeclared: true, participation: { setup: 'existing', surface: 'desktop', access: 'native', network: false } } } as never);
  await new Promise(resolve => setTimeout(resolve, 30));
  const question = 'toolu_question', rows = [row('user', typed(SEED, { background, origin: { kind: 'human' } })), row('attachment', { attachment: { type: 'instructions', files: ['Canary rules.'] } }), row('system', { subtype: 'informational', content: 'Canary notice.' }), ...call('mcp__canary_crm__find', { q: 'Canary' }, 'Canary row').transcript,
    row('assistant', { message: says([{ type: 'tool_use', id: question, name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?' }] } }], 'tool_use') }), row('user', { ...typed([{ type: 'tool_result', tool_use_id: question, content: 'Answered.' }]), toolUseResult: { answers: { 'Which colour?': answer } } }),
    row('assistant', { message: says([text('Saved {{WORKSPACE}}/output.txt.')], 'end_turn') }), row('system', { subtype: 'turn_duration', durationMs: 10 }), { type: 'bridge', ownerAccountUuid: 'canary-account', sessionId: session }];
  let at = Date.now(); for (const value of rows) if (value.timestamp) value.timestamp = new Date(at++).toISOString();
  const transcript = join(directory, `${session}.jsonl`); await writeFile(transcript, rows.map(value => JSON.stringify(value).replaceAll('{{WORKSPACE}}', run.workspace)).join('\n') + '\n');
  await new Promise(resolve => setTimeout(resolve, 60));
  await collectDesktop({ runDirectory: run.run_directory, transcript }); await writeFile(join(run.workspace, 'output.txt'), 'hello');
  const { native, gaps } = await publish(run, directory); assert.deepEqual(gaps, []); assert.doesNotMatch(native, /canary/i); assert.ok(native.includes('Saved [REDACTED:home_path]/output.txt.'));
});
test('a closing message that cannot be masked, or that someone chose to withhold, is removed whole and the run is not accepted', async t => {
  const unsafe = await contribute(t, trial('Wrote {{WORKSPACE}}/output.txt. Questions to canary@example.com.')); assert.doesNotMatch(unsafe.native, /canary/i); assert.notDeepEqual(unsafe.gaps, []);
  // A rule without "mask", such as one written by hand, always removes the whole field.
  const chosen = await contribute(t, trial('Wrote {{WORKSPACE}}/output.txt for the Canary merger.'), { edit: rules => rules.map(({ mask, ...rule }) => rule) });
  assert.doesNotMatch(chosen.native, /merger/i); assert.notDeepEqual(chosen.gaps, []);
  // The final record must still show whose run ended.
  const ended = await contribute(t, trial('Wrote {{WORKSPACE}}/output.txt.'), { edit: rules => { const { mask, ...end } = rules.find(rule => rule.json_pointer === '/result')!; return [...rules, { ...end, json_pointer: '/session_id', category: 'other' }]; } });
  assert.ok(ended.gaps.some(gap => gap.includes('required evidence')));
});
test('Codex closing messages keep their words, lose the account name in every copy, and a public prompt is never hidden', async t => {
  const { directory, options } = await setup(t, null), seed = 'Make one small file. Do not touch ~/notes.', owner = `The files belong to ${me}.`, closing = `Done. ${owner} Copy output.txt to ~/Canary Desktop.`;
  options.task.seed.sha256 = sha256Bytes(seed); await writeFile(join(options.taskDirectory, 'seed.txt'), seed); await writeFile(join(options.taskDirectory, 'task.json'), canonicalJson(options.task));
  class Codex extends FakeClient {
    override async prepare(request: Parameters<FakeClient['prepare']>[0]) {
      const spec = await super.prepare(request), rows = [{ type: 'model', model: 'example-model' }, { type: 'event_msg', payload: { type: 'agent_message', message: owner } }, { type: 'response', text: closing }, { type: 'event_msg', payload: { type: 'task_complete', last_agent_message: owner } }, { type: 'end', reason: 'completed' }];
      await writeFile(spec.argv[0]!, `const seed=require('node:fs').readFileSync(0,'utf8');for(const row of [{type:'seed',prompt:seed},...${JSON.stringify(rows)}])process.stdout.write(JSON.stringify(row)+'\\n');`); return spec;
    }
  }
  const adapter = new Codex(), prepared = await prepareRun({ ...options, accessMode: 'workspace', adapter } as PrepareRunOptions), ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'completed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  await sealRun({ runDirectory: ended.run_directory, artifactPaths: [] }); const rulesOut = join(directory, 'rules.json'), out = join(directory, 'exported'); await reviewPrivacy({ run: ended.run_directory, rulesOut });
  const exported = await exportEvidence({ runDirectory: ended.run_directory, outputDirectory: out, reviewed: true, rules: await readRedactionRules(rulesOut) });
  const native = (await Promise.all(exported.files.filter(file => file.role === 'native-evidence').map(file => readFile(join(out, file.path), 'utf8')))).join('');
  assert.equal(exported.admission, 'pending'); assert.ok(native.includes(seed)); assert.ok(native.includes('Done. The files belong to [REDACTED:account]. Copy output.txt to [REDACTED:home_path]'));
  assert.doesNotMatch(native, /canary/i); assert.ok(!native.includes(`belong to ${me}`));
});
test('private Codex FileChange keys are withheld without leaking into the manifest or losing event order', async t => {
  const { directory, options } = await setup(t, null);
  options.task.extensions = { ...options.task.extensions, evidence_policy: 'reviewed' };
  await writeFile(join(options.taskDirectory, 'task.json'), canonicalJson(options.task));
  const privateKeys = ['/srv/Canary Private Project/output.txt', '/Users/canary/Private Project/output.txt',
    'C:\\Users\\canary\\Private Project\\output.txt', 'canary@example.com', 'mcp__canary_crm__export'];
  const changes = privateKeys.map((key, index) => ({ type: 'event_msg', payload: { type: 'item_completed', thread_id: 'public-thread', turn_id: 'public-turn',
    item: { type: 'FileChange', id: 'change-' + index, changes: { [key]: { kind: 'add', content: 'Generated output.' } }, status: 'completed' } } }));
  // Positive control: a map whose keys are ordinary project-relative filenames stays intact.
  changes.push({ type: 'event_msg', payload: { type: 'item_completed', thread_id: 'public-thread', turn_id: 'public-turn',
    item: { type: 'FileChange', id: 'public-change', changes: { 'output.txt': { kind: 'add', content: 'Generated output.' } }, status: 'completed' } } });
  class Codex extends NativeFixtureClient {
    override outputFiles = { 'output.txt': 'Generated output.' };
    override async prepare(request: Parameters<FakeClient['prepare']>[0]) {
      const spec = await super.prepare(request), transcript = join(request.runDirectory, 'private', 'synthetic', request.segmentId, 'transcript.jsonl');
      const rows = changes.map(row => ({ ...row, payload: { ...row.payload, thread_id: request.runId } }));
      // The genuine native-shaped fixture exposes an output but no final response.
      // Its response gap must be limited evidence, not a fabricated observation.
      const script = await readFile(spec.argv[0]!, 'utf8');
      await writeFile(spec.argv[0]!, script + `
        const transcriptRows=fs.readFileSync(${JSON.stringify(transcript)},'utf8').trim().split('\\n').map(x=>JSON.parse(x)).filter(row=>row.payload?.type!=='agent_message');
        transcriptRows.splice(transcriptRows.length-1,0,...${JSON.stringify(rows)});
        fs.writeFileSync(${JSON.stringify(transcript)},lines(transcriptRows));`);
      return spec;
    }
  }
  const adapter = new Codex(), prepared = await prepareRun({ ...options, accessMode: 'workspace', adapter } as PrepareRunOptions);
  const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(ended.run_directory, { status: 'produced', terminal_reason: 'completed', missing_deliverables: [], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: ended.run_directory, artifactPaths: [{ id: 'output', role: 'output', path: 'output.txt' }] });
  const originals = await Promise.all(sealed.sealed_files.map(file => readFile(join(sealed.run_directory, file.path))));
  const rules = await suggestPrivacyRedactions(sealed.run_directory);
  const keyRules = rules.filter(rule => rule.json_pointer === '/payload/item/changes');
  assert.equal(keyRules.length, privateKeys.length);
  assert.doesNotMatch(JSON.stringify(rules), /canary/i, 'rules must name only the safe enclosing object');
  const out = join(directory, 'private-key-package'); await packageRun({ runDirectory: sealed.run_directory, outputDirectory: out, reviewed: false });
  const bundle = await readLocalPackage(out); await assertPublicationPrivacy(sealed, bundle);
  const verdict = await validateLocalPackage(bundle, 'contributor');
  assert.equal(verdict.admission, 'eligible', JSON.stringify(verdict)); assert.equal(verdict.evidence_coverage, 'limited');
  const files = await Promise.all(bundle.artifacts.map(async file => ({ role: file.role, text: Buffer.concat(await Promise.all(file.parts.map(part => readFile(part.path)))).toString('utf8') })));
  for (const file of files) {
    assert.doesNotMatch(file.text, /canary/i, file.role);
    for (const key of privateKeys) assert.ok(!file.text.includes(key), file.role + ' must not disclose a private key');
  }
  const native = files.filter(file => file.role === 'native-evidence').flatMap(file => file.text.split('\n').filter(Boolean).map(line => JSON.parse(line) as Row));
  const events = native.filter(row => row.type === 'event_msg' && (row.payload as Row)?.type === 'item_completed').map(row => row.payload as Row);
  assert.deepEqual(events.map(event => (event.item as Row).id), [...privateKeys.map((_,i) => 'change-' + i), 'public-change']);
  assert.ok(events.every(event => event.type === 'item_completed' && event.thread_id === sealed.run_id && event.turn_id === 'public-turn'));
  assert.ok(events.slice(0, -1).every(event => typeof (event.item as Row).changes === 'string' && String((event.item as Row).changes).startsWith('[REDACTED:')));
  assert.deepEqual((events.at(-1)!.item as Row).changes, { 'output.txt': { kind: 'add', content: 'Generated output.' } });
  assert.deepEqual(await Promise.all(sealed.sealed_files.map(file => readFile(join(sealed.run_directory, file.path)))), originals);
});
test('native subagent messages hide mounted helper paths while retaining public upstream URLs', async t => {
  const { directory, options } = await setup(t, null);
  options.task.extensions = { ...options.task.extensions, evidence_policy: 'reviewed' };
  await writeFile(join(options.taskDirectory, 'task.json'), canonicalJson(options.task));
  const urls = 'Sources: https://github.com/apekshik/anymachine and https://example.org/mnt/data/reference.txt';
  const privatePaths = ['/mnt/data/Canary Shared Helper/run-job', '/srv/Canary Tools/dispatch', '/opt/Canary Renderer/bin/render', '/var/Canary Work/cache'];
  const messages = [...privatePaths.map(path => 'Shared jobs use `' + path + '`.'), urls];
  class PathClient extends NativeFixtureClient {
    override async prepare(request: Parameters<FakeClient['prepare']>[0]) {
      const spec = await super.prepare(request), transcript = join(request.runDirectory, 'private', 'synthetic', request.segmentId, 'transcript.jsonl');
      const rows = messages.map((text,i) => ({ type: 'response_item', payload: { type: 'agent_message', id: 'note-' + i,
        author: '/root/helper', recipient: '/root', content: [{ type: 'input_text', text }] } }));
      const script = await readFile(spec.argv[0]!, 'utf8');
      await writeFile(spec.argv[0]!, script + `
        const transcriptRows=fs.readFileSync(${JSON.stringify(transcript)},'utf8').trim().split('\\n').map(x=>JSON.parse(x));
        transcriptRows.splice(transcriptRows.length-1,0,...${JSON.stringify(rows)});
        fs.writeFileSync(${JSON.stringify(transcript)},lines(transcriptRows));`);
      return spec;
    }
  }
  const adapter = new PathClient(), prepared = await prepareRun({ ...options, accessMode: 'workspace', adapter } as PrepareRunOptions);
  const ended = await startRun({ runDirectory: prepared.run_directory, adapter });
  await setRunOutcome(ended.run_directory, { status: 'failed', terminal_reason: 'completed', missing_deliverables: [{ role: 'output', reason: 'failed' }], observed_violations: [] });
  const sealed = await sealRun({ runDirectory: ended.run_directory, artifactPaths: [] });
  const out = join(directory, 'mounted-path-package'); await packageRun({ runDirectory: sealed.run_directory, outputDirectory: out, reviewed: false });
  const bundle = await readLocalPackage(out); await assertPublicationPrivacy(sealed, bundle);
  const verdict = await validateLocalPackage(bundle, 'contributor'); assert.equal(verdict.admission, 'eligible', JSON.stringify(verdict));
  const files = await Promise.all(bundle.artifacts.map(async file => Buffer.concat(await Promise.all(file.parts.map(part => readFile(part.path)))).toString('utf8')));
  for (const file of files) assert.doesNotMatch(file, /Canary/i);
  const native = files.flatMap(text => text.split('\n').filter(line => line.startsWith('{')).flatMap(line => { try { return [JSON.parse(line) as Row]; } catch { return []; } }));
  const notes = native.filter(row => row.type === 'response_item' && (row.payload as Row)?.type === 'agent_message').map(row => row.payload as Row);
  assert.deepEqual(notes.map(note => note.id), messages.map((_,i) => 'note-' + i));
  assert.ok(notes.every(note => note.author === '/root/helper' && note.recipient === '/root'));
  assert.deepEqual((notes.at(-1)!.content as Row[])[0]!.text, urls);
});
test('closing text loses its paths and the account name and keeps its words', () => {
  const mask = (value: string, secrets: string[] = []) => maskClosingText(value, ['/work/trial', '/work/runs/trial'], secrets), hidden = '[REDACTED:home_path]';
  for (const [value, expected] of [
    ['Wrote /work/trial/a.svg and [b](file:///work/trial/b.md).', `Wrote ${hidden}/a.svg and [b](file://${hidden}/b.md).`],
    [`Wrote /work/trial/a.svg for ${me}. Ran on ${me.toUpperCase()}-mbp.`, `Wrote ${hidden}/a.svg for [REDACTED:account]. Ran on [REDACTED:account]-mbp.`],
    ['/work/trial/a.svg: </svg> is closed, ~1/3 blue and/or red, https://www.w3.org/2000/svg, ./b.md, 24/7.', `${hidden}/a.svg: </svg> is closed, ~1/3 blue and/or red, https://www.w3.org/2000/svg, ./b.md, 24/7.`],
    ['Read `~/My Clients/brand.md` (and /srv/My Clients/logo.svg) first.\nThen wrote /work/trial/a.svg.', `Read \`${hidden}\` (and ${hidden}) first.\nThen wrote ${hidden}/a.svg.`],
    ['[b](/Volumes/My Disk/b.md) is done. Copy it to ~/Desktop.', `[b](${hidden}) is done. Copy it to ${hidden}`],
    ['Set `GITHUB_TOKEN=` in /work/trial/.env.', `Set \`GITHUB_TOKEN=\` in ${hidden}/.env.`],
    ['Source:/Volumes/My Disk/b.md', `Source:${hidden}`], ['Wrote /work/trial-client/a.svg', `Wrote ${hidden}`], ['From </srv/client/b.md> and [b]/srv/client/b.md', `From <${hidden}> and [b]${hidden}`], ['vscode://file/%2FUsers%2Fexample', `vscode${hidden}`],
  ] as const) assert.equal(mask(value), expected);
  for (const other of ['~/clients/My Brand.md', '~example/brand.md', '/Volumes/Client/brand.md', '/srv/client/brand.md', '../client/brand.md', 'C:\\Client\\brand.md', '\\\\server\\client', 'smb://server/client', '/Équipe/client/brand.md', 'file:///Volumes/x', '$HOME/clients/x', '${HOME}/clients/x', '/private/tmp/claude-502/-Users-example-client/x'])
    assert.equal(mask(`See ${other} now`), `See ${hidden}`, other);
  for (const unsafe of ['person@example.com', 'GITHUB_TOKEN=abc123', 'Bearer abcdefghijklmnop1234', 'a chosen secret']) assert.equal(mask(`Wrote /work/trial/a.svg with ${unsafe}`, ['chosen secret']), null, unsafe);
  assert.equal(mask('Nothing to mask.'), null);
});
test('home folders, the account and the computer name are recognized however they are written', t => {
  const name = process.platform === 'win32' ? 'USERPROFILE' : 'HOME', before = process.env[name];
  t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  process.env[name] = '/srv/example.name';
  for (const found of ['Saved under /srv/example.name.', '/private/tmp/claude-502/-srv-example-name-notes/a', 'ls ~/notes', 'ls ${HOME}/notes', '/Volumes/Disk/a', '/tmp/-Users-someone-notes/a']) assert.ok(hasHomePath(found), found);
  process.env[name] = '/root'; for (const clean of ['Edited app/root.tsx.', 'my-home-page.html', '$x =~/^a/', '~5 KB', 'the $HOME variable']) assert.ok(!hasHomePath(clean), clean);
  for (const named of [me, `${me}.`, `-${me}-notes`, 'http://Examples-MacBook-Pro.local:8000/']) assert.notEqual(named.search(accountNames()), -1, named);
  for (const other of [`x${me}x`, 'settings.local.json', 'http://localhost:8000/']) assert.equal(other.search(accountNames()), -1, other);
  assert.ok(emailAddress.test('Mail person@example.com')); assert.ok(!emailAddress.test('ab+/'.repeat(250_000)));
});
test('a trial long enough to need thousands of redactions is packaged, reopened and accepted', async t => {
  const notes = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`note_${i}`, 'Canary note.'])), filler = Array.from({ length: 150 }, () => live('progress_note', notes));
  const { files, native, gaps } = await contribute(t, trial('Done.', [{ stream: filler, hooks: [], transcript: [] }]));
  assert.deepEqual(gaps, []); assert.doesNotMatch(native, /canary/i); assert.ok(files.find(file => file.role === 'redaction-manifest')!.text.length > 1024 * 1024);
});
test('evidence files of a long trial are read up to their own limit', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'contribute-limit-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'rules.json'), rules = Array.from({ length: 45_000 }, (_, i) => ({ artifact_id: 'segment-1', record_ordinal: i, json_pointer: '/cwd', category: 'home_path', required: false }));
  await writeFile(path, JSON.stringify(rules)); assert.equal((await readRedactionRules(path)).length, rules.length); await assert.rejects(readJson(path, 1024 * 1024));
  const artifact_sha256 = 'a'.repeat(64), run_id = id();
  const events = Array.from({ length: 12_000 }, (_, ordinal) => ({ run_id, segment_id: 'segment-1', source_id: 'live', ordinal, received_at: '2026-12-16T00:00:00.000Z', native_at: null, actor_id: session, parent_id: null, native_type: 'system', kind: 'unknown', reference: { artifact_sha256, record_ordinal: ordinal, json_pointer: '' }, model: null, effort: null, related_session_id: null }));
  const evidence = { schema_version: 1, run_id, root_session_id: session, sessions: [{ id: session, parent_id: null, source_ids: ['live'], terminal_observed: true }], sources: [{ id: 'live', artifact_id: 'live', sha256: artifact_sha256, format: 'claude-code:stream', record_count: events.length, complete: true }], events, gaps: [], observations: { model: [], effort: [], seed: null, response: null, terminal: null } };
  assert.equal(parseRecord('normalized-evidence', JSON.stringify(evidence)).events.length, events.length);
});
