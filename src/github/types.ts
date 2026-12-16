import type { Readable } from 'node:stream';
import type { JsonValue, ProjectV1, Submission, ValidationReport, ArtifactV1, GithubLocator } from '../contracts/index.js';
import type { FileDigest, LocalPart } from '../artifacts/index.js';
export type Method='GET'|'POST'|'PUT'|'PATCH'|'DELETE';
export interface ApiOptions {
 /** Suppress credentials for this request, including every redirect. */
 anonymous?:boolean;
 /** Public metadata may use the existing account; only bounded public-resource lookups are cached. */
 publicMetadata?:boolean;
 /** Require a validated public browser asset URL and credential-free bytes. */
 publicAsset?:boolean;
 maxBytes?:number;signal?:AbortSignal
}
export interface GitHubApi {
 json(method:Method,path:string,body?:JsonValue,options?:ApiOptions):Promise<unknown>;
 upload(path:string,file:FileDigest,mediaType:string,options?:ApiOptions):Promise<unknown>;
 download(path:string,destination:string,expected:{size_bytes:number;sha256:string},options?:ApiOptions):Promise<FileDigest>;
}
export interface WireRequest {method:Method;url:URL;headers:Record<string,string>;body?:Uint8Array|Readable;signal:AbortSignal}
export interface WireResponse {status:number;headers:Record<string,string>;body:AsyncIterable<Uint8Array>;cancel:()=>void}
export type HttpDriver=(request:WireRequest)=>Promise<WireResponse>;
export interface Repository {id:number;full_name:string;name:string;owner:{login:string;id:number};default_branch:string;private:boolean;fork:boolean;parent_id:number|null;allow_merge_commit:boolean}
export interface User {id:number;login:string}
export interface Release {id:number;tag_name:string;draft:boolean;immutable:boolean;body:string;published_at:string|null;assets:ReleaseAsset[]}
export interface ReleaseAsset {id:number;name:string;size:number;state:string;digest:string|null;content_type:string}
export interface PullRequest {number:number;state:'open'|'closed';merged:boolean;merge_commit_sha:string|null;user:User;head:{sha:string;ref:string;repo:Repository};base:{sha:string;ref:string;repo:Repository};changed_files:number}
export interface ChangedFile {filename:string;status:string;previous_filename:string|null;sha:string}
export interface GitCommit {sha:string;tree_sha:string;parents:string[]}
export interface GitTreeEntry {path:string;mode:string;type:string;sha:string;size:number|null}
export interface Workflow {id:number;path:string;state:string}
export interface WorkflowRun {id:number;run_attempt:number;workflow_id:number;event:string;status:string;conclusion:string|null;head_sha:string;head_branch?:string|null;repository_id:number;head_repository_id:number|null;actor:User;triggering_actor:User;pull_requests:{number:number;head_sha:string;base_repository_id:number;head_repository_id:number}[]}
export interface RequiredCheck {name:string;app_id:number;workflow_id:number}
export interface TrustedPolicy {
 acceptance_mode?:'reviewed'|'protected';
 repository:string;
 advisory_workflow_path:string;
 validator_workflow_path:string;
 required_status_context:string;
 required_status_app_id:number;
 maintenance_checks:RequiredCheck[];
 max_changed_files?:number;
}
export type ValidationTrigger=
 |{kind:'workflow_run';run_id:number}
 |{kind:'workflow_dispatch';run_id:number;pr_number:number;head_sha:string;base_sha:string;review_maintenance:boolean}
 |{kind:'local';pr_number:number;head_sha:string;review_maintenance?:boolean};
export interface TrustedContext {
 repository:Repository;pr:PullRequest;head_sha:string;base_sha:string;changed_files:ChangedFile[];
 project:ProjectV1;route:'submission'|'creator_data'|'maintenance';reviewer:string|null;
 source_workflow_run_id:number|null;source_workflow_id:number|null;
 submission:Submission|null;submission_bytes:Buffer|null;submission_sha256:string|null;
 creator_records:{path:string;bytes:Buffer}[];
}
export type AdmissionHandler=(context:TrustedContext,client:import('./client.js').GitHubClient)=>Promise<ValidationReport>;
export interface LocalArtifactInput {id:string;role:string;name:string;media_type:string;size_bytes:number;sha256:string;parts:LocalPart[]}
export interface StageResult {repository:Repository;release:Release;package_sha256:string;artifacts:ArtifactV1[];index_asset_id:number}
export interface AssetLocation extends GithubLocator {size_bytes:number;sha256:string}
export interface MergeResult {merged:true;verified:boolean;merge_commit:string;head_sha:string;base_sha:string;reason:string|null}
