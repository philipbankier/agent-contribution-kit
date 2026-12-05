import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ContributeError } from '../../shared/errors.js';
import { assertSafeRelativePath } from '../../contracts/paths.js';

export function profileError(code:string,message:string,exit:2|3|6|7|8=6):never {
  throw new ContributeError(code,message,exit,'Inspect the profile report and correct the listed condition.');
}
export function relativePath(value:string):string {
  assertSafeRelativePath(value);
  return value;
}
export async function safePath(root:string,path:string):Promise<string> {
  relativePath(path); const base=await realpath(root);let cursor=base;
  for(const part of path.split('/')) {cursor=join(cursor,part);const info=await lstat(cursor);if(info.isSymbolicLink()) profileError('UNSAFE_PATH','Profile files cannot use symbolic links.',8);}
  const actual=await realpath(cursor);const rel=relative(base,actual);
  if(rel==='..'||rel.startsWith(`..${sep}`)||isAbsolute(rel)) profileError('UNSAFE_PATH','Profile file escaped its declared root.',8);
  if(!(await lstat(actual)).isFile())profileError('UNSAFE_PATH','Expected a regular profile file.',8);
  return actual;
}
export async function readBounded(root:string,path:string,maxBytes:number):Promise<Buffer> {
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1)profileError('PROFILE_SIZE_LIMIT','Profile read limit must be a positive safe integer.',2);
  const p=await safePath(root,path);const stat=await lstat(p);
  if(stat.size>maxBytes) profileError('PROFILE_SIZE_LIMIT','Profile file exceeds the declared parsing limit.');
  const chunks:Buffer[]=[];let size=0;
  const handle=await open(p,constants.O_RDONLY|constants.O_NOFOLLOW);
  for await(const part of handle.createReadStream()){size+=part.length;if(size>maxBytes)profileError('PROFILE_SIZE_LIMIT','Profile file grew beyond its declared parsing limit.');chunks.push(part);}
  const end=await lstat(p);if(stat.size!==end.size||stat.mtimeMs!==end.mtimeMs||stat.ino!==end.ino||stat.dev!==end.dev||size!==stat.size)profileError('INPUT_CHANGED','Profile input changed during its bounded read.',7);
  return Buffer.concat(chunks,size);
}
export async function fileHash(path:string):Promise<{sha256:string;size_bytes:number}> {
  const start=await lstat(path);if(!start.isFile()||start.isSymbolicLink())profileError('UNSAFE_PATH','Hash input must be a regular file.',8);
  const hash=createHash('sha256'),handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);let bytes=0;for await(const part of handle.createReadStream()){hash.update(part);bytes+=part.length;}
  const end=await lstat(path);if(start.size!==end.size||start.mtimeMs!==end.mtimeMs||start.ino!==end.ino||start.dev!==end.dev||bytes!==start.size)profileError('INPUT_CHANGED','Input changed while being hashed.',7);
  return {sha256:hash.digest('hex'),size_bytes:bytes};
}
export const bytesHash=(bytes:Uint8Array|string)=>createHash('sha256').update(bytes).digest('hex');
export async function walkFiles(root:string,maxEntries=100000):Promise<string[]> {
  const list:string[]=[];const cases=new Set<string>();
  async function walk(dir:string,prefix:string) {
    for(const entry of await readdir(dir,{withFileTypes:true})) {
      const rel=prefix?`${prefix}/${entry.name}`:entry.name;relativePath(rel);
      if(entry.isSymbolicLink()||(!entry.isFile()&&!entry.isDirectory()))profileError('UNSAFE_PATH','A profile tree contains a link or device file.',8);
      const key=rel.toLowerCase();if(cases.has(key))profileError('CASE_COLLISION','Profile tree contains case-colliding names.',8);cases.add(key);
      if(cases.size>maxEntries)profileError('PROFILE_SIZE_LIMIT','Profile tree has too many entries.');
      if(entry.isDirectory())await walk(join(dir,entry.name),rel);else list.push(rel);
    }
  }
  await walk(resolve(root),'');return list.sort();
}
