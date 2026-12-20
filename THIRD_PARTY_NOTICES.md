# Third-party notices and publisher-source inventory

Inventory for Agent Contribution Kit 0.1.0-dev.3. Package names, versions and license identifiers below were read from the installed production dependency tree and its package metadata. Full notice texts are reproduced from the named local files. The authored kit code uses the root MIT LICENSE. This inventory does not relicense the listed third-party or publisher-supplied material.

The production ZIP includes the selected production package directories, including their license files, and `profiles/openpop/`. OpenPop source-test fixtures are identified separately below; they are repository files and are not part of the current production ZIP payload. The small published verification JSON files are measurements/receipts, not copies of the full game or its asset packs.

## Bundled production JavaScript packages

Inventory command: `npm ls --omit=dev --all --parseable`. Development-only dependencies are excluded. “Direct” means listed in the kit’s `dependencies`; the remaining packages are transitive production dependencies.

| Package | Installed version | Relationship | Declared license | Bundled original notice |
| --- | --- | --- | --- | --- |
| ajv | 8.20.0 | Direct | MIT | `node_modules/ajv/LICENSE` |
| ajv-formats | 3.0.1 | Direct | MIT | `node_modules/ajv-formats/LICENSE` |
| buffer-crc32 | 1.0.0 | Transitive | MIT | `node_modules/buffer-crc32/LICENSE` |
| commander | 15.1.0 | Direct | MIT | `node_modules/commander/LICENSE` |
| fast-deep-equal | 3.1.3 | Transitive | MIT | `node_modules/fast-deep-equal/LICENSE` |
| fast-uri | 3.1.9 | Transitive | BSD-3-Clause | `node_modules/fast-uri/LICENSE` |
| json-schema-traverse | 1.0.0 | Transitive | MIT | `node_modules/json-schema-traverse/LICENSE` |
| pend | 1.2.0 | Transitive | MIT | `node_modules/pend/LICENSE` |
| require-from-string | 2.0.2 | Transitive | MIT | `node_modules/require-from-string/license` |
| smol-toml | 1.9.1 | Direct | BSD-3-Clause | `node_modules/smol-toml/LICENSE` |
| yauzl | 3.4.0 | Direct | MIT | `node_modules/yauzl/LICENSE` |
| yazl | 3.3.1 | Direct | MIT | `node_modules/yazl/LICENSE` |

## Offline SVG preview dependencies

- `@resvg/resvg-wasm` 2.6.2 (direct): MPL-2.0. Unmodified WebAssembly and JavaScript distributed through npm. Corresponding source: https://github.com/thx/resvg-js/tree/v2.6.2. The original license is bundled at `profiles/site-preview/resvg-LICENSE.txt`; source files remain under their upstream licenses.
- `saxes` 6.0.0 (direct): ISC, upstream original notice `profiles/site-preview/saxes-LICENSE.txt`.
- `xmlchars` 2.2.0 (transitive): MIT, original notice `node_modules/xmlchars/LICENSE`.
- Noto Sans (unmodified font): SIL Open Font License 1.1, original notice `profiles/site-preview/OFL.txt`; provenance and byte hash in `profiles/site-preview/README.md`.

## OpenPop 1.0.4 publisher materials

