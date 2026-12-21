# Copyright (c) 2026 Lê Ngọc Tân (https://github.com/NgocTanCSE)
#
# Licensed under the Apache License, Version 2.0 (the "License");
# you may not use this file except in compliance with the License.
# You may obtain a copy of the License at
#
#     http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing, software
# distributed under the License is distributed on an "AS IS" BASIS,
# WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
# See the License for the specific language governing permissions and
# limitations under the License.

import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main

SAMPLES = "FE/src/data/processed"

if __name__ == "__main__":
    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        started = time.time()
        res = main._process(raw, "pottery-" + name)
        rows.append((name, res, time.time() - started))

    for name, res, elapsed in rows:
        mesh = res.get("mesh") or {}
        dims = res.get("dimensions") or {}
        print(
            f"{name:<11} {res['status']:<9} {str(res['reason'] or ''):<9} "
            f"{str(res['modelType']):<6} src={res['shapeSource']['rim']}/{res['shapeSource']['section']:<9} "
            f"mod={res['modulation']['source']:<8} k={res['modulation']['k']:<3} "
            f"wt={str(mesh.get('watertight')):<5} faces={mesh.get('faces', 0):<6} "
            f"glb={res.get('glbBytes', 0) // 1024:<4}KB vol={res.get('volumeMl')}ml "
            f"dim={dims.get('heightMm')}x{dims.get('diameterMm')} t={elapsed:.1f}s"
        )

    ok = [r for r in rows if r[1]["status"] == "ok"]
    part = [r for r in rows if r[1]["status"] == "partial"]
    rej = [r for r in rows if r[1]["status"] == "rejected"]
    bad_mesh = [r[0] for r in rows if r[1]["status"] != "rejected" and
                not (r[1].get("mesh") or {}).get("watertight")]
    print()
    print(f"ok={len(ok)} partial={len(part)} rejected={len(rej)} non-watertight={bad_mesh}")
    print("rejected:", [(r[0], r[1]["reason"]) for r in rej])
    print("partial :", [r[0] for r in part])
    print("types   :", {r[0]: r[1]["modelType"] for r in rows})
    print(f"total   : {sum(r[2] for r in rows):.1f}s")
