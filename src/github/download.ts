import type { ArtifactPart } from '../contracts/types.js';
import type { FileDigest } from '../artifacts/index.js';
import { GitHubClient } from './client.js';
import { reject } from './errors.js';
/** Resolve numeric identities through GitHub APIs; contributor-supplied URLs are never used. */
export async function downloadArtifactPart(client:GitHubClient,part:ArtifactPart,destination:string,options:{anonymous?:boolean;signal?:AbortSignal}={}):Promise<FileDigest>{
 const anonymous=options.anonymous??true;
 const repository=await client.repository(part.repository_id,anonymous);
 if(repository.id!==part.repository_id||repository.private)reject('ASSET_REPOSITORY','Artifact repository identity is not a public repository.');
 const release=await client.release(repository.full_name,part.release_id,anonymous);
 if(release.id!==part.release_id||release.draft||release.published_at===null)reject('ASSET_RELEASE','Artifact release is not a published release.');
 const matches=(await client.listAssets(repository.full_name,part.release_id,anonymous)).filter(asset=>asset.id===part.asset_id);
 if(matches.length!==1)reject('ASSET_MEMBERSHIP','The asset does not belong uniquely to the declared release.');
 const asset=matches[0]!;
 if(asset.state!=='uploaded'||asset.size!==part.size_bytes||(asset.digest!==null&&asset.digest!==`sha256:${part.sha256}`))reject('ASSET_INTEGRITY','The declared artifact part differs from GitHub asset metadata.');
 return client.downloadAsset(repository.full_name,part.asset_id,destination,part,{anonymous,...(options.signal?{signal:options.signal}:{})});
}
/** Authenticate only public metadata when an account exists; every artifact byte remains anonymous. */
export async function downloadPublicArtifactPart(client:GitHubClient,part:ArtifactPart,destination:string,options:{signal?:AbortSignal}={}):Promise<FileDigest>{
 const repository=await client.publicRepository(part.repository_id);
 return client.downloadPublicAsset(repository.full_name,part.release_id,part.asset_id,destination,part,options);
}