Source: the creator-provided [OpenPop 1.0.4 developer kit](https://drive.google.com/drive/folders/1a1ZB4WCGmDlbHvXN6cK00vDU6wmJmR58), identified by the publisher’s `CHECKSUMS.sha256`. The tool snapshots come from `02-Authoring-and-tests-openpop-1.0.4.zip`, SHA-256 `bc06d09cd1983c872eeb8aa9d934d640341eba9b51a8657eaf03b7a5ee310a4b`. The map catalog source comes from `01-Unity-project-openpop-1.0.4.zip`, SHA-256 `1441f2e6a0d9771bde9fa7b54d78320ffbf42bdc2ca77979a961f3b1b0c4bcfd`.

The listed copied tools and the examined source directories from `openpop/` through their tool directories contain no separate license/notice file; the copied tool files contain no copyright or license header. No SPDX license, named copyright owner or redistribution grant is invented here. Attribution is to the OpenPop publisher’s supplied handoff. This records the materials used for the creator’s project and does not apply the JavaScript packages’ licenses to OpenPop.

### Unmodified handoff documents included in the ZIP

| File | SHA-256 |
| --- | --- |
| `profiles/openpop/CHECKSUMS.sha256` | `88ee26194ecc38c71520e2fca458760b1d78521af0cd7e0027f23e089247b8f1` |
| `profiles/openpop/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/original-map/original-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/original-map/community-no-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/original-map/focused-no-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/pban-penthouse/original-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/pban-penthouse/community-no-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |
| `profiles/openpop/map/pban-penthouse/focused-no-headset-v1/START HERE.txt` | `4a3559d799e2f2c1d606be5f9c3ef5839c4f7d662137a896e33f9838ccf932c9` |

Each `START HERE.txt` copy is byte-identical to the publisher-hashed document. The original benchmark `seed.txt` files were supplied by this project’s creator; the community-condition versions are explicit condition adaptations described in `docs/openpop.md` and `profiles/openpop/map/seed-index.json`.

### Exact publisher source and tool snapshots in repository test fixtures

The following paths are exact publisher bytes. These fixtures exercise preparation and the original format checker; they do not constitute a complete or runnable OpenPop source release.

| Publisher archive path | Repository copy | SHA-256 |
| --- | --- | --- |
| `openpop/tools/mapforge/forge_install.py` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/forge_install.py` | `a6931a14f2d63067c9a56563e74c35391495aa934a1419cb99a6411462057eaf` |
| `openpop/tools/mapforge/mapforge/scene.py` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/mapforge/scene.py` | `e29e1b9da91c7c5f12f8a4a8c5deebe365d8b3190f7ec1f864c6b3bfd94f5b3e` |
| `openpop/tools/mp-rig/build_player.sh` | `fixtures/profiles/preparation-baseline/openpop/tools/mp-rig/build_player.sh` | `578edf472bf603270a7c5d7e0c6d0e062fd0775159d87b702c5b51f1eae9466d` |
| `openpop/tools/mapforge/skills/SKILL.md` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/skills/SKILL.md` | `8cdb6a099d55b0f6831b12f9fa93417a91aff39f20e73a3300ea13484f96db98` |
| `openpop/tools/mapforge/capture.sh` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/capture.sh` | `8a5ba9492dd0744b63a24d1703e722043c9df23e8137a8acee7515b897c157c6` |
| `openpop/tools/mapforge/play.sh` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/play.sh` | `5e039f95da768b68cd22cb797d550d5d2e45dfa066863e8970f36e51f4a4bab7` |
| `openpop/tools/mapforge/runtime/find_build.sh` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/runtime/find_build.sh` | `8c9ea3d2bd9734be854183cebe94664a283aae73efa073eeb7f34666a56965e0` |
| `openpop/tools/mapforge/runtime/apply_hooks.py` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/runtime/apply_hooks.py` | `1327529d9e49601ba3d0ec0a63468e3ecbaadd20de5100bcacb24aed6e761791` |
| `openpop/tools/mapforge/skills/references/scale_stats.py` | `fixtures/profiles/preparation-baseline/openpop/tools/mapforge/skills/references/scale_stats.py` | `d0abf75c0201ec6cd465c7d2d0a9df697c6d33dcb08ba534f6ac40f927e04528` |
| `openpop/tools/mapforge/forge_install.py` | `fixtures/profiles/trusted-format-tools/forge_install.py` | `a6931a14f2d63067c9a56563e74c35391495aa934a1419cb99a6411462057eaf` |
| `openpop/tools/mapforge/host_presets.py` | `fixtures/profiles/trusted-format-tools/host_presets.py` | `ff51643f1c684d641309dc929f6e64523c219d8f0d8b1d5bfc362fbaafa95092` |
| `openpop/unity/Assets/Ashfall/Integration/Playable/World/R23MapCatalog.cs` | `fixtures/profiles/preparation-baseline/openpop/unity/Assets/Ashfall/Integration/Playable/World/R23MapCatalog.cs` | `553520c74ab7ea5a2a3e522a0346e21c5e55777f498425d5f64990e04e70c5ca` |

### Community preparation included in the ZIP

`profiles/openpop/preparation/manifest.json` records each publisher path, the exact expected original hash, the replacement hash and its purpose. The following are the associated adapted or replacement files; this table does not label newly written replacement code as an unmodified publisher copy.

| Replaced publisher path | Shipped adapted or replacement file | Change recorded in the manifest |
| --- | --- | --- |
| `openpop/tools/mapforge/forge_install.py` | `profiles/openpop/preparation/openpop__tools__mapforge__forge_install.py` | Resolve install destination from the prepared kit location, never the author home. |
| `openpop/tools/mapforge/mapforge/scene.py` | `profiles/openpop/preparation/openpop__tools__mapforge__mapforge__scene.py` | Resolve authoring output from the prepared kit location. |
| `openpop/tools/mp-rig/build_player.sh` | `profiles/openpop/preparation/openpop__tools__mp-rig__build_player.sh` | Keep private rig project and logs in this kit; require explicit verified editor. |
| `openpop/tools/mapforge/skills/SKILL.md` | `profiles/openpop/preparation/SKILL.md` | Seed takes precedence; preserve creative freedom, exclude prior entries, distinguish two-player condition. |
| `openpop/tools/mapforge/capture.sh` | `profiles/openpop/preparation/capture.sh` | Require explicit build and fresh output; preserve previous captures and source assets. |
| `openpop/tools/mapforge/play.sh` | `profiles/openpop/preparation/play.sh` | Run one host and one joiner with explicit build and fresh output. |
| `openpop/tools/mapforge/runtime/find_build.sh` | `profiles/openpop/preparation/find_build.sh` | Never find, delete or auto-replace unrelated builds; require explicit trial build. |
| `openpop/tools/mapforge/runtime/apply_hooks.py` | `profiles/openpop/preparation/openpop__tools__mapforge__runtime__apply_hooks.py` | Resolve optional stock-reference/runtime tool paths inside this prepared kit. |
| `openpop/tools/mapforge/skills/references/scale_stats.py` | `profiles/openpop/preparation/openpop__tools__mapforge__skills__references__scale_stats.py` | Resolve optional stock-reference/runtime tool paths inside this prepared kit. |

The replacement `preparation/SKILL.md` is also materialized at `profiles/openpop/map/original-map/community-no-headset-v1/skills/openpop-mapmaking/SKILL.md` and `profiles/openpop/map/pban-penthouse/community-no-headset-v1/skills/openpop-mapmaking/SKILL.md`. The manifest separately identifies `contribution_tools.py` and `contribution_build_player.py` as additions. The capture harness `profiles/openpop/character/ContributionOpenPopCapture.cs` and validator wrapper `profiles/openpop/validators/forge_format.py` are kit integration code, not represented as original publisher snapshots.

Other preparation-baseline placeholders and `fixtures/profiles/forge-maps/` are synthetic test data, as documented in `fixtures/profiles/README.md`. `fixtures/profiles/original-character-measurements.json` records source metadata/hashes; it does not include the corresponding character textures or binary meshes.

## Separately obtained software and assets

The full OpenPop source ZIPs, APK, Unity project, original asset packs, Unity editor, Android SDK/NDK/JDK, Blender, FFmpeg/FFprobe, Git, Node.js and native agent clients are not bundled in this kit ZIP. References, checksums, configuration and local evidence about those tools do not turn them into bundled dependencies or relicense their separately obtained contents. This inventory makes no notice claim for separately distributed OpenPop assets that are not present in the kit.

## Focused APK preparation

`profiles/openpop/focused/manifest.json` binds the focused condition's original and replacement hashes. `focused/R23MapCatalog.cs` adapts the publisher catalog to expose the selected map and required stock entry. The focused skill adapts the supplied authoring guidance; `ContributionFocusedBuild.cs`, `ContributionFocusedMaps.cs` and `contribution_focus.py` implement the explicit build condition. Generated APK assets are filtered; the editable source assets are retained. These adaptations do not relicense the original publisher code. The new focused prompt revisions are listed separately in `map/seed-index.json` and do not replace earlier benchmark seeds.

## Original package notice texts

The text in each block is copied from the indicated installed package file. The same original files remain with the bundled package directories.

### ajv 8.20.0

Source file: `node_modules/ajv/LICENSE`.

```text
The MIT License (MIT)

Copyright (c) 2015-2021 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### ajv-formats 3.0.1

Source file: `node_modules/ajv-formats/LICENSE`.

```text
MIT License

Copyright (c) 2020 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### buffer-crc32 1.0.0

Source file: `node_modules/buffer-crc32/LICENSE`.

```text
The MIT License

Copyright (c) 2013-2024 Brian J. Brennan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to use,
copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the
Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### commander 15.1.0

Source file: `node_modules/commander/LICENSE`.

```text
(The MIT License)

Copyright (c) 2011 TJ Holowaychuk <tj@vision-media.ca>

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
'Software'), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### fast-deep-equal 3.1.3

