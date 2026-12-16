import test from 'node:test';
import assert from 'node:assert/strict';
import {renderSite} from '../../src/site/render.js';
import {createJoinPrompt} from '../../src/site/join.js';
import {siteInput,pin,bindRun} from './fixtures.js';
import {recordDigest} from '../../src/contracts/index.js';
import {evaluation,submission,task} from '../../fixtures/contracts/builders.js';
test('participation prompt authorizes one private attempt in the current client and reserves upload approval',()=>{
 const input=siteInput(),definition=task();
 definition.extensions={participation:{setups:['existing','dedicated'],platforms:'any'}};
 const prompt=createJoinPrompt(input.project,pin,definition);
 assert.match(prompt,/Run one private trial/);
 assert.match(prompt,/using only my included subscription/);
 assert.match(prompt,/current signed-in Codex or Claude Code/);
 assert.match(prompt,/selected model and effort in a fresh session/);
 assert.match(prompt,/Wait for approval before upload/);
 assert.ok(prompt.includes(pin.sha256));
 assert.doesNotMatch(prompt,/Ask me once which setup/);
});
test('failed eligible trials and repeats stay separate from reference entries and quality evaluation',()=>{
 const input=siteInput(),site=renderSite(input),html=site.files.get('index.html')!,json=JSON.parse(site.files.get('results.json')!);assert.equal(site.accepted_runs,2);assert.equal(site.reference_entries,1);assert.equal(json.recorded_trial_count,2);assert.equal(json.runs.length,2);assert.match(html,/Legacy reference · uncertified/);assert.match(html,/Evidence admission/);assert.match(html,/Task outcome/);assert.match(html,/Evaluation not yet recorded/);assert.equal((html.match(/data-outcome="failed"/g)??[]).length,2);assert.match(html,/Observed effort/);assert.match(html,/Unavailable/);
});
test('public detail keeps requested and observed configuration and separate device findings',()=>{const input=siteInput(),s=input.runs[0]!.submission;s.configuration.requested.model='requested-other';input.runs[0]=bindRun(s,input.runs[0]!.task);const html=renderSite(input).files.get(`runs/${s.run_id}.html`)!;assert.match(html,/Requested model/);assert.match(html,/requested-other/);assert.match(html,/Observed model/);assert.match(html,/example-model/);assert.match(html,/Task verification findings/);assert.match(html,/Not yet recorded/);assert.match(html,/No hardware required/);});
test('download outage changes availability text without rewriting model outcome',()=>{const input=siteInput(),run=input.runs[0]!;run.downloads[0]!.availability='unavailable';run.downloads[0]!.parts[0]!.url=null;const output=renderSite(input),json=JSON.parse(output.files.get('results.json')!);assert.equal(json.runs[0].submission.outcome.status,'failed');assert.match(output.files.get('index.html')!,/Some downloads unavailable/);assert.match(output.files.get(`runs/${run.submission.run_id}.html`)!,/Part 1 unavailable/);});
test('malicious title, script and tracking text are escaped rather than loaded',()=>{const input=siteInput();input.project.title='<script>window.pwned=true</script>';input.project.description='<img src="https://tracker.invalid/pixel" onerror="alert(1)">';input.references[0]!.source_description='<svg onload=alert(1)>';const html=renderSite(input).files.get('index.html')!;assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;img src=&quot;https://tracker.invalid/pixel&quot;'));assert.ok(!html.includes('<script>window'));assert.ok(!html.includes('<svg'));assert.match(html,/connect-src 'none'/);});
test('unselected external media and unsafe download links cannot become site attributes',()=>{const input=siteInput(),run=input.runs[0]!;run.media=[{artifact_id:'native',sha256:run.submission.artifacts[0]!.sha256,path:'https://tracker.invalid/x.svg',kind:'image',placement:'result',caption:'safe'}];assert.throws(()=>renderSite(input),{code:'MEDIA_BINDING'});run.media=[];run.downloads[0]!.parts[0]!.url='javascript:alert(1)';assert.throws(()=>renderSite(input),{code:'DOWNLOAD_URL'});});
test('broken receipt/report/task bindings and duplicate credit fail closed',()=>{for(const mutate of [(input:ReturnType<typeof siteInput>)=>input.runs[0]!.receipt.report_sha256='f'.repeat(64),(input:ReturnType<typeof siteInput>)=>input.runs[0]!.task.title='new task bytes',(input:ReturnType<typeof siteInput>)=>input.runs.push(structuredClone(input.runs[0]!))]){const input=siteInput();mutate(input);assert.throws(()=>renderSite(input));}});
test('an evaluation must name an accepted artifact and adoption stays explicit',()=>{const input=siteInput(),run=bindRun(submission('produced'),task());input.runs=[run];const e=evaluation();run.evaluations=[e];assert.match(renderSite(input).files.get(`runs/${run.submission.run_id}.html`)!,/Synthetic quality failure/);e.artifact_sha256='a'.repeat(64);assert.throws(()=>renderSite(input),{code:'EVALUATION_BINDING'});});
test('duplicate evaluations and falsely named content-addressed media fail closed',()=>{
 const input=siteInput(),run=bindRun(submission('produced'),task());input.runs=[run];run.evaluations=[evaluation()];assert.doesNotThrow(()=>renderSite(input));run.evaluations.push(structuredClone(run.evaluations[0]!));assert.throws(()=>renderSite(input),{code:'EVALUATION_DUPLICATE'});run.evaluations=[];
 const artifact=run.submission.artifacts[0]!;run.media=[{artifact_id:artifact.id,sha256:artifact.sha256,path:`media/${artifact.sha256}.png`,kind:'image',placement:'result',caption:'Reviewed image'}];assert.doesNotThrow(()=>renderSite(input));run.media[0]!.path=`media/${'f'.repeat(64)}.png`;assert.throws(()=>renderSite(input),{code:'MEDIA_BINDING'});run.media[0]!.path=`media/${artifact.sha256}.mp4`;assert.throws(()=>renderSite(input),{code:'MEDIA_BINDING'});
});
test('join prompt pins exact release bytes and tells onboarding to preserve the scored boundary',()=>{const input=siteInput(),prompt=createJoinPrompt(input.project,pin,input.tasks[0]!.definition);assert.ok(prompt.includes(pin.sha256));assert.ok(prompt.includes(`/releases/download/${pin.tag}/${pin.asset}`));assert.match(prompt,/Verify that exact hash before extracting/);assert.match(prompt,/fresh session/);assert.match(prompt,/without rerunning the model/);assert.match(prompt,/Do not switch to API billing/);assert.throws(()=>createJoinPrompt(input.project,{...pin,sha256:'0'.repeat(64)}),{code:'TOOLCHAIN_PIN'});});

test('an audited ineligible finding remains one historical trial but leaves eligible counts',()=>{const input=siteInput(),run=input.runs[0]!;run.report.admission='ineligible';run.report.evidence_gaps=['Later evidence review found an unsupported condition.'];run.receipt.report_sha256=recordDigest(run.report);run.receipt.supersedes='earlier-acceptance';const result=renderSite(input),data=JSON.parse(result.files.get('results.json')!);assert.equal(data.recorded_trial_count,2);assert.equal(data.eligible_trial_count,1);assert.equal(result.eligible_runs,1);assert.match(result.files.get('index.html')!,/Updated evidence finding/);assert.match(result.files.get(`runs/${run.submission.run_id}.html`)!,/historical creator decision/);});

test('skin preview distinguishes preserved candidate approval from recorded source adoption',async()=>{
 const {artifact}=await import('../../fixtures/contracts/builders.js'),input=siteInput(),t=task(),s=submission('produced');t.kind='improvement';t.title='Refine the original Magma Golem';const baseline='b'.repeat(64);t.inputs=[{id:'baseline',filename:'baseline.zip',locator:{provider:'github',repository_id:10,release_id:20,asset_id:30},size_bytes:100,sha256:baseline,extraction_root:'baseline',required:true}];t.prerequisites.input_download_bytes=100;t.improvement={target_id:'magma_golem',baseline_input_id:'baseline',baseline_revision:'original-v1',baseline_sha256:baseline,allowed_paths:['Appearance/magma_golem.png'],baseline_files:[{path:'Appearance/magma_golem.png',sha256:baseline}],approved_reference_roles:['style-reference'],before_after:{required:true,views:['front'],capture_condition_sha256:null},adoption:{repository:'creator/game',base_branch:'main',target_root:'Assets'}};const before=artifact('before','before'),after=artifact('after','after');s.artifacts.push(before,after);s.inputs=[{id:'baseline',sha256:baseline,eligibility:'eligible'}];s.improvement={target_id:'magma_golem',baseline_sha256:baseline,change_manifest_artifact_id:'output',before_artifact_ids:['before'],after_artifact_ids:['after'],summary:'Refined the face and hands while preserving the original character.'};const run=bindRun(s,t);run.receipt.creator_decision='approved_candidate';run.media=[{artifact_id:'before',sha256:before.sha256,path:`media/${before.sha256}.png`,kind:'image',placement:'before',caption:'Original front view'},{artifact_id:'after',sha256:after.sha256,path:`media/${after.sha256}.png`,kind:'image',placement:'after',caption:'Candidate front view'}];input.runs=[run];input.tasks=[{definition:t,seed:input.tasks[0]!.seed}];const page=()=>renderSite(input).files.get(`runs/${s.run_id}.html`)!;assert.match(page(),/approved candidate/);assert.match(page(),/Original front view/);assert.match(page(),/Candidate front view/);assert.match(page(),/Acceptance does not change/);const e=evaluation();e.creator_decision='adopted';e.adoption={repository:'creator/game',source_revision:'a'.repeat(40),commit:'c'.repeat(40)};run.evaluations=[e];assert.match(page(),/creator recorded integration/);assert.match(page(),/Adopted in creator\/game/);
});

test('reviewed acceptance labels limited proof without changing poor outcomes or requested/observed identities',()=>{
 const input=siteInput(),definition=task();definition.revision='reviewed-v2';definition.condition.id='reviewed-v2';definition.extensions={evidence_policy:'reviewed'};
 const run=bindRun(submission('failed'),definition);
 run.submission={...run.submission,schema_version:2};
 run.submission.configuration.observed.model={value:null,source:'unavailable',evidence:null};
 run.submission.configuration.observed.effort={value:null,source:'unavailable',evidence:null};
 const limitation='Native transcript is unavailable; the requested model was not observed.';
 run.report={...run.report,schema_version:2,validator_version:'2.0.0',evidence_policy:'reviewed',evidence_coverage:'limited',limitations:[limitation],findings:[{code:'transcript-missing',kind:'missing_evidence',message:limitation}],evidence_gaps:[limitation],submission_sha256:recordDigest(run.submission)};
 run.receipt={...run.receipt,schema_version:2,evidence_policy:'reviewed',evidence_coverage:'limited',limitations:[limitation],submission_sha256:recordDigest(run.submission),report_sha256:recordDigest(run.report)};
 input.runs=[run,input.runs[1]!];input.tasks.push({definition,seed:input.tasks[0]!.seed});
 const output=renderSite(input),index=output.files.get('index.html')!,detail=output.files.get(`runs/${run.submission.run_id}.html`)!,json=JSON.parse(output.files.get('results.json')!);
 assert.match(index,/Accepted · limited evidence/);assert.match(detail,/Accepted · limited evidence/);assert.match(detail,/requested model was not observed/);
 assert.equal(json.accepted_limited_evidence_count,1);assert.equal(json.accepted_complete_evidence_count,0);assert.equal(json.historical_eligible_trial_count,1);
 assert.equal(json.runs[0].submission.outcome.status,'failed');assert.equal(json.runs[0].submission.configuration.observed.model.value,null);
 assert.equal(json.runs[0].report.evidence_policy,'reviewed');assert.deepEqual(json.runs[0].receipt.limitations,[limitation]);
 run.receipt.evidence_coverage='complete';run.receipt.limitations=[];
 assert.throws(()=>renderSite(input),{code:'PUBLICATION_EVIDENCE_BINDING'});
});

test('new reviewed joining prompt preserves selected configuration and supports offline review and owner branches',()=>{
 const input=siteInput(),definition=task();definition.extensions={evidence_policy:'reviewed',participation:{setups:['existing','dedicated'],platforms:'any'}};
 const prompt=createJoinPrompt(input.project,pin,definition);
 assert.match(prompt,/limited-evidence label/);assert.match(prompt,/Keep my authorized permissions and account/);
 assert.match(prompt,/Preserve Persistent/);assert.match(prompt,/Local work and review may continue without GitHub/);
 assert.match(prompt,/Use a branch PR if I own the project/);assert.match(prompt,/without rerunning the model/);
 assert.match(prompt,/Ask only if a choice or permission is missing/);assert.ok(prompt.includes(pin.sha256));
});
