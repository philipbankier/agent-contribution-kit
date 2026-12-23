import { canonicalJson, recordDigest } from '../contracts/index.js';
import type { ArtifactV1, CheckResult, Submission, TaskV1, EvidenceFinding } from '../contracts/types.js';
import { compatibleClient } from '../clients/compatibility.js';
import { participationPolicy, participationProblems } from '../core/participation.js';
import { check } from './shared.js';
export function validateConditions(
  submission: Omit<Submission, 'artifacts' | 'project_id' | 'contributor'>, task: TaskV1,
  scope: 'submission' | 'sealed-run' = 'submission',
): { checks: CheckResult[]; ineligible: string[]; gaps: string[]; findings: EvidenceFinding[] } {
  const ineligible: string[] = [], gaps: string[] = [], findings: EvidenceFinding[] = [];
  const policy = participationPolicy(task);
  const require = (condition: boolean, message: string) => { if (!condition) { ineligible.push(message); findings.push({ code: 'task-condition', kind: 'condition_violation', message }); } };
  require(submission.task_definition_sha256 === recordDigest(task), 'Task definition differs from the exact trusted revision.');
  require(submission.condition_id === task.condition.id && submission.seed_sha256 === task.seed.sha256, 'Initial prompt or execution condition differs from the trusted task.');
  require(submission.workspace.excluded_prior_work, 'Prior submissions were not excluded from the fresh execution context.');
  require(task.condition.allowed_surfaces.includes(submission.harness.surface), 'The selected agent surface is not permitted.');
  const unavailableDesktopVersion = task.extensions?.evidence_policy === 'reviewed' && submission.schema_version === 2 && submission.harness.client === 'claude-code' && submission.harness.surface === 'desktop' && submission.harness.adapter_version === '1.6.0' && submission.harness.client_version === 'unknown' && submission.segments.every(segment => segment.native_session_id === null) && submission.evidence.transcripts.length === 0 && !policy?.client_versions?.[submission.harness.client];
  if (unavailableDesktopVersion) gaps.push('The desktop client version is unavailable without a native transcript.');
  else require(compatibleClient(submission.harness.client, submission.harness.client_version, submission.harness.adapter_version), 'The recorded CLI and adapter versions are incompatible.');
  for (const id of task.condition.required_capabilities) require(submission.harness.capabilities.some(capability => capability.id === id && capability.available), `Required capability is missing: ${id}.`);
  const unavailableAuthentication = (submission.schema_version === 2 || task.extensions?.evidence_policy !== undefined) && submission.authentication.account_mode === 'unknown' && submission.authentication.source === 'unavailable';
  require(submission.authentication.client === submission.harness.client && (submission.authentication.account_mode === 'subscription' || unavailableAuthentication) && submission.authentication.included_plan_declared, 'Eligible included-plan subscription use was not established or declared.');
  if (submission.authentication.source === 'unavailable') gaps.push('Subscription authentication has no observation or declaration source.');
  if (submission.authentication.source !== 'declared') gaps.push('These client versions have no public subscription attestation mapping; use an explicit authentication declaration without claiming native proof.');
  for (const descriptor of task.checks.filter(item => item.stage === 'admission')) if (!['native-evidence-v1', 'initial-conditions-v1', 'artifact-integrity-v1', 'schema-v1'].includes(descriptor.implementation_id)) {
    const message = `Unsupported trusted admission implementation: ${descriptor.implementation_id}.`;
    gaps.push(message); findings.push({ code: 'unsupported-admission-check', kind: 'condition_violation', message });
  }
  const declaration = submission.execution_declaration;
  for (const problem of participationProblems(task, declaration.extensions?.participation, submission.harness.client,
    submission.harness.surface, submission.harness.client_version, submission.configuration.requested.model)) require(false, problem);
  if (policy) {
    require(submission.harness.adapter_version === '1.6.0', 'This task requires the participation-aware recorder.');
    const usage = submission.extensions?.usage;
    const present = !!usage && typeof usage === 'object' && !Array.isArray(usage);
    require(present && ['observed','partial','unavailable'].includes(String(usage.coverage)) &&
      [usage.skills_used, usage.tools_used].every(list => Array.isArray(list) && list.length <= 256 && list.every(item => typeof item === 'string' && item.length <= 128)),
      'The public setup disclosure is missing or invalid.');
    const absent = submission.outcome.missing_deliverables;
    require(new Set(absent.map(a => a.role)).size === absent.length &&
      absent.every(a => task.deliverables.some(d => d.role === a.role && d.allowed_absence_reasons.includes(a.reason))), 'Invalid, repeated or unrecognized absence declaration.');
    const observed = submission.configuration.observed.model.value;
    if (policy.models) {
      require(policy.models.includes(submission.configuration.requested.model), 'The requested model must match the published allowlist.');
      if (observed) require(policy.models.includes(observed), 'The observed model must match the published allowlist.');
      else gaps.push('The model allowlist has no observed native model identity.');
    }
    const platform = declaration.extensions?.environment;
    if (policy.platforms === 'listed') require(!!platform && typeof platform === 'object' && !Array.isArray(platform) &&
      task.prerequisites.platforms.some(p => p.os === platform.os && p.arch === platform.arch), 'Platform does not match the creator list.');
    if (submission.harness.surface === 'desktop') require(declaration.limit.kind === 'none', 'App sessions cannot attest an elapsed-time limit.');
  }
  require(declaration.continuation_policy === task.execution.continuation_policy && declaration.model_switch_policy === task.execution.model_switch_policy, 'The sealed continuation or model policy differs from the creator policy.');
  require(canonicalJson(declaration.selected_configuration) === canonicalJson(submission.configuration.requested), 'Requested configuration differs from the pre-execution declaration.');
  if (task.condition.settings === 'fixed') require(canonicalJson(submission.configuration.requested) === canonicalJson(task.condition.fixed_configuration), 'Requested settings differ from the fixed task condition.');
  if (declaration.limit.kind !== 'none') require(task.execution.limit.donor_selectable && (task.execution.limit.min_seconds === null || declaration.limit.seconds >= task.execution.limit.min_seconds) && (task.execution.limit.max_seconds === null || declaration.limit.seconds <= task.execution.limit.max_seconds), 'The elapsed limit is not permitted by the published task.');
  require(submission.segments.length === 1 || task.execution.continuation_policy === 'same_session', 'This task does not permit continuation segments.');
  require(submission.segments.every(segment => segment.native_session_id === submission.segments[0]!.native_session_id && segment.parent_session_id === null), 'Continuation changed the original native root session.');
  for (const input of task.inputs) {
    const claimed = submission.inputs.find(item => item.id === input.id);
    if (input.required) require(claimed?.sha256 === input.sha256 && claimed.eligibility === 'eligible', `Required initial input was not eligible: ${input.id}.`);
    else if (claimed) require(claimed.sha256 === input.sha256 && claimed.eligibility === 'eligible', `Optional input differed from its published bytes: ${input.id}.`);
  }
  require(submission.inputs.every(input => task.inputs.some(published => published.id === input.id)), 'An undeclared input was added to the initial condition.');
  if (!task.execution.allowed_terminal_reasons.includes(submission.outcome.terminal_reason) || submission.outcome.status === 'interrupted') {
    const message = 'The final execution ending is not a permitted whole-trial ending.';
    gaps.push(message);
    findings.push({ code: 'trial-ending', kind: submission.outcome.terminal_reason === 'unknown' ? 'missing_evidence' : !task.execution.allowed_terminal_reasons.includes(submission.outcome.terminal_reason) ? 'condition_violation' : 'task_outcome', message });
  }
  for (const violation of submission.outcome.observed_violations) {
    const message = `Reported task violation: ${violation}`;
    ineligible.push(message); findings.push({ code: 'reported-task-violation', kind: 'condition_violation', message });
  }
  if (submission.outcome.status !== 'produced') findings.push({ code: 'task-outcome', kind: 'task_outcome', message: `The attempt outcome is ${submission.outcome.status}.` });
  // An improvement proposal is supplied during packaging, after the original run is sealed.
  if (task.kind === 'improvement') {
    if (scope === 'submission') require(submission.improvement?.target_id === task.improvement!.target_id && submission.improvement.baseline_sha256 === task.improvement!.baseline_sha256, 'The improvement targets a different baseline or target.');
  } else require(submission.improvement === undefined, 'A benchmark cannot carry an improvement target.');
  const checks = [check('initial-conditions', ineligible.length ? 'fail' : 'pass', ineligible.join(' ') || 'Published task, input identities, configuration and declarations match.')];
  if (scope === 'sealed-run' && task.kind === 'improvement')
    checks.push(check('improvement-target', 'not_run', 'The improvement proposal requires separate package checks.'));
  for (const message of gaps) if (!findings.some(f => f.message === message)) findings.push({ code: 'condition-evidence-unavailable', kind: 'missing_evidence', message });
  return { checks, ineligible, gaps, findings };
}
export function deliveryChecks(submission: Pick<Submission, 'outcome'> & { artifacts: Pick<ArtifactV1, 'role' | 'media_type' | 'size_bytes'>[] }, task: TaskV1): CheckResult[] {
  const checks: CheckResult[] = [];
  for (const deliverable of task.deliverables) {
    const files = submission.artifacts.filter(artifact => artifact.role === deliverable.role);
    const absent = submission.outcome.missing_deliverables.find(item => item.role === deliverable.role);
    const message = files.length ? `${files.length} artifact(s) declared for this role; quality and task-specific behavior remain separate checks.` : absent ? `Observed absence: ${absent.reason}.` : 'No artifact or absence reason was supplied.';
    const valid = files.length ? (!task.extensions?.participation || !absent) && files.every(file => file.size_bytes <= deliverable.size_ceiling_bytes && file.media_type === deliverable.media_type) : !deliverable.required_for_success || submission.outcome.status !== 'produced' && absent !== undefined && deliverable.allowed_absence_reasons.includes(absent.reason);
    checks.push(check(`delivery-${deliverable.role}`, valid ? 'pass' : 'fail', message));
  }
  for (const descriptor of task.checks) if (descriptor.stage !== 'admission') checks.push(check(descriptor.id, 'not_run', `Requires separate trusted ${descriptor.stage} verification (${descriptor.implementation_id}); no submitted code was executed.`));
  return checks;
}

