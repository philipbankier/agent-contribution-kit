/** Audit behavior tests use fabricated evidence exclusively; these are never release certification. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {sha256Bytes} from '../../src/contracts/index.js';
import {auditLiveEvidence,type LiveEvidenceManifest} from '../acceptance/live/audit.js';
import {fixture} from './audit-fixture.js';
import {artifact} from '../../fixtures/contracts/builders.js';
test('audit verifies actual receipt/artifact bindings but incomplete client/map/adoption/human evidence never certifies',async t=>{
 const f=await fixture(t),result=await auditLiveEvidence(f.manifest,f.options);assert.equal(result.verified_runs,1);assert.equal(result.verified_artifacts,f.manifest.runs[0]!.artifact_checks.length);assert.equal(result.criteria.find(c=>c.id==='D2')!.complete,false);assert.equal(result.criteria.find(c=>c.id==='D4')!.complete,true);for(const id of ['D3','D5','D6','D7','D9','H1'])assert.equal(result.criteria.find(c=>c.id===id)!.complete,false);assert.equal(result.complete_for_review,false);assert.equal(result.certified,false);assert.equal(f.client.uploads,0);assert.equal(f.client.pullCreations,0);assert.ok(f.client.downloads.every(d=>d.anonymous));
});
test('default audit does not connect to GitHub and names every missing requirement',async t=>{const f=await fixture(t),result=await auditLiveEvidence(f.manifest,{evidenceDirectory:f.directory});assert.equal(result.criteria.length,11);assert.equal(result.verified_runs,0);assert.equal(result.complete_for_review,false);assert.ok(result.problems.some(p=>p.includes('not requested')));assert.equal(f.client.downloads.length,0);});
test('synthetic provenance, omitted criteria and a changed reviewed file cannot be promoted to live evidence',async t=>{
 const f=await fixture(t);for(const mutate of [(m:unknown)=>{(m as LiveEvidenceManifest).files[0]!.source='synthetic' as 'live';},(m:unknown)=>{delete (m as {criteria:Record<string,unknown>}).criteria.D7;}]){const value=structuredClone(f.manifest);mutate(value);const result=await auditLiveEvidence(value,f.options);assert.equal(result.complete_for_review,false);assert.equal(result.verified_runs,0);}
 await writeFile(join(f.directory,'observation.txt'),'changed');const changed=await auditLiveEvidence(f.manifest,f.options);assert.ok(changed.problems.some(p=>p.includes('changed')));assert.equal(f.client.downloads.length,0);
});
test('stale receipt binding, corrupt canonical bytes and rescued sessions remain unmet',async t=>{
 const f=await fixture(t);f.manifest.runs[0]!.submission_sha256='abcdef1234567890'.repeat(4);let result=await auditLiveEvidence(f.manifest,f.options);assert.equal(result.verified_runs,0);f.manifest.runs[0]!.submission_sha256=f.client.run.receipt.submission_sha256;
 const artifact=f.client.run.receipt.canonical_artifacts[0]!.parts[0]!;f.client.assets.get(artifact.canonical.asset_id)!.bytes=Buffer.from('corrupt');result=await auditLiveEvidence(f.manifest,f.options);assert.equal(result.verified_runs,0);assert.equal(result.complete_for_review,false);
 const second=await fixture(t);second.manifest.human_sessions[0]!.rescue_count=1;result=await auditLiveEvidence(second.manifest,second.options);assert.equal(result.criteria.find(c=>c.id==='D1')!.complete,false);assert.equal(result.certified,false);
});
test('durability audit retrieves retained source baselines as well as original trial artifacts',async t=>{
 const f=await fixture(t),bytes=Buffer.from('Synthetic retained source baseline'),baseline=artifact('baseline','baseline');baseline.size_bytes=bytes.length;baseline.sha256=sha256Bytes(bytes);baseline.parts=[{index:0,size_bytes:bytes.length,sha256:baseline.sha256,repository_id:10,release_id:25,asset_id:250}];
 f.client.inputTask.inputs=[{id:'base',filename:'base.zip',locator:{provider:'google_drive',file_id:'unavailable-upstream'},size_bytes:bytes.length,sha256:baseline.sha256,extraction_root:null,required:true}];f.client.inputTask.prerequisites.input_download_bytes=bytes.length;
 f.client.run.submission.inputs=[{id:'base',sha256:baseline.sha256,eligibility:'eligible'}];f.client.run.submission.rebuild={mode:'baseline_delta',baseline_refs:[{input_id:'base',revision:'v1',artifact:baseline}],preparation:[],change_manifest_artifact_id:'output',instructions_artifact_id:'output',external_prerequisites:[]};f.client.rebind();f.client.run.receipt.canonical_baseline_refs=[{input_id:'base',revision:'v1',artifact:baseline}];f.client.syncReceipt();
 f.client.releases.set(25,{id:25,tag_name:'retained-baseline',draft:false,immutable:true,published_at:'2026-12-05T11:00:00.000Z',body:'Synthetic retained baseline',assets:[]});f.client.assets.set(250,{release:25,bytes,metadata:{id:250,name:'baseline.zip',size:bytes.length,state:'uploaded',digest:`sha256:${baseline.sha256}`,content_type:'application/zip'}});
 f.manifest.runs[0]!.submission_sha256=f.client.run.receipt.submission_sha256;f.manifest.runs[0]!.task_sha256=f.client.run.receipt.task_definition_sha256;
 const result=await auditLiveEvidence(f.manifest,f.options);assert.equal(result.verified_runs,1);assert.equal(result.verified_artifacts,f.manifest.runs[0]!.artifact_checks.length+1);assert.ok(f.client.downloads.some(d=>d.id===250&&d.anonymous));
 f.client.assets.get(250)!.bytes=Buffer.alloc(bytes.length);const corrupted=await auditLiveEvidence(f.manifest,f.options);assert.equal(corrupted.verified_runs,0);assert.equal(corrupted.criteria.find(c=>c.id==='D10')!.complete,false);
});
