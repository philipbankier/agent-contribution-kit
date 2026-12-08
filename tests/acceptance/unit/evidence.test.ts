import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { trialFixture } from './fixture.js';
import { verifyNativeEvidence } from '../../../src/validation/evidence.js';
import { validateConditions } from '../../../src/validation/conditions.js';
import { recordDigest, canonicalJson } from '../../../src/contracts/index.js';
import { SEED } from '../../../fixtures/contracts/builders.js';
async function fixture(t:{after(fn:()=>Promise<void>):void},options:Parameters<typeof trialFixture>[1]={}){const directory=await mkdtemp(join(tmpdir(),'admission-evidence-'));t.after(()=>rm(directory,{recursive:true,force:true}));return trialFixture(directory,options);}
const verify=(f:Awaited<ReturnType<typeof trialFixture>>)=>verifyNativeEvidence({task:f.task,seed:Buffer.from(SEED),submission:f.submission,artifacts:f.artifacts});
test('genuine native-shaped completed failure is eligible without a requested deliverable',async t=>{const f=await fixture(t);const verdict=await verify(f);assert.deepEqual(verdict.gaps,[]);assert.deepEqual(verdict.ineligible,[]);assert.equal(verdict.checks[0]!.status,'pass');assert.deepEqual(validateConditions(f.submission,f.task).ineligible,[]);assert(!f.submission.artifacts.some(a=>a.role==='output'));});
test('historical and current adapter versions retain independent evidence checks; unknown versions fail',async t=>{
 const f=await fixture(t);
 for(const version of ['1.0.0','1.1.0','1.2.0']){f.submission.harness.adapter_version=version;assert.deepEqual(validateConditions(f.submission,f.task).ineligible,[]);assert.deepEqual((await verify(f)).gaps,[]);}
 for(const version of ['1.0.1','1.1.1','1.2.1','2.0.0','latest']){f.submission.harness.adapter_version=version;assert(validateConditions(f.submission,f.task).ineligible.some(reason=>reason.includes('adapter version')));}
 const incomplete=await fixture(t,{hiddenGap:true});incomplete.submission.harness.adapter_version='1.0.0';assert((await verify(incomplete)).gaps.some(reason=>reason.includes('additional native coverage loss')));
});
test('the same poor result with missing terminal, wrong seed or model is not admitted',async t=>{for(const options of [{terminal:false},{seed:'different seed'},{model:'different-model'}]){const f=await fixture(t,options),verdict=await verify(f);assert(verdict.gaps.length+verdict.ineligible.length>0,JSON.stringify(options));}});
test('forged normalized completion and observations do not hide raw native gaps',async t=>{const f=await fixture(t,{terminal:false});f.normalized.sessions[0]!.terminal_observed=true;f.normalized.gaps=[];f.normalized.observations.terminal=f.normalized.observations.response;await f.sync();const verdict=await verify(f);assert(verdict.gaps.some(g=>g.includes('session-not-settled')));});
test('recorded incomplete collector coverage cannot be erased from donor indexes',async t=>{const f=await fixture(t,{hiddenGap:true});const verdict=await verify(f);assert(verdict.gaps.some(g=>g.includes('additional native coverage loss')));});
test('a declared elapsed ending is recorder-sourced and cannot imply native completion',async t=>{const f=await fixture(t,{limit:true});const verdict=await verify(f);assert.deepEqual(verdict.gaps,[]);assert(verdict.evidence!.sources.some(source=>source.format==='kit:recorder'));assert(verdict.evidence!.gaps.some(g=>g.code==='native-terminal-absent-recorder-limit'&&!g.required));assert.equal(verdict.evidence!.extensions!.recorder_limit&&typeof verdict.evidence!.extensions!.recorder_limit,'object');});
test('unproved kill cannot become a completed elapsed trial',async t=>{const f=await fixture(t,{limit:true});const ending=f.recorder.find(e=>e.type==='process_exited')!;ending.payload.termination_reason='process_killed';let previous:string|null=null;for(const event of f.recorder){event.previous_sha256=previous;const{event_sha256,...body}=event;event.event_sha256=recordDigest(body);previous=event.event_sha256;}await f.sync();assert((await verify(f)).gaps.length>0);});
test('truncated recorder is retained as a gap rather than repaired',async t=>{const f=await fixture(t);await f.rewrite('recorder',f.bodies.get('recorder')!.subarray(0,-4));const verdict=await verify(f);assert(verdict.gaps.some(g=>g.includes('recorder has missing sequence')));});
test('unbound native source identifiers fail closed before path use',async t=>{const f=await fixture(t);f.normalized.sources[0]!.artifact_id='../escape';await f.rewrite('normalized',Buffer.from(canonicalJson(f.normalized)));assert((await verify(f)).gaps.length>0);});
test('exported required gaps are preserved even when other raw checks appear complete',async t=>{const f=await fixture(t);f.normalized.gaps.push({code:'known-hook-tail-loss',description:'The local exporter detected dropped hook records.',session_id:f.normalized.root_session_id,source_id:null,required:true});await f.sync();assert((await verify(f)).gaps.some(g=>g.includes('known-hook-tail-loss')));});