/** Delivery correctness is separate from execution coverage. Bad output is
 * useful; false delivery claims and explicit artifact limits remain blockers. */
export function deliveryFindings(submission: Pick<Submission, 'outcome'> & { artifacts: Pick<ArtifactV1, 'role' | 'media_type' | 'size_bytes'>[] }, task: TaskV1): EvidenceFinding[] {
  const findings: EvidenceFinding[] = [];
  for (const deliverable of task.deliverables) {
    const files = submission.artifacts.filter(artifact => artifact.role === deliverable.role);
    const absent = submission.outcome.missing_deliverables.filter(item => item.role === deliverable.role);
    if (files.some(file => file.size_bytes > deliverable.size_ceiling_bytes || file.media_type !== deliverable.media_type)) findings.push({ code: 'delivery-condition', kind: 'condition_violation', message: `The ${deliverable.role} artifact violates its published media type or size limit.` });
    if (files.length && absent.length || absent.length > 1 || absent.some(item => !deliverable.allowed_absence_reasons.includes(item.reason))) findings.push({ code: 'delivery-contradiction', kind: 'integrity_violation', message: `The ${deliverable.role} artifact and absence declarations disagree.` });
    if (!files.length && deliverable.required_for_success) {
      if (submission.outcome.status === 'produced' || !absent.length) findings.push({ code: 'delivery-claim-unsubstantiated', kind: 'condition_violation', message: `Required delivery role is missing without a permitted failed-attempt declaration: ${deliverable.role}.` });
      else findings.push({ code: 'task-output-absent', kind: 'task_outcome', message: `The attempt did not produce ${deliverable.role}: ${absent[0]!.reason}.` });
    }
  }
  return findings;
}
