#!/usr/bin/env python3
"""Explicit, fresh-output desktop capture and two-peer helpers for the prepared kit."""
import argparse,json,os,pathlib,subprocess,sys

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=('capture','play'))
    parser.add_argument('map')
    parser.add_argument('output')
    parser.add_argument('--build',default=os.environ.get('FORGE_BUILD',''))
    parser.add_argument('--minutes',type=float,default=1.5)
    parser.add_argument('--shots',default='auto')
    args=parser.parse_args()
    if not args.build:parser.error('Set FORGE_BUILD to an explicit Linux rig build or pass --build.')
    build=pathlib.Path(args.build).resolve();exe=build/'AshfallLinux.x86_64'
    if not exe.is_file():parser.error('The selected Linux player does not exist.')
    if not 0<args.minutes<=60:parser.error('Minutes must be between zero and sixty.')
    out=pathlib.Path(args.output).resolve()
    if out.exists():parser.error('Output exists; choose a new output directory to preserve prior evidence.')
    out.parent.mkdir(parents=True,exist_ok=True)
    mapid=args.map if ':' in args.map or args.map in ('range','valley','cyber_bird') else 'forge:'+args.map
    here=pathlib.Path(__file__).resolve().parent
    if args.action=='play':
        cmd=[sys.executable,str(here.parent/'mp-rig/mp_rig.py'),'run','--build',str(build),'--map',mapid,'--minutes',str(args.minutes),'--mode','mp','--joiners','1','--roam','both','--routine','soak','--batch','--out',str(out)]
        return subprocess.run(cmd,check=False,timeout=int(args.minutes*60+600)).returncode
    out.mkdir();private=out/'private-peer-state';private.mkdir()
    env=dict(os.environ,XDG_CONFIG_HOME=str(private))
    shots=args.shots if args.shots=='auto' else str(pathlib.Path(args.shots).resolve(strict=True))
    cmd=[str(exe),'-batchmode','-screen-fullscreen','0','-screen-width','960','-screen-height','540','-force-vulkan','-logFile',str(out/'player.log'),'-ashfallMapCapture',shots,'-ashfallMapCaptureMap',mapid,'-ashfallMapCaptureOut',str(out),'-ashfallMapCaptureSettle','4']
    with (out/'process.log').open('x') as log:
        result=subprocess.run(cmd,env=env,cwd=out,stdout=log,stderr=subprocess.STDOUT,check=False,timeout=480)
    receipt={'exit_code':result.returncode,'captures_present':(out/'captures.json').is_file(),'quest_verified':False,'full_match_verified':False,'build':str(build),'map':mapid}
    (out/'process-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
    return result.returncode or (0 if receipt['captures_present'] else 2)

if __name__=='__main__':
    try:raise SystemExit(main())
    except subprocess.TimeoutExpired:
        print('Desktop check timed out; preserve output and mark it inconclusive.',file=sys.stderr);raise SystemExit(2)
