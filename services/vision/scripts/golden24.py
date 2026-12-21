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

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from app import main

SAMPLES = "FE/src/data/processed"

if __name__ == "__main__":
    # R25: ảnh chồng vật + có nhãn (ở đây là `pottery-…`) dựng DÁNG MẪU
    # `partial` (không rejected); R16: đĩa mặt bằng cũng `partial` (rim outline,
    # section reference). Nên 10 ảnh partial, 0 rejected, 14 ok.
    expected_rejected = {}
    expected_partial = {
        "bowl-001", "bowl-003", "bowl-006",
        "plate-001", "plate-002", "plate-003", "plate-004", "plate-005", "plate-006",
        "vase-005",
    }
    expected_ok = {
        "bowl-002", "bowl-004", "bowl-005",
        "mug-001", "mug-002", "mug-003", "mug-004", "mug-005", "mug-006",
        "vase-001", "vase-002", "vase-003", "vase-004", "vase-006",
    }
    expected_types = {name: name.split("-")[0]
                      for name in expected_ok | set(expected_rejected) | expected_partial}
    expected_types["mug-002"] = "mug"

    rows = []
    for fn in sorted(os.listdir(SAMPLES)):
        if not fn.endswith(".png"):
            continue
        name = fn.replace("pottery-", "").replace(".png", "")
        raw = open(os.path.join(SAMPLES, fn), "rb").read()
        rows.append((name, main._process(raw, "pottery-" + name)))

    failed = [0]

    def check(label, ok, detail=""):
        if ok:
            print(f"  PASS  {label}" + (f" — {detail}" if detail else ""))
        else:
            failed[0] += 1
            print(f"  FAIL  {label}" + (f" — {detail}" if detail else ""))

    by_name = dict(rows)
    ok_names = {n for n, r in rows if r["status"] == "ok"}
    partial_names = {n for n, r in rows if r["status"] == "partial"}
    rejected = {n: r["reason"] for n, r in rows if r["status"] == "rejected"}

    check("14 ảnh dựng hoàn toàn từ ảnh", ok_names == expected_ok, f"{len(ok_names)}: {sorted(ok_names)}")
    check("10 ảnh partial (đĩa mặt bằng + chồng có nhãn dáng mẫu)",
          partial_names == expected_partial, f"{len(partial_names)}: {sorted(partial_names)}")
    check("không ảnh nào bị loại khi có nhãn (R25)", rejected == expected_rejected, str(rejected))

    wrong_types = {n: by_name[n]["modelType"] for n in expected_types
                   if by_name[n]["modelType"] != expected_types[n]}
    check("mọi ảnh ra đúng loại", not wrong_types, str(wrong_types))

    non_watertight = [n for n, r in rows if r["status"] != "rejected"
                      and not (r.get("mesh") or {}).get("watertight")]
    check("mọi GLB watertight", not non_watertight, str(non_watertight))

    missing_glb = [n for n, r in rows if r["status"] != "rejected" and not r.get("glbBase64")]
    check("mọi ảnh dựng được đều có GLB", not missing_glb, str(missing_glb))

    must_measure = {"plate-002", "plate-003", "plate-004", "plate-006"}
    rim_wrong = []
    for name in expected_partial:
        mod = by_name[name]["modulation"]
        if mod["source"] == "measured":
            if mod["k"] < 3 or not (0.010 <= mod["amplitude"] <= 0.08):
                rim_wrong.append(f"{name}(k={mod['k']},a={mod['amplitude']})")
        elif name in must_measure:
            rim_wrong.append(f"{name}(không đo được dù phải có)")
    check("vành: múi đo được trên các đĩa hoa (002/003/004/006)", not rim_wrong, str(rim_wrong))

    noise_floor = []
    for name, status in (("plate-002", "measured"), ("plate-004", "measured"),
                         ("plate-005", "none"), ("plate-006", "measured")):
        mod = by_name[name]["modulation"]
        if status == "none" and mod["source"] != "none":
            noise_floor.append(f"{name}=bịa múi a={mod['amplitude']}")
        if status == "measured" and mod["source"] != "measured":
            noise_floor.append(f"{name}=mất múi")
    check("đĩa tròn (005) không bịa múi; đĩa hoa nhận đúng múi đo được", not noise_floor, str(noise_floor))

    invented = [n for n, r in rows if r["modulation"]["source"] == "measured"
                and r["status"] == "ok"]
    check("ảnh thân tròn không bịa múi", not invented, str(invented))

    sections_wrong = [n for n in expected_partial
                      if by_name[n]["shapeSource"]["section"] != "reference"]
    check("partial dán nhãn tiết diện theo mẫu", not sections_wrong, str(sections_wrong))

    dims_wrong = [n for n, r in rows if r["status"] != "rejected"
                  and (r.get("dimensions") or {}).get("source") != "reference"]
    check("không in cm như số đo thật", not dims_wrong, str(dims_wrong))

    print()
    if failed[0]:
        print(f"FAIL — {failed[0]} kiểm tra không đạt")
        sys.exit(1)
    print(f"PASS — 24 ảnh: {len(ok_names)} ok + {len(partial_names)} partial + {len(rejected)} rejected")
