import { mkdir,writeFile,appendFile } from 'node:fs/promises';
import { boundedFile,inputs,kitModule } from './common.mjs';
const {github,client,policy,identity}=await inputs();
const {validateForWorkflow}=await kitModule('validation/workflow.js');
const trigger=github.triggerFromEvent(identity.event_name,await boundedFile(process.env.GITHUB_EVENT_PATH),identity);
const result=await github.runValidationJob(client,policy,trigger,identity,validateForWorkflow);
await mkdir('.contribute-validation',{mode:0o700});
await writeFile('.contribute-validation/decision.json',result.bytes,{flag:'wx',mode:0o600});
await appendFile(process.env.GITHUB_OUTPUT,`decision_sha256=${result.sha256}\nreport_sha256=${result.decision.report_sha256}\n`);
