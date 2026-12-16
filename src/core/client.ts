import type { Authentication, ClientId, JsonObject, NormalizedEvidence, SelectedConfiguration, TaskV1, TerminationReason } from '../contracts/types.js';

/** Non-secret probe results. `supported` requires a version-specific adapter, not just an installed binary. */
export interface ClientCapabilities {
  client: ClientId;
  version: string;
  adapter_version: string;
  executable: string;
  supported: boolean;
  authentication: Authentication;
  capabilities: { id: string; available: boolean; assurance: 'enforced' | 'evidenced' | 'declared' }[];
  blockers: { code: string; message: string; next_action: string }[];
  /** Recording support is independent of the ability to execute an attempt. */
  recording?: { flags: string[]; limitations: string[] };
}

export type NativeParticipation = {
  setup: 'existing' | 'dedicated';
  surface: 'cli' | 'desktop';
  access: string;
  network: boolean;
};

export interface ProbeOptions {
  configuration?: SelectedConfiguration;
  /** Missing preserves historical strict recording requirements. */
  evidencePolicy?: 'reviewed' | 'strict';
  /** Explicit native Codex configuration profile; never the dedicated account directory. */
  configurationProfile?: string;
  /** Version already measured by the native probe; selects its configuration semantics. */
  clientVersion?: string;
  /** Absent for revisions with the original strict recording policy. */
  participation?: NativeParticipation;
  /** Private, kit-created profile root. Never part of a publication. */
  profileDirectory?: string;
  executable?: string;
  /** For deterministic fixtures only; ordinary use inherits the donor's real process environment. */
  environment?: NodeJS.ProcessEnv;
  homeDirectory?: string;
  includedPlanDeclared?: boolean;
}

export interface PrepareRequest {
  task: TaskV1;
  taskDigest: string;
  runId: string;
  segmentId: string;
  workspace: string;
  runDirectory: string;
  seedPath: string;
  configuration: SelectedConfiguration;
  capabilities: ClientCapabilities;
  /** Explicit supported native permission/sandbox mode. No permission-bypass default. */
  accessMode: string;
  declarationDigest: string;
}

export interface LaunchSpec {
  executable: string;
  argv: string[];
  cwd: string;
  stdin_path: string | null;
  set_environment: Record<string, string>;
  unset_environment: string[];
  selected_configuration: SelectedConfiguration;
  native_session_id: string | null;
  declaration_sha256: string;
  /** Only non-secret declared settings. Never export this whole local launch record automatically. */
  metadata: JsonObject;
}

export interface RecorderSink {
  append(type: string, payload: JsonObject): Promise<void>;
}
export interface ProcessResult {
  pid: number;
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  started_at: string;
  ended_at: string;
  termination_reason: TerminationReason;
  stdout_path: string;
  stderr_path: string;
  capture_complete: boolean;
}
export interface RunningSession {
  pid: number;
  finished: Promise<ProcessResult>;
  stop(reason?: TerminationReason): void;
}
export interface LaunchOptions {
  runDirectory: string;
  segmentId: string;
  recorder: RecorderSink;
  maxCaptureBytes: number;
  remainingWallTimeMs: number | null;
  environment?: NodeJS.ProcessEnv;
}

export interface EvidenceSource {
  id: string;
  artifact_id: string;
  path: string;
  sha256: string;
  format: string;
  complete: boolean;
}
export interface EvidenceInventory {
  /** Historical executable version. Required by narrow native compatibility interpretations. */
  clientVersion?: string;
  runId: string;
  segmentId: string;
  rootSessionId: string | null;
  sources: EvidenceSource[];
  gaps: NormalizedEvidence['gaps'];
  /** Collection of reviewed attempts may have genuinely absent native identities. */
  evidencePolicy?: 'reviewed' | 'strict';
  /** Every discovered root/descendant, including ones whose transcript could not be collected. */
  sessions: { id: string; parent_id: string | null; source_ids: string[]; terminal_observed: boolean }[];
}
export interface CollectRequest {
  clientVersion?: string;
  runId: string;
  segmentId: string;
  runDirectory: string;
  workspace: string;
  nativeSessionId: string | null;
  process: ProcessResult;
  maxExportBytes: number;
  maxLineBytes: number;
  /** Validated earlier captures of this exact root; locator hints only, never current completion. */
  priorCaptures?: readonly EvidenceInventory[];
}
export interface ResumeRequest extends PrepareRequest {
  nativeSessionId: string;
  previousClientVersion: string;
  previousConfiguration: SelectedConfiguration;
  continuationPromptPath: string;
}

export interface ClientAdapter {
  readonly id: ClientId;
  probe(options?: ProbeOptions): Promise<ClientCapabilities>;
  /** Install only the adapter's local recorder/settings before sealing a fresh workspace inventory. No model requests. */
  initializeWorkspace?(workspace: string, task?: TaskV1): Promise<void>;
  prepare(request: PrepareRequest): Promise<LaunchSpec>;
  /** Read-only last prerequisite gate after local settings exist; must not invoke a model. */
  assertLaunchReady?(spec: LaunchSpec): Promise<void>;
  launch(spec: LaunchSpec, options: LaunchOptions): Promise<RunningSession>;
  collect(request: CollectRequest): Promise<EvidenceInventory>;
  normalize(inventory: EvidenceInventory): Promise<NormalizedEvidence>;
  resume(request: ResumeRequest): Promise<LaunchSpec>;
}
