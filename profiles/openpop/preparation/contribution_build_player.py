#!/usr/bin/env python3
"""Build a Linux rig player in a new retained source copy. Never overlay, prune or install."""
import argparse
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--source', type=Path)
    parser.add_argument('--unity', default=os.environ.get('ASHFALL_UNITY', ''))
    parser.add_argument('--deep', action='store_true')
    parser.add_argument('--release', action='store_true')
    args = parser.parse_args()
    if not args.unity:
        parser.error('Set ASHFALL_UNITY to the verified Unity executable, or pass --unity.')
    unity = Path(args.unity).resolve(strict=True)
    source = (args.source or Path(__file__).resolve().parents[2] / 'unity').resolve(strict=True)
    output = args.out.resolve()
    project = output.with_name(output.name + '.source')
    log = output.with_name(output.name + '.build.log')
    for path in (output, project, log):
        if path.exists() or path.is_symlink():
            parser.error('Build, private source and log must all be new: ' + str(path))
        if path == source or source in path.parents:
            parser.error('Build outputs must be outside the trial Unity project.')
    for top in ('Assets', 'Packages', 'ProjectSettings'):
        root = source / top
        if not root.is_dir() or root.is_symlink():
            parser.error('Project needs ordinary Assets, Packages and ProjectSettings directories.')
        for directory, dirs, files in os.walk(root, followlinks=False):
            for name in dirs + files:
                path = Path(directory) / name
                mode = path.lstat().st_mode
                if not (stat.S_ISDIR(mode) or stat.S_ISREG(mode)):
                    parser.error('Private build source cannot contain links or device files: ' + str(path))
    project.parent.mkdir(parents=True, exist_ok=True)
    project.mkdir()
    for top in ('Assets', 'Packages', 'ProjectSettings'):
        shutil.copytree(source / top, project / top, symlinks=False)
    command = [str(unity), '-batchmode', '-quit', '-projectPath', str(project), '-buildTarget', 'Linux64',
               '-executeMethod', 'Ashfall.Editor.Playable.R26LinuxBuild.BuildLinux', '-ashfallLinuxBuild',
               str(output / 'AshfallLinux.x86_64'), '-ashfallDeepProfile', str(args.deep).lower(),
               '-ashfallDevelopment', str(not args.release).lower(), '-logFile', str(log)]
    result = subprocess.run(command, check=False, timeout=7200)
    receipt = {'schema_version': 1, 'source': str(source), 'private_project': str(project),
               'output': str(output), 'log': str(log), 'exit_code': result.returncode,
               'player_present': (output / 'AshfallLinux.x86_64').is_file(), 'installed': False}
    (project / 'contribution-build.json').write_text(json.dumps(receipt, indent=2) + '\n')
    return result.returncode or (0 if receipt['player_present'] else 2)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except subprocess.TimeoutExpired:
        sys.stderr.write('Build timed out; retained private source and log are inconclusive evidence.\n')
        sys.exit(2)