Source file: `node_modules/fast-deep-equal/LICENSE`.

```text
MIT License

Copyright (c) 2017 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### fast-uri 3.1.9

Source file: `node_modules/fast-uri/LICENSE`.

```text
Copyright (c) 2011-2021, Gary Court until https://github.com/garycourt/uri-js/commit/a1acf730b4bba3f1097c9f52e7d9d3aba8cdcaae
Copyright (c) 2021-present The Fastify team <https://github.com/fastify/fastify#team>
All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:
    * Redistributions of source code must retain the above copyright
      notice, this list of conditions and the following disclaimer.
    * Redistributions in binary form must reproduce the above copyright
      notice, this list of conditions and the following disclaimer in the
      documentation and/or other materials provided with the distribution.
    * The names of any contributors may not be used to endorse or promote
      products derived from this software without specific prior written
      permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDERS AND CONTRIBUTORS BE LIABLE FOR ANY
DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
(INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
(INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

                                  *   *   *

The complete list of contributors can be found at:
- https://github.com/garycourt/uri-js/graphs/contributors
```

### json-schema-traverse 1.0.0

Source file: `node_modules/json-schema-traverse/LICENSE`.

```text
MIT License

Copyright (c) 2017 Evgeny Poberezkin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### pend 1.2.0

Source file: `node_modules/pend/LICENSE`.

```text
The MIT License (Expat)

Copyright (c) 2014 Andrew Kelley

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation files
(the "Software"), to deal in the Software without restriction,
including without limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of the Software,
and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS
BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN
ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### require-from-string 2.0.2

Source file: `node_modules/require-from-string/license`.

```text
The MIT License (MIT)

Copyright (c) Vsevolod Strukchinsky <floatdrop@gmail.com> (github.com/floatdrop)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### smol-toml 1.9.1

Source file: `node_modules/smol-toml/LICENSE`.

```text
Copyright (c) Squirrel Chat et al., All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this
   list of conditions and the following disclaimer.
2. Redistributions in binary form must reproduce the above copyright notice,
   this list of conditions and the following disclaimer in the
   documentation and/or other materials provided with the distribution.
3. Neither the name of the copyright holder nor the names of its contributors
   may be used to endorse or promote products derived from this software without
   specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND
ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE
FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER
CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,
OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

### yauzl 3.4.0

Source file: `node_modules/yauzl/LICENSE`.

```text
The MIT License (MIT)

Copyright (c) 2014 Josh Wolfe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### yazl 3.3.1

Source file: `node_modules/yazl/LICENSE`.

```text
The MIT License (MIT)

Copyright (c) 2014 Josh Wolfe

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
