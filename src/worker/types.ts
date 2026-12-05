/** Sandbox paths, not arbitrary host paths. Compatible with the trusted OpenPop command builders. */
export interface WorkerCommand {
  implementation_id: string;
  executable: string;
  argv: readonly string[];
  cwd: string;
  timeout_seconds: number;
  env: Readonly<Record<string, string>>;
  requires_disposable_worker: true;
}
export interface ReadOnlyMount { source: string; target: string }
export interface WorkspaceInput { source: string; target: string }
export interface WorkerLimits {
  memory_bytes: number;
  processes: number;
  cpu_percent: number;
  capture_bytes: number;
  writable_bytes: number;
  writable_entries: number;
  file_bytes: number;
  timeout_seconds: number;
}
export interface LinuxWorkerOptions {
  /** Existing private parent directory. Every run creates its own child; the parent is never mounted. */
  jobRoot: string;
  /** Explicitly reviewed, credential-free runtime/tool directories. They are mounted read-only. */
  readOnlyMounts: readonly ReadOnlyMount[];
  limits?: Partial<WorkerLimits>;
}
export interface WorkerFile { path: string; size_bytes: number; sha256: string }
export interface WorkerResult {
  schema_version: 1;
  job_id: string;
  implementation_id: string;
  job_directory: string;
  workspace_directory: string;
  output_directory: string;
  stdout_path: string;
  stderr_path: string;
  exit_code: number | null;
  signal: NodeJS.Signals | null;
  termination: 'exited' | 'timed_out' | 'capture_limit' | 'storage_limit' | 'aborted';
  started_at: string;
  ended_at: string;
  capture_complete: boolean;
  output_files: WorkerFile[];
  isolation: {
    implementation: 'linux-bubblewrap-systemd-v1';
    private_namespaces: readonly ['user', 'mount', 'pid', 'network', 'ipc', 'uts', 'cgroup'];
    cgroup_limits_verified: true;
    limits: WorkerLimits;
    writable_storage: 'private-directory-with-monitored-ceiling';
    raw_logs_private: true;
  };
}
export interface WorkerRunOptions { inputs?: readonly WorkspaceInput[]; signal?: AbortSignal }
export interface WorkerJobReference { job_id: string; job_directory: string }
export interface LinuxWorker {
  run(command: WorkerCommand, options?: WorkerRunOptions): Promise<WorkerResult>;
  /** Deletes only this worker instance's finished job directory. Copy reviewed outputs first. */
  dispose(result: WorkerJobReference): Promise<void>;
}
