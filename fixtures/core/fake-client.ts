import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { canonicalJson } from '../../src/contracts/index.js';
import type { NormalizedEvidenceV1, TerminationReason } from '../../src/contracts/types.js';
import type { ClientAdapter, ClientCapabilities, CollectRequest, EvidenceInventory, LaunchOptions, LaunchSpec, PrepareRequest, ResumeRequest, RunningSession } from '../../src/core/client.js';
import { hashFile } from '../../src/core/files.js';
import { launchProcess } from '../../src/core/process.js';
import type { NdjsonItem } from '../../src/evidence/ndjson.js';
import { readNdjson } from '../../src/evidence/ndjson.js';

export type FakeMode = 'normal' | 'quota' | 'hang' | 'flood' | 'no-response' | 'missing-child' | 'secret' | 'stderr-secret' | 'limit-root' | 'limit-child';
export class FakeClient implements ClientAdapter {
  readonly id = 'codex' as const;
  launches = 0; mode: FakeMode; version = '0.164.0'; supported = true; account: 'subscription' | 'api' = 'subscription';
  constructor(mode: FakeMode = 'normal') { this.mode = mode; }
  async probe(): Promise<ClientCapabilities> { return { client: this.id, version: this.version, adapter_version: '0.1.0', executable: process.execPath, supported: this.supported, authentication: { client: 'codex', provider: 'fake', account_mode: this.account, source: 'declared', included_plan_declared: true, evidence: null }, capabilities: [{ id: 'native-evidence', available: true, assurance: 'evidenced' }], blockers: [] }; }
  async prepare(request: PrepareRequest): Promise<LaunchSpec> {
    const privateDir = join(request.runDirectory, 'private'); await mkdir(privateDir, { recursive: true });
    const script = join(privateDir, `${request.segmentId}-worker.cjs`);
    const text = `const fs=require('node:fs');const seed=fs.readFileSync(0,'utf8');const send=(v)=>process.stdout.write(JSON.stringify(v)+'\\n');\nconst mode=${JSON.stringify(this.mode)};send({type:'seed',prompt:seed});send({type:'model',model:'example-model'});\nif(mode==='secret')send({type:'tool',authorization:'Bearer abcdefghijklmnopqrstuvwxyz123456',text:JSON.stringify({access_token:'opaque-sensitive-credential',id_token:'opaque-id-credential'})});\nif(mode==='stderr-secret')process.stderr.write('warning: Bearer abcdefghijklmnopqrstuvwxyz123456\\n');\nif(mode==='missing-child'||mode==='limit-child')send({type:'spawn',child:'child-1'});\nif(mode==='flood'){process.stdout.write('x'.repeat(1000000));setTimeout(()=>{},10000);}else if(mode==='hang'||mode==='limit-root'||mode==='limit-child'){if(mode!=='hang')send({type:'response',text:'Starting the task now.'});setTimeout(()=>{},10000);}else{if(mode!=='no-response')send({type:'response',text:'This task did not produce its requested output.'});send({type:'end',reason:mode==='quota'?'quota_exhausted':'failed'});}`;
    await writeFile(script, text);
    return { executable: process.execPath, argv: [script], cwd: request.workspace, stdin_path: request.seedPath, set_environment: {}, unset_environment: [], selected_configuration: request.configuration, native_session_id: `native-${request.runId}`, declaration_sha256: request.declarationDigest, metadata: { fixture: true } };
  }
  async resume(request: ResumeRequest): Promise<LaunchSpec> { const spec = await this.prepare({ ...request, seedPath: request.continuationPromptPath }); return { ...spec, native_session_id: request.nativeSessionId }; }
  async launch(spec: LaunchSpec, options: LaunchOptions): Promise<RunningSession> {
    this.launches++; const session = await launchProcess(spec, options);
    return { ...session, finished: session.finished.then(async result => {
      if (result.termination_reason !== 'unknown') return result;
      let reason: TerminationReason = 'unknown';
      for await (const item of readNdjson(result.stdout_path)) if (item.kind === 'record' && item.value && typeof item.value === 'object' && !Array.isArray(item.value) && item.value.type === 'end') reason = item.value.reason as TerminationReason;
      return { ...result, termination_reason: reason };
    }) };
  }
  async collect(request: CollectRequest): Promise<EvidenceInventory> {
    const root = request.nativeSessionId ?? `native-${request.runId}`;
    const source = { id: 'stdout', artifact_id: 'stdout', path: request.process.stdout_path, sha256: (await hashFile(request.process.stdout_path)).sha256, format: 'fake:stream', complete: request.process.capture_complete };
    const stderr = { id: 'stderr', artifact_id: 'stderr', path: request.process.stderr_path, sha256: (await hashFile(request.process.stderr_path)).sha256, format: 'fake:stderr', complete: request.process.capture_complete };
    const sources = [source, stderr];
    return { runId: request.runId, segmentId: request.segmentId, rootSessionId: root, sources, sessions: [{ id: root, parent_id: null, source_ids: ['stdout', 'stderr'], terminal_observed: !['hang', 'flood', 'limit-root', 'limit-child'].includes(this.mode) }, ...(['missing-child', 'limit-child'].includes(this.mode) ? [{ id: 'child-1', parent_id: root, source_ids: [], terminal_observed: false }] : [])], gaps: [...(!request.process.capture_complete ? sources.map(s => ({ code: 'capture-incomplete', description: 'Fixture capture ended early.', session_id: root, source_id: s.id, required: true })) : []), ...(['missing-child', 'limit-child'].includes(this.mode) ? [{ code: 'missing-child', description: 'No raw child transcript.', session_id: 'child-1', source_id: null, required: true }] : [])] };
  }
  async normalize(inventory: EvidenceInventory): Promise<NormalizedEvidenceV1> {
    const records: Extract<NdjsonItem, { kind: 'record' }>[] = []; for await (const item of readNdjson(inventory.sources[0]!.path)) if (item.kind === 'record') records.push(item);
    const reference = (ordinal: number, pointer = '') => ({ artifact_sha256: inventory.sources[0]!.sha256, record_ordinal: ordinal, json_pointer: pointer });
    const find = (type: string) => records.find(item => item.value && typeof item.value === 'object' && !Array.isArray(item.value) && item.value.type === type)?.ordinal;
    const seed = find('seed'), model = find('model'), response = find('response'), terminal = find('end');
    return { schema_version: 1, run_id: inventory.runId, root_session_id: inventory.rootSessionId, sessions: inventory.sessions, sources: inventory.sources.map((source, i) => ({ id: source.id, artifact_id: source.artifact_id, sha256: source.sha256, format: source.format, record_count: i === 0 ? records.length : 0, complete: source.complete })), events: records.map(item => ({ run_id: inventory.runId, segment_id: inventory.segmentId, source_id: 'stdout', ordinal: item.ordinal, received_at: new Date().toISOString(), native_at: null, actor_id: inventory.rootSessionId, parent_id: null, native_type: String((item.value as { type: string }).type), kind: (item.value as { type: string }).type === 'end' ? 'terminal_observation' : (item.value as { type: string }).type === 'response' ? 'assistant_output' : 'unknown', reference: reference(item.ordinal), model: null, effort: null, related_session_id: null })), gaps: inventory.gaps, observations: { model: model === undefined ? [] : [{ value: 'example-model', source: 'native', evidence: reference(model, '/model') }], effort: [{ value: null, source: 'unavailable', evidence: null }], seed: seed === undefined ? null : reference(seed, '/prompt'), response: response === undefined ? null : reference(response, '/text'), terminal: terminal === undefined ? null : reference(terminal, '/reason') } };
  }
}
