/** Synthetic app-state regression. No Claude entitlement or real app run is claimed. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { task, project, SEED } from '../../fixtures/contracts/builders.js';
import { FakeClient } from '../../fixtures/core/fake-client.js';
import { canonicalJson } from '../../src/contracts/index.js';
import { prepareDesktop, collectDesktop } from '../../src/desktop/index.js';
import { setRunOutcome, sealRun } from '../../src/core/index.js';
import { packageRun, submissionHeader, validateLocalPackage } from '../../src/shared/package.js';

test('an app attempt without a native transcript remains locally reviewable with unknown model, version and timing',async t=>{
  const root=await realpath(await mkdtemp(join(tmpdir(),'desktop-reviewed-')));t.after(()=>rm(root,{recursive:true,force:true}));
  const local=join(root,'project'),taskDirectory=join(local,'tasks/small-trial/v1');await mkdir(taskDirectory,{recursive:true});
  const definition=task();definition.extensions={evidence_policy:'reviewed',participation:{setups:['existing'],platforms:'any',desktop_background:'A recorded fresh trial.',desktop_reply:'Continue independently.'}};
  definition.condition.allowed_surfaces=['desktop'];definition.condition.allowed_access=['native'];definition.condition.required_capabilities=['fresh-session'];
  await writeFile(join(local,'project.json'),canonicalJson(project()));await writeFile(join(taskDirectory,'task.json'),canonicalJson(definition));await writeFile(join(taskDirectory,'seed.txt'),SEED);
  const adapter=Object.defineProperty(new FakeClient(),'id',{value:'claude-code'});
  const prepared=await prepareDesktop({projectDirectory:local,taskDirectory,task:definition,adapter,configuration:{model:'example-model',effort:null},accessMode:'native',workspaceRoot:join(root,'workspaces'),acknowledgedHumanSteps:true,probeOptions:{includedPlanDeclared:true,participation:{setup:'existing',surface:'desktop',access:'native',network:definition.condition.allowed_tools.includes('network')}}});
  const collected=await collectDesktop({runDirectory:prepared.run.run_directory});
  assert.equal(collected.segments[0]!.native_session_id,null);assert.equal(collected.segments[0]!.evidence_complete,false);
  await assert.rejects(setRunOutcome(collected.run_directory,{status:'failed',terminal_reason:'completed',missing_deliverables:[{role:'output',reason:'failed'}],observed_violations:[]}),{code:'TERMINAL_MISMATCH'});
  await setRunOutcome(collected.run_directory,{status:'failed',terminal_reason:'unknown',missing_deliverables:[{role:'output',reason:'failed'}],observed_violations:[]});
  const sealed=await sealRun({runDirectory:collected.run_directory,artifactPaths:[]});
  const bundle=await packageRun({runDirectory:sealed.run_directory,outputDirectory:join(root,'package'),reviewed:false});
  const header=submissionHeader(sealed,bundle,'local-review');
  assert.equal(header.harness.client_version,'unknown');assert.equal(header.configuration.observed.model.source,'unavailable');
  assert.equal(header.extensions?.execution_timing,'preparation_to_collection');
  assert(header.harness.capabilities.filter(c=>c.id.startsWith('native-')).every(c=>!c.available));
  const result=await validateLocalPackage(bundle,'local-review');assert.equal(result.admission,'eligible',JSON.stringify(result.findings));assert.equal(result.evidence_coverage,'limited');
});
