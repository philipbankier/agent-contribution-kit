/** Synthetic checks of real example definitions. No model, Blender or public provider is called. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, realpath } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { parseRecord, canonicalJson, sha256Bytes, type EvaluationV1 } from '../../src/contracts/index.js';
import { planProjectInitialization, applyProjectInitialization } from '../../src/creator/init.js';
import { prepareRun, startRun, setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, submitPackage, validateLocalPackage } from '../../src/shared/package.js';
import { loadSelectedTask } from '../../src/shared/project.js';
import { createOpenPopWorkspacePreparation } from '../../src/profiles/openpop/materializer.js';
import { prepareTrustedContext } from '../../src/github/trusted.js';
import { validateForWorkflow } from '../../src/validation/workflow.js';
import { acceptRun } from '../../src/creator/accept.js';
import { inspectRun, downloadCanonicalArtifact } from '../../src/creator/inspect.js';
import { evaluateRun } from '../../src/creator/evaluate.js';
import { publishSite } from '../../src/site/publish.js';
import { renderSite } from '../../src/site/render.js';
import { versionMatches } from '../../src/core/readiness.js';
import { deliveryChecks } from '../../src/validation/conditions.js';
import { policy } from '../github/fixture.js';
import { pin, bindRun, siteInput } from '../site/fixtures.js';
import { submission } from '../../fixtures/contracts/builders.js';
import { NativeFixtureClient, IntegratedProvider } from '../integration/fixture.js';
import type { GitTreeEntry } from '../../src/github/types.js';

async function example(name: 'starter' | 'hand') {
  const directory = `examples/${name}`, project = parseRecord('project', await readFile(`${directory}/project.json`));
  // These legacy access and transport checks use the pre-participation task revisions.
  const revision = name === 'hand' ? 'original-seed-v1' : 'desktop-v2';
  const taskPath = project.tasks.find(path => path.endsWith(`/${revision}/task.json`));
  assert(taskPath, `Missing ${revision} task in ${directory}`);
  const task = parseRecord('task', await readFile(`${directory}/${taskPath}`));
  const seed = await readFile(`${directory}/${taskPath.replace('task.json', 'seed.txt')}`, 'utf8');
  return { directory, project, taskPath, task, seed };
}

test('desktop starter keeps the original seed and evidence rules while declaring only Linux and Mac conditions', async () => {
  const base = 'examples/starter/tasks/impossible-sculpture', originalBytes = await readFile(`${base}/v1/task.json`);
  assert.equal(sha256Bytes(originalBytes), 'b236e1c03dfbe5f76e8b70943bea9b22cdf180c0dc926f6e8ebe7999f50aadfb', 'Original published task bytes must remain immutable.');
  const original = parseRecord('task', originalBytes), desktop = parseRecord('task', await readFile(`${base}/desktop-v2/task.json`));
  assert.deepEqual(await readFile(`${base}/desktop-v2/seed.txt`), await readFile(`${base}/v1/seed.txt`));
  assert.equal(desktop.seed.sha256, 'e2be291c837c6acb13896d84b4eb1c159bf7e25cc51e5b85825ab70f03793225');
  assert.equal(desktop.revision, 'desktop-v2'); assert.equal(desktop.condition.id, 'desktop-no-hardware-v1');
  assert.equal(canonicalJson(desktop.prerequisites.platforms), canonicalJson([{ arch: 'x64', os: 'linux' }, { arch: 'x64', os: 'darwin' }, { arch: 'arm64', os: 'darwin' }]));
  assert.equal(canonicalJson(original.prerequisites.platforms), canonicalJson([{ arch: 'x64', os: 'linux' }]));
  assert.match(String(desktop.extensions!.condition_status), /native macOS execution remains unverified/);
  const compared = structuredClone(desktop);
  compared.revision = original.revision; compared.condition.id = original.condition.id; compared.prerequisites.platforms = original.prerequisites.platforms; compared.extensions = original.extensions!;
  assert.equal(canonicalJson(compared), canonicalJson(original), 'Platform/revision metadata cannot alter instructions, access, limits or evidence rules.');
  const project = parseRecord('project', await readFile('examples/starter/project.json'));
  assert.deepEqual(project.tasks, ['tasks/impossible-sculpture/desktop-v4/task.json', 'tasks/impossible-sculpture/desktop-v3/task.json', 'tasks/impossible-sculpture/desktop-v2/task.json', 'tasks/impossible-sculpture/v1/task.json']);
});

test('hand exact seed and starter configure with no APK, OpenPop preparation or headset dependency', async () => {
  for (const name of ['starter', 'hand'] as const) {
    const e = await example(name);
    assert.equal(sha256Bytes(e.seed), e.task.seed.sha256);
    assert.equal(createOpenPopWorkspacePreparation(e.task, ''), undefined);
    assert.equal(e.task.deliverables.some(d => d.media_type === 'application/vnd.android.package-archive'), false);
    assert.deepEqual(e.task.prerequisites.hardware_checks, []);
    for (const mode of ['acceptEdits', 'workspace-write', 'accept-edits']) assert(e.task.condition.allowed_access.includes(mode));
    const selected = await loadSelectedTask(e.directory, `${e.task.id}@${e.task.revision}`); assert.equal(selected.task.id, e.task.id);
  }
  const hand = await example('hand');
  assert.equal(hand.task.seed.sha256, '999f4e7b8af9b9d2ef1a027813f4d0e747ebf707e2227d190808d91c578e83b8');
  assert.match(hand.seed, /All 27 bones/); assert.match(hand.seed, /A coin rolling across the knuckles/);
  assert.equal(hand.task.deliverables.find(d => d.role === 'video')!.required_for_success, false);
  assert.equal(hand.task.condition.id, 'original-seed-live-upstream-v1');
  assert.equal(hand.task.extensions!.source_policy, 'live-upstream-recorded-not-pinned');
  assert.equal(hand.task.instructions.skills.length, 0, 'Upstream method is not falsely represented as an installed pinned skill');
  assert(versionMatches('5.0.0', hand.task.prerequisites.commands[0]!.version_range));
  assert(versionMatches('5.2.0', hand.task.prerequisites.commands[0]!.version_range));
  assert(!versionMatches('4.5.0', hand.task.prerequisites.commands[0]!.version_range));
});

test('approved video revision preserves original seed and distinguishes missing video from honest failure', async () => {
  const original = await example('hand'), dir = 'examples/hand/tasks/cagematch-hand/video-required-v1';
  const seed = await readFile(`${dir}/seed.txt`, 'utf8'), task = parseRecord('task', await readFile(`${dir}/task.json`));
  assert(seed.startsWith(original.seed + '\nAlso include hand-demo.mp4'));
  assert.equal(sha256Bytes(seed), task.seed.sha256); assert.notEqual(task.seed.sha256, original.task.seed.sha256);
  assert.equal(task.deliverables.find(d => d.role === 'video')!.required_for_success, true);
  assert.equal(task.condition.id, 'video-required-live-upstream-v1');
  const artifacts = task.deliverables.filter(d => d.role !== 'video').map(d => ({ role:d.role, media_type:d.media_type, size_bytes:1 }));
  const outcome = {status:'produced' as const, terminal_reason:'completed' as const, missing_deliverables:[], observed_violations:[]};
  assert.equal(deliveryChecks({outcome,artifacts}, task).find(c=>c.id==='delivery-video')!.status,'fail');
  assert.equal(deliveryChecks({outcome,artifacts}, original.task).find(c=>c.id==='delivery-video')!.status,'pass');
  assert.equal(deliveryChecks({outcome:{...outcome,status:'failed',missing_deliverables:[{role:'video',reason:'failed'}]},artifacts},task).find(c=>c.id==='delivery-video')!.status,'pass');
});

test('task pages stay neutral for hand and starter while APK tasks retain device context', async () => {
  for (const name of ['starter', 'hand'] as const) {
    const e = await example(name), input = siteInput(), run = bindRun(submission(), e.task);
    input.tasks = [{ definition: e.task, seed: e.seed }]; input.runs = [run];
    const html = renderSite(input).files.get(`runs/${run.submission.run_id}.html`)!;
    assert.match(html, /Task verification findings/); assert.doesNotMatch(html, /headset comfort|two-player success|player packet|Device and playtest/);
    e.task.deliverables.push({ role: 'apk', path: 'result.apk', media_type: 'application/vnd.android.package-archive', size_ceiling_bytes:1024, required_for_success:false, allowed_absence_reasons:['failed'] });
    const apkRun = bindRun(submission(), e.task); input.runs = [apkRun];
    const apkPage = renderSite(input).files.get(`runs/${apkRun.submission.run_id}.html`)!;
    assert.match(apkPage, /Device and playtest findings/); assert.match(apkPage, /headset comfort/);
  }
});

class ExampleClient extends NativeFixtureClient {
  override async probe() { const result = await super.probe(); result.capabilities.push({ id: 'fresh-session', available: true, assurance: 'evidenced' }); return result; }
}
class ExampleProvider extends IntegratedProvider {
  evaluation: EvaluationV1 | null = null;
  override async tree(_repo?: string, sha?: string): Promise<GitTreeEntry[]> {
    if (!this.evaluation) return [];
    return sha === '2'.repeat(40)
      ? [{ path: `${this.evaluation.id}.json`, sha:'3'.repeat(40), type:'blob', mode:'100644', size:Buffer.byteLength(canonicalJson(this.evaluation)) }]
      : [{ path:'evaluations', sha:'2'.repeat(40), type:'tree', mode:'040000', size:null }];
  }
  override async readFileAt(repo: string, commit: string, path: string, max: number) {
    if (this.evaluation && path === `evaluations/${this.evaluation.id}.json`) return Buffer.from(canonicalJson(this.evaluation));
    return super.readFileAt(repo, commit, path, max);
  }
}

async function setup(t: { after(fn: () => Promise<void>): void }, corrupt = false) {
  const e = await example('starter'), root = await realpath(await mkdtemp(join(tmpdir(), 'example-contribution-'))); t.after(() => rm(root, { recursive:true, force:true }));
  // The fake executable is Node on the current test host. This transport test
  // does not certify the shipped example's actual native-client OS support.
  assert(['linux','darwin','win32'].includes(process.platform)); assert(['x64','arm64'].includes(process.arch));
  e.task.prerequisites.platforms = [{ os:process.platform as 'linux'|'darwin'|'win32', arch:process.arch as 'x64'|'arm64' }];
  e.project.repository = policy.repository; e.project.maintainers = ['creator']; e.project.tasks = [e.taskPath];
  const local = join(root, 'project'), plan = await planProjectInitialization({ directory:local, project:e.project, tasks:[{ path:e.taskPath, definition:e.task, seed:e.seed }], toolchain:pin, policy, readiness:{redistribution_confirmed:true, evaluation_owner:'creator', storage_budget_bytes:e.project.limits.artifact_total_bytes, resource_readiness:'engineering_allowance', notes:'Synthetic example integration only.', baseline_custody:'full_source'} });
  await applyProjectInitialization(plan, { expected_plan_sha256:plan.plan_sha256 });
  const adapter = new ExampleClient(); adapter.corruptSeed = corrupt;
  adapter.outputFiles = { 'sculpture.svg':'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect x="300" y="200" width="200" height="200"/></svg>\n', 'SCORECARD.md':'# Synthetic test output\nA plain square. This misses the sculpture brief. No visual inspection was performed.\n' };
  const run = await prepareRun({ projectDirectory:local, taskDirectory:join(local, dirname(e.taskPath)), task:e.task, adapter, configuration:{model:'example-model', effort:null}, accessMode:'workspace-write', workspaceRoot:join(root,'workspaces'), acknowledgedHumanSteps:true });
  assert.equal(await readFile(join(run.workspace, 'seed.txt'), 'utf8'), e.seed);
  await startRun({ runDirectory:run.run_directory, adapter });
  await setRunOutcome(run.run_directory, { status:'produced', terminal_reason:'completed', missing_deliverables:[], observed_violations:[] });
  await sealRun({ runDirectory:run.run_directory, artifactPaths:[{id:'artwork',role:'artwork',path:'sculpture.svg'},{id:'scorecard',role:'scorecard',path:'SCORECARD.md'}] });
  const packageDirectory = join(root,'package'), bundle = await packageRun({ runDirectory:run.run_directory, outputDirectory:packageDirectory, reviewed:true });
  const client = new ExampleProvider(); client.pr.head.ref = `contributions/${run.run_id}`; client.files = [{filename:`submissions/${run.run_id}/submission.json`,status:'added',previous_filename:null,sha:client.pr.head.sha}];
  await client.loadProject(local, ['project.json', e.taskPath, e.taskPath.replace('task.json','seed.txt'), '.github/contribute/toolchain.json']);
  return {e,root,adapter,run,bundle,client,packageDirectory};
}

test('starter uses the complete contribution flow and retains crude SVG despite failed visual evaluation', async t => {
  const f = await setup(t), verdict = await validateLocalPackage(f.bundle,'donor'); assert.deepEqual(verdict.gaps,[]); assert.deepEqual(verdict.ineligible,[]);
  const submitted = await submitPackage(f.client,{packageDirectory:f.packageDirectory}); f.client.userLogin='creator';
  const context = await prepareTrustedContext(f.client,policy,{kind:'local',pr_number:submitted.pr_number,head_sha:submitted.head_sha});
  const report = await validateForWorkflow(context,f.client); assert.equal(report.admission,'eligible',report.evidence_gaps.join('\n'));
  assert.equal(report.checks.find(c=>c.id==='visual-review')!.status,'not_run');
  await acceptRun(f.client,{policy,prNumber:submitted.pr_number,headSha:submitted.head_sha,decision:'accepted_record',journalDirectory:join(f.root,'custody')});
  const accepted = await inspectRun(f.client,{repository:policy.repository,runId:f.run.run_id}), artifact = accepted.submission.artifacts.find(a=>a.id==='artwork')!;
  const evaluation: EvaluationV1 = {schema_version:1,id:'visual-review',run_id:f.run.run_id,artifact_sha256:artifact.sha256,rubric_revision:'v1',reviewer:'creator',evaluated_at:new Date().toISOString(),blindness:'unblinded',findings:[{id:'visual-review',status:'fail',actor:'creator',revision:'v1',evidence:[],artifact_sha256:artifact.sha256,message:'Synthetic assertion: this square fails the sculpture brief.'}],creator_decision:'accepted_record',adoption:null};
  await evaluateRun(f.client,{repository:policy.repository,runId:f.run.run_id,evaluation}); f.client.evaluation=evaluation;
  const destination=join(f.root,'download.svg'); await downloadCanonicalArtifact(f.client,{accepted,artifactId:'artwork',destination});
  assert.equal(await readFile(destination,'utf8'),f.adapter.outputFiles['sculpture.svg']);
  const site=await publishSite(f.client,{repository:policy.repository,out_directory:join(f.root,'site')}), data=JSON.parse(await readFile(site.results_path,'utf8'));
  assert.equal(data.eligible_trial_count,1); assert.equal(data.runs[0].submission.outcome.status,'produced'); assert.equal(data.runs[0].evaluations[0].findings[0].status,'fail');
  const page=await readFile(join(site.directory,'runs',`${f.run.run_id}.html`),'utf8'); assert.doesNotMatch(page, /<svg|headset comfort|player packet/); assert.match(page,/image\/svg\+xml/);
  assert.equal(f.adapter.launches,1);
});

test('starter with an altered captured seed cannot upload despite valid output files', async t => {
  const f=await setup(t,true);
  await assert.rejects(submitPackage(f.client,{packageDirectory:f.packageDirectory}),{code:'LOCAL_ADMISSION_FAILED'});
  assert.equal(f.client.uploads,0); assert.equal(f.client.pullCreations,0);
});

test('new starter and hand defaults allow reviewed evidence without changing historical task bytes',async()=>{
 for(const [projectName,id,old,revision] of [['starter','impossible-sculpture','desktop-v3','desktop-v4'],['hand','cagematch-hand','video-required-v3','video-required-v4'],['hand','cagematch-hand','original-seed-v3','original-seed-v4']]){
  const base = `examples/${projectName}/tasks/${id}`, previous = parseRecord('task',await readFile(`${base}/${old}/task.json`)), current = parseRecord('task',await readFile(`${base}/${revision}/task.json`));
  assert.equal(previous.extensions?.evidence_policy,undefined);
  assert.equal(current.extensions?.evidence_policy,'reviewed');
  assert.deepEqual(current.condition.required_capabilities,['fresh-session']);
  assert(current.condition.allowed_access.includes('native'));
  assert(current.condition.allowed_tools.includes('network'));
  assert.equal(current.seed.sha256,previous.seed.sha256);
  assert.deepEqual(await readFile(`${base}/${revision}/seed.txt`),await readFile(`${base}/${old}/seed.txt`));
  if(revision==='video-required-v4')assert.equal(current.deliverables.find(role=>role.role==='video')?.required_for_success,true);
 }
});
