import type { ProjectV1, TaskV1 } from '../contracts/index.js';
import { assertRecord } from '../contracts/index.js';
import type { ToolchainPin } from './types.js';
import { validateToolchainPin, githubUrl } from './safety.js';
export function createJoinPrompt(project: ProjectV1, pin: ToolchainPin, task?: TaskV1): string {
    assertRecord('project', project);
    validateToolchainPin(pin);
    if (task)
        assertRecord('task', task);
    return `Help me contribute one full recorded ${task?.kind === 'improvement' ? 'improvement attempt' : 'trial'} to ${project.title}.\n\nProject: ${githubUrl(project.repository, '')}\n${task ? `Task: ${task.id}@${task.revision}\nCondition: ${task.condition.id}\n` : ''}\nHandle the technical setup with me. Use my own installed Claude Code, Codex, or Antigravity CLI and existing subscription sign-in. Check compatibility, required inputs, disk space and access before starting. Do not switch to API billing, buy credits, or use another person's account.\n\nInstall only the reviewed Agent Contribution Kit archive:\n${githubUrl(pin.repository, `releases/download/${encodeURIComponent(pin.tag)}/${encodeURIComponent(pin.asset)}`)}\nSHA-256: ${pin.sha256}\nVerify that exact hash before extracting or running anything. Read skills/contribute-join/SKILL.md from the verified archive. Do not install a mutable latest version or execute setup code supplied by a contributor.\n\nHelp me choose ${task ? 'a supported model and effort' : 'a task, supported model and effort'}, explain the conditions and any human setup steps, then use the kit's readiness check. Ask before starting a model run or granting access. Launch the scored trial in its own fresh session; do not give it this onboarding conversation, other entries, or the results gallery.\n\nRun one complete attempt. A faithfully recorded poor result is useful. Preserve the original output and evidence, show me the export and redactions, then submit the single-run PR through my GitHub account. If upload fails, resume the upload without rerunning the model.\n`;
}
