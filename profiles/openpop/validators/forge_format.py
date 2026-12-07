#!/usr/bin/env python3
"""Read-only wrapper around the publisher-pinned format checker. Run in a disposable worker."""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import tempfile

PINNED = {
    "forge_install.py": "a6931a14f2d63067c9a56563e74c35391495aa934a1419cb99a6411462057eaf",
    "host_presets.py": "ff51643f1c684d641309dc929f6e64523c219d8f0d8b1d5bfc362fbaafa95092",
}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--trusted-tools", required=True, type=Path)
    parser.add_argument("--map", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    sources = {}
    for name, expected in PINNED.items():
        source = args.trusted_tools / name
        data = source.read_bytes()
        if source.is_symlink() or hashlib.sha256(data).hexdigest() != expected:
            raise ValueError("Trusted format checker source differs from the pinned publisher copy")
        sources[name] = data
    if args.output.exists():
        raise ValueError("Format report output must be new")
    # The pinned publisher module imports POSIX locking for its installer. Do not
    # stub that dependency or imply Windows format validation succeeded.
    if sys.platform == "win32":
        sys.stderr.write("FORGE_PLATFORM_UNSUPPORTED: v1 publisher checker requires POSIX fcntl locking; run it in the task's declared Linux environment (the checker also runs on macOS). No format check was performed.\n")
        return 2
    # Only the verified baseline tool directory is on the import path; no candidate Python is imported.
    with tempfile.TemporaryDirectory(prefix="openpop-format-") as scratch:
        for name, data in sources.items():
            (Path(scratch) / name).write_bytes(data)
        sys.path.insert(0, scratch)
        spec = importlib.util.spec_from_file_location("openpop_trusted_forge", Path(scratch) / "forge_install.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        errors, warnings = module.validate(str(args.map.resolve()))
        report = {"schema_version": 1, "errors": errors, "warnings": warnings, "stats": module.validate.stats}
    with args.output.open("x", encoding="utf-8") as output:
        json.dump(report, output, sort_keys=True)
        output.write("\n")
    return 1 if errors else 0

if __name__ == "__main__":
    sys.exit(main())
