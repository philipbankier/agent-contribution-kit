# Disposable Linux execution worker

`createLinuxWorker` runs a trusted profile command against a disposable copy of submitted files. It is separate from the data validator and the process that signs, publishes or merges results. A command returning a poor result or a nonzero exit code is still useful evidence; it is not a successful build or an acceptance decision.

## Supported boundary

This implementation requires a non-root Linux account, bubblewrap with `--disable-userns` and `--info-fd`, cgroup v2, and a working delegated systemd user manager. The fixed host executables are `/usr/bin/bwrap`, `/usr/bin/systemd-run`, `/usr/bin/systemctl` and `/usr/bin/prlimit`. They must be regular, root-owned executables that other users cannot modify. The worker fails closed when the required boundary cannot be established. It does not fall back to running a candidate directly on the host.

Before releasing the command, the worker verifies its actual user, mount, PID, network, IPC, UTS and cgroup namespace identities against the host, verifies the kernel memory/process/CPU limits, and checks that the sandbox process belongs to that resource scope. These checks use a bubblewrap startup barrier; candidate code does not run first.

Only selected runtime/tool mounts are visible read-only. Source inputs are copied into a new private `/work` directory. `/out` is a separate private output directory. The home directory and `/tmp` are fresh bounded tmpfs mounts. The root and proc mounts are read-only; device access is limited to bubblewrap's minimal `/dev`. Capabilities are dropped, new privilege acquisition is disabled, and additional user namespaces are disabled. The network namespace can support peers within the same job, but it cannot reach the host or external network.

The candidate receives a fixed clean environment plus documented tool settings. Host home directories, SSH agents, D-Bus sockets, GitHub credentials, model-provider credentials, Unity license files, USB devices, and host X/Wayland sockets are not forwarded. Runtime directories are inspected for sockets, devices and FIFOs. Input/output trees reject symbolic links and special files. Input copies also reject known credential/configuration paths, including nested `.codex`, `.claude`, `.gemini`, `.config`, `.git` and `.env`; provide a clean source snapshot without local account state. Commands are executable-plus-argv; neither the worker nor profile records build a shell command string.

## API example

Create the existing job parent with permissions `0700`. Select a reviewed, credential-free kit/tool snapshot; do not select an entire developer workspace or account directory. Mount paths are sandbox paths and are intentionally different from host paths.

```ts
import { createLinuxWorker } from '../src/worker/index.js';
import { mapforgeCheckCommand } from '../src/profiles/openpop/map.js';

const worker = await createLinuxWorker({
  jobRoot: '/srv/contribute/private-jobs',
  readOnlyMounts: [
    { source: '/usr/bin', target: '/usr/bin' },
    { source: '/usr/lib', target: '/usr/lib' },
    { source: '/usr/lib64', target: '/usr/lib64' },
    { source: '/srv/contribute/reviewed-openpop-kit', target: '/tools' },
  ],
});
const abortController = new AbortController();
const command = mapforgeCheckCommand({
  python: '/usr/bin/python3',
  kitRoot: '/tools',
  mapDirectory: '/work/map',
  output: '/out/mapforge-report.json',
});
const result = await worker.run(command, {
  inputs: [{ source: '/srv/contribute/candidate-map', target: 'map' }],
  signal: abortController.signal, // optional
});
try {
  // Inspect result.termination, exit_code and the bounded private logs.
  // Evaluate the report using the trusted profile parser.
  // Copy only reviewed output_files whose hashes still match.
} finally {
  await worker.dispose(result);
}
```

`WorkerCommand` is structurally compatible with `ProfileCommand`; existing `runProfileCommand(command, worker)` also works for commands that need no input copies. To supply inputs, call `worker.run(command, { inputs })` or bind those options in a narrow wrapper. Never take mount selections or executable selection from an untrusted result manifest.

