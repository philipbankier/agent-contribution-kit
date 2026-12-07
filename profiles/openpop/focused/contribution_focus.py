#!/usr/bin/env python3
"""Focused APK condition: filter generated packaging assets, never editable source."""
import argparse, hashlib, json, os, re
from pathlib import Path
REVISION = 'focused-apk-v1'
STOCK = 'archive:battlefield-paintball-gods-pitdevil'
def digest(p):
    h=hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda:f.read(1024*1024), b''): h.update(b)
    return h.hexdigest()
def regular_tree(root):
    if root.is_symlink() or not root.is_dir(): raise ValueError('Expected regular directory')
    files=[]
    for parent, dirs, names in os.walk(root, followlinks=False):
        for name in dirs+names:
            p=Path(parent)/name
            if p.is_symlink() or not (p.is_file() or p.is_dir()): raise ValueError('Links and special files are forbidden')
        files.extend(Path(parent)/name for name in names)
    return sorted(files)
def config(path):
    d=json.loads(path.read_text())
    if set(d)!= {'revision','map_id','map_folder','retained_stock_ids'} or d['revision']!=REVISION or d['retained_stock_ids']!=[STOCK]: raise ValueError('Unknown focused condition')
    if not re.fullmatch(r'[a-z0-9][a-z0-9:_-]{0,100}',d['map_id']): raise ValueError('Invalid selected map ID')
    folder=d['map_folder']
    if not (folder=='World' or re.fullmatch(r'Maps/[a-z0-9][a-z0-9_-]{0,100}',folder)): raise ValueError('Invalid selected map folder')
    if d['map_id']==STOCK and folder!='World': raise ValueError('Stock default folder differs')
    if d['map_id'].startswith('forge:') and folder!='Maps/forge-'+d['map_id'][6:]: raise ValueError('Forge ID and folder differ')
    return d
def configure(project, map_id, folder):
    project=project.resolve(strict=True)
    source=project/'Assets/StreamingAssets/PlayableR23'
    if not (project/'ProjectSettings/ProjectVersion.txt').is_file(): raise ValueError('Expected Unity project')
    if not (source/folder).is_dir(): raise ValueError('Selected map source is absent')
    target=project/'Assets/Resources/ContributionFocusedMaps.json'
    target.parent.mkdir(parents=True,exist_ok=True)
    d={'revision':REVISION,'map_id':map_id,'map_folder':folder,'retained_stock_ids':[STOCK]}
    temporary=target.with_suffix('.pending')
    with temporary.open('x') as f: json.dump(d,f,sort_keys=True,indent=2);f.write('\n')
    try:
        config(temporary)
        if target.exists(): raise ValueError('Preserve existing selection; use a fresh isolated project')
        temporary.rename(target)
    finally:
        if temporary.exists(): temporary.unlink()
    return {'selection':str(target),'sha256':digest(target),'source_payload_pruned':False}
def stage(assets, selection, receipt):
    # The hook is allowed to mutate only Unity's generated Gradle assets path.
    raw=assets.absolute()
    if raw.resolve(strict=True)!=raw or tuple(raw.parts[-5:])!=('unityLibrary','src','main','assets','PlayableR23'): raise ValueError('Expected canonical generated unityLibrary/src/main/assets/PlayableR23')
    receipt=receipt.absolute()
    if receipt.exists() or receipt.is_relative_to(raw): raise ValueError('Receipt must be new and outside generated asset root')
    d=config(selection);files=regular_tree(raw)
    if not (raw/d['map_folder']).is_dir() or not (raw/'World').is_dir(): raise ValueError('Selected map or stock default is absent')
    forge=raw/'Maps/forge-index.json'; index=json.loads(forge.read_text())
    if not isinstance(index.get('maps'),list): raise ValueError('Invalid Forge index')
    rows=[r for r in index['maps'] if r.get('id')==d['map_id']]
    if d['map_id'].startswith('forge:') and (len(rows)!=1 or rows[0].get('folder')!=d['map_folder']): raise ValueError('Selected Forge row is missing or ambiguous')
    legacy=raw/'Legacy/manifest.json'; old=json.loads(legacy.read_text())
    if old.get('owner')!='ashfall.legacy_pack/1' or not isinstance(old.get('files'),list): raise ValueError('Invalid optional Legacy manifest')
    # Inventory every byte before any mutation. Full editable source is untouched.
    inventory=[]
    for p in files:
        rel=p.relative_to(raw).as_posix();excluded=(rel.startswith('Maps/') and rel!='Maps/forge-index.json' and not rel.startswith(d['map_folder']+'/')) or rel.startswith('Legacy/Maps/') or rel=='Legacy/Maps.meta'
        inventory.append({'path':rel,'size_bytes':p.stat().st_size,'sha256':digest(p),'action':'exclude' if excluded else 'retain'})
    index['maps']=rows;index['insertAt']=1
    old['maps']=[];old['mapCount']=0;old['files']=[p for p in old['files'] if not p.startswith('Maps/')]
    changes={forge:json.dumps(index,indent=2)+'\n',legacy:json.dumps(old,indent=2)+'\n'}
    for row in inventory:
        path=raw/row['path']
        if row['action']=='exclude':path.unlink()
        elif path in changes:
            row['action']='rewrite-index';path.write_text(changes[path]);row['after_sha256']=digest(path);row['after_size_bytes']=path.stat().st_size
    result={'schema_version':1,'revision':REVISION,'selected_map':d,'selection_sha256':digest(selection),'editable_source_pruned':False,'generated_assets_only':True,'retained_nonmap_runtime':'all core menus, equipment, original/reference character assets, cosmetics, optional legacy appearance/audio/source-art; other map payloads excluded','files':inventory,'excluded_bytes':sum(r['size_bytes'] for r in inventory if r['action']=='exclude'),'remaining_bytes':sum(p.stat().st_size for p in regular_tree(raw))}
    receipt.parent.mkdir(parents=True,exist_ok=True)
    with receipt.open('x') as f:json.dump(result,f,sort_keys=True,indent=2);f.write('\n')
    return {'receipt':str(receipt),'sha256':digest(receipt),'excluded_bytes':result['excluded_bytes'],'remaining_bytes':result['remaining_bytes']}
def main():
    p=argparse.ArgumentParser();sub=p.add_subparsers(dest='mode',required=True)
    c=sub.add_parser('configure');c.add_argument('--project',type=Path,required=True);c.add_argument('--map-id',required=True);c.add_argument('--map-folder',required=True)
    s=sub.add_parser('stage');s.add_argument('--assets',type=Path,required=True);s.add_argument('--selection',type=Path,required=True);s.add_argument('--receipt',type=Path,required=True)
    a=p.parse_args()
    try: result=configure(a.project,a.map_id,a.map_folder) if a.mode=='configure' else stage(a.assets,a.selection,a.receipt);print(json.dumps(result))
    except (ValueError,OSError,KeyError,TypeError) as e:p.exit(2,str(e)+'\n')
if __name__=='__main__':main()
