import type { ProjectV1, TaskV1 } from '../contracts/index.js';
import { assertRecord } from '../contracts/index.js';
import type { ToolchainPin } from './types.js';
import { validateToolchainPin, githubUrl } from './safety.js';
export function createJoinPrompt(project: ProjectV1, pin: ToolchainPin, task?: TaskV1): string {
    assertRecord('project', project);
    validateToolchainPin(pin);
    if (task)
        assertRecord('task', task);
    if (task?.extensions?.participation) {
        const archive = githubUrl(pin.repository, `releases/download/${encodeURIComponent(pin.tag)}/${encodeURIComponent(pin.asset)}`);
        return `Help me contribute to ${githubUrl(project.repository, '')} using ${task.id}@${task.revision}.
Verify and extract this kit, then follow skills/contribute-join/SKILL.md.
${archive}
SHA-256: ${pin.sha256}

Check my current Claude Code or Codex setup and GitHub sign-in without starting a model. Ask me once which setup and model to use. Default to my existing setup where allowed. Use my included subscription only, in a fresh session. Preserve the result even if something is missing. Show me the redacted files, usage disclosure and exact PR. Keep skill files private unless I opt in. Wait for approval before upload.
`;
    }
    return `Help me contribute one full recorded ${task?.kind === 'improvement' ? 'improvement attempt' : 'trial'} to ${project.title}.\n\nProject: ${githubUrl(project.repository, '')}\n${task ? `Task: ${task.id}@${task.revision}\nCondition: ${task.condition.id}\n` : ''}\nHandle the technical setup with me. Show the actual project receiver and check my installed CLI first. Choose a model the signed-in client offers. Keep my current installation. Ask before changing software or switching agents. Model entitlement and remaining allowance are unverified until the provider responds. Use my own installed Claude Code, Codex, or Antigravity CLI and existing subscription sign-in. Check compatibility, required inputs, disk space and access before starting. Do not switch to API billing, buy credits, or use another person's account.\n\nInstall only the reviewed Agent Contribution Kit archive:\n${githubUrl(pin.repository, `releases/download/${encodeURIComponent(pin.tag)}/${encodeURIComponent(pin.asset)}`)}\nSHA-256: ${pin.sha256}\nVerify that exact hash before extracting or running anything. Read skills/contribute-join/SKILL.md from the verified archive. Do not install a mutable latest version or execute setup code supplied by a contributor.\n\nHelp me choose ${task ? 'a supported model and effort' : 'a task, supported model and effort'}, explain the conditions and any human setup steps, then use the kit's readiness check. Ask before starting a model run or granting access. Launch the scored trial in its own fresh session; do not give it this onboarding conversation, other entries, or the results gallery.\n\nRun one complete attempt. A faithfully recorded poor result is useful. Preserve the original output and evidence, inspect the sealed originals and actual redacted export locally. Disclose any workstation skills or extra guidance used. Show me the precise project, donor identity, PR, note and release inventory using preview-submit before uploading, then submit the single-run PR through my GitHub account. If upload fails, resume the upload without rerunning the model.\n`;
}