For a compile checker, use `/usr/bin/python3`, `kitRoot: '/tools'`, `project: '/work/project'`, `cache: '/work/cache'`, and `output: '/out/compile.json'`. Add the reviewed Unity editor installation read-only at `/runtime/unity`, then pass `unity: '/runtime/unity/Editor/Unity'` to `compileCommand`. Prepare any required cache directory within the input copy. This demonstrates the path mapping; it does not certify that Unity can compile without an explicitly supported credential-free licensing arrangement. This worker does not copy or acquire a Unity license. A tool that requires unavailable credentials must report that limitation.

Some Linux distributions use different library directories. Select their canonical regular directories explicitly. Source mount roots and their ancestors must not be symlinks. Symlinks within a reviewed runtime resolve inside the sandbox, not against the host root. Broad host roots such as `/usr`, `/etc`, `/tmp` and home/account directories are rejected: unrelated applications may store private state there. The selected sources must remain trusted and stable for the lifetime of the worker; this API does not protect against a hostile administrator changing host mounts concurrently.

## Resource and publication rules

Defaults are 8 GiB aggregate memory, no swap, 256 processes/threads, 200% CPU quota, a 2-hour maximum command timeout, a shared 16 MiB stdout/stderr ceiling, an 8 GiB per-file limit, and a monitored 32 GiB/150,000-entry writable-tree ceiling. Callers can lower or explicitly raise bounded limits. Per-job systemd cgroups enforce memory/process/CPU ceilings; `prlimit` enforces per-file size, open descriptors, core dumps and locked memory. The worker never changes parent cgroup limits.

Disk bytes and entry counts are checked every 250 ms and again after termination. They are **monitored ceilings, not filesystem quotas**: a fast writer can overshoot between scans. Put job storage on a dedicated volume with a host-level quota for hostile multi-tenant use. Available capacity is checked before preparation, but that check is not a reservation. `/tmp` and the private home use bounded tmpfs and count toward the job's memory limit. Limit job concurrency separately; per-job limits are not a global scheduler.

On exit, timeout, cancellation or capture/storage overflow, the whole job scope is killed. Output inspection happens after descendants are gone. Capture is bounded across both streams. A `storage_limit` result deliberately has no publishable output inventory. Logs and `result.json` live outside `/work` and `/out`, with private permissions. Output files carry SHA-256 and size measurements; they still require the normal manifest, secret scan and publication review. Raw logs are never automatically publication artifacts.

`WorkerResult` is a local execution record, not a signed remote attestation and not proof of a model's identity. Do not trust a contributor-supplied copy of this JSON as evidence that this implementation ran. The trusted coordinator must own execution and bind reviewed outputs to its own receipt.

Preparation failures remove their incomplete copy. A startup-boundary failure retains private diagnostics and includes `details.private_job` with `job_id` and `job_directory`; the owning worker can dispose that reference after inspection. `dispose` accepts only this instance’s jobs whose scope was confirmed empty and cannot delete another path. Errors after startup also confirm cleanup before disposal is allowed. If cleanup cannot be proved, `WORKER_CLEANUP_UNCONFIRMED` retains a non-disposable job for operator recovery. Capture or output I/O failure rejects the execution record; it cannot produce `capture_complete: true`.

This is an OS namespace boundary sharing the host kernel. It has no seccomp syscall filter and does not claim VM-grade protection against kernel vulnerabilities. Run the worker under a dedicated unprivileged account on an appropriately isolated execution host. Publishing credentials belong in the separate coordinator. No headset access, license acceptance or external candidate execution was part of this worker's canary verification.

## Verification

Run `node scripts/run-tests.mjs worker` on an equipped Linux machine. The actual tests are `tests/worker/live/boundary.test.ts`; the live gate does not silently skip unsupported systems. Portable CI excludes this live suite and must not represent that exclusion as a security pass.

The suite executes harmless local commands through the real worker. It tests a synthetic forbidden host file and host write, clean environment and home, read-only tools, copied source and allowed output hashes, an outside-network positive control and denied guest connection, dropped privileges, nested namespace denial, detached-child cleanup, cancellation, shared capture limits, actual cgroup process rejection and memory kill, file/storage ceilings, literal argv, forbidden mounts, sockets and symlink inputs, and incomplete runtime failure. It does not execute submitted C#, APKs or Unity builds.
