import { fail } from './internal.js';

/** Portable path policy: no traversal, aliases, NTFS streams, or Windows device names. */
export function validateArchivePath(path: string, directory = false): string {
  if (typeof path!=='string' || path.length===0 || Buffer.byteLength(path,'utf8')>4096 || path!==path.normalize('NFC')
    || /[\u0000-\u001f\u007f-\u009f\ufffd\\:<>"|?*]/u.test(path) || /[\ud800-\udfff]/u.test(path)) {
    fail('UNSAFE_PATH','An archive entry has an unsafe or non-canonical path.');
  }
  const normalized=directory && path.endsWith('/') ? path.slice(0,-1) : path;
  if (!normalized || normalized.startsWith('/') || normalized.endsWith('/')) fail('UNSAFE_PATH','An archive path must be relative and canonical.');
  for(const segment of normalized.split('/')) {
    if(!segment || segment==='.' || segment==='..' || /[. ]$/.test(segment) || Buffer.byteLength(segment,'utf8')>255
      || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(segment)) {
      fail('UNSAFE_PATH','An archive path contains an unsafe or reserved component.');
    }
  }
  return normalized;
}
export function assertAllowedRoot(path: string, directory: boolean, roots?: readonly string[]): void {
  if(roots===undefined) return;
  if(!roots.length) fail('UNEXPECTED_ROOT','No archive roots are permitted.');
  for(const root of roots) validateArchivePath(root);
  if(!roots.some(root=>path===root || path.startsWith(`${root}/`) || (directory && root.startsWith(`${path}/`)))) {
    fail('UNEXPECTED_ROOT','The archive contains a path outside the permitted extraction roots.');
  }
}
export class PathInventory {
  private readonly nodes=new Map<string,{original:string;kind:'file'|'directory';explicit:boolean}>();
  add(path: string, directory: boolean): void {
    const segments=path.split('/');
    for(let i=1;i<=segments.length;i++) {
      const original=segments.slice(0,i).join('/');const key=original.toLowerCase();
      const final=i===segments.length;const kind=final&&!directory?'file':'directory';
      const previous=this.nodes.get(key);
      if(previous) {
        if(previous.original!==original) fail('PATH_COLLISION','The archive contains case-colliding paths.');
        if(previous.kind!==kind) fail('PATH_COLLISION','An archive path is both a file and a directory.');
        if(final && previous.explicit) fail('PATH_COLLISION','The archive contains a duplicate path.');
        if(final) previous.explicit=true;
      } else this.nodes.set(key,{original,kind,explicit:final});
    }
  }
}
