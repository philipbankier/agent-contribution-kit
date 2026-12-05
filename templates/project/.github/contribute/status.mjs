import { boundedFile,inputs } from './common.mjs';
const {github,client,policy,identity}=await inputs();
const decision=process.env.CONTRIBUTE_DECISION_SHA256,report=process.env.CONTRIBUTE_REPORT_SHA256,artifact=Number(process.env.CONTRIBUTE_REPORT_ARTIFACT_ID);
if(!/^[a-f0-9]{64}$/.test(decision??'')||!/^[a-f0-9]{64}$/.test(report??'')||!Number.isSafeInteger(artifact)||artifact<1)throw new Error('Missing trusted validation outputs.');
await github.publishValidationStatus(client,policy,identity,{decision_bytes:await boundedFile('.contribute-validation/decision.json'),decision_sha256:decision,report_sha256:report,artifact_id:artifact});
