// Regenerate reviewable task templates after compiling the library. No network or native execution.
import { createMapTask } from '../../dist/src/profiles/openpop/index.js';
import { mkdir,writeFile } from 'node:fs/promises';
import { dirname,join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('.',import.meta.url));
for(const id of ['pban-penthouse','original-map'])for(const revision of ['original-headset-v1','community-no-headset-v1','focused-no-headset-v1']){
  const result=await createMapTask({id,revision}),directory=join(root,'map',id,revision);
  await writeFile(join(directory,'task.json'),JSON.stringify(result.task,null,2)+'\n');
  for(const [path,bytes] of result.files){await mkdir(dirname(join(directory,path)),{recursive:true});await writeFile(join(directory,path),bytes);}
}
