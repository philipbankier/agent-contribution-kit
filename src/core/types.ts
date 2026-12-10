import type { ExecutionDeclarationV1, Lifecycle, Limits, ReportedOutcome, SelectedConfiguration, TaskV1, TerminationReason } from '../contracts/types.js';
import type { ClientAdapter, ClientCapabilities, LaunchSpec, ProbeOptions, ProcessResult } from './client.js';

export interface ReadinessCheck { id: string; status: 'pass' | 'fail' | 'not_run' | 'advisory'; message: string; next_action: string | null }
export interface PreparedFile { source: string; path: string; sha256: string; size_bytes: number; role: 'seed' | 'input' | 'skill' | 'instruction' | 'stock_reference' }
export interface WorkspacePreparation {
  /** Trusted, installed implementation only. Task data must never supply executable preparation code. */
  id: string;
  materialize(context: { destination: string; task: TaskV1; inputs: PreparedFile[] }): Promise<void>;
}
export interface WorkspaceSnapshot { implementation_id: string; inventory_path: string; sha256: string; file_count: number; total_bytes: number }
export interface DoctorReport {
  model_access: { model: string; verification: 'unverified'; guidance: string };
  ready: boolean; checks: ReadinessCheck[]; capabilities: ClientCapabilities | null;
  task_sha256: string; files: PreparedFile[]; inputs: { id: string; sha256: string; eligibility: 'eligible' }[];
  available_bytes: number | null;
}
export interface PrepareRunOptions {
  projectDirectory: string; taskDirectory: string; task: TaskV1; adapter: ClientAdapter;
  configuration: SelectedConfiguration; accessMode: string;
  runRoot?: string; workspaceRoot?: string; inputPaths?: Record<string, string>;
  limits?: Limits;
  limit?: ExecutionDeclarationV1['limit']; probeOptions?: ProbeOptions;
  hardwareChecks?: Record<string, (parameters: TaskV1['prerequisites']['hardware_checks'][number]['parameters']) => Promise<{ ok: boolean; message: string }>>;
  /** Explicit donor acknowledgement of account/license instructions, never manufactured by doctor. */
  acknowledgedHumanSteps?: boolean;
  workspacePreparation?: WorkspacePreparation;
}
export interface RunSegment {
  id: string; native_session_id: string | null; started_at: string | null; ended_at: string | null;
  declaration_sha256: string; recorder_seq_start: number; recorder_seq_end: number | null;
  process: ProcessResult | null; terminal_reason: TerminationReason;
  normalized_path: string | null; inventory_path: string | null; evidence_complete: boolean;
}
export interface SealedFile { id: string; role: string; name: string; path: string; sha256: string; size_bytes: number }
export interface RunState {
  schema_version: 1; run_id: string; lifecycle: Lifecycle; revision: number; created_at: string; updated_at: string;
  profile_directory?: string;
  project_directory: string; task_directory: string; run_directory: string; workspace: string;
  task: TaskV1; limits: Limits; task_sha256: string; seed_sha256: string; input_paths: Record<string, string>;
  prepared_files: PreparedFile[]; inputs: DoctorReport['inputs']; capabilities: ClientCapabilities;
  workspace_snapshot?: WorkspaceSnapshot;
  configuration: SelectedConfiguration; access_mode: string;
  execution_declaration: ExecutionDeclarationV1; execution_declaration_sha256: string;
  segments: RunSegment[]; outcome: ReportedOutcome | null;
  first_process_started_at: string | null; last_observed_at: string;
  process_identity: ProcessIdentity | null; controller_identity: ProcessIdentity | null; control_nonce: string;
  sealed_at: string | null; sealed_files: SealedFile[]; seal_sha256: string | null;
  submission: { manifest_sha256: string; pr_number: number | null; repository: string | null } | null;
  blockers: { code: string; message: string; next_action: string }[];
}
export interface ProcessIdentity { pid: number; platform: NodeJS.Platform; start_token: string }
export interface StartRunOptions { runDirectory: string; adapter: ClientAdapter; probeOptions?: ProbeOptions; hardwareChecks?: PrepareRunOptions['hardwareChecks']; onStarted?: (run: RunState) => void | Promise<void> }
export interface ResumeRunOptions extends StartRunOptions { probeOptions?: ProbeOptions; hardwareChecks?: PrepareRunOptions['hardwareChecks']; acknowledgedHumanSteps?: boolean }
export interface SealRunOptions { runDirectory: string; artifactPaths: { id: string; role: string; path: string }[]; descendantsSettled?: boolean }
export interface RunLaunch { state: RunState; spec: LaunchSpec }
