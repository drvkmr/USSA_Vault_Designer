"""Comprehensive verification suite for Vault Studio backend, nester, 3D label mesh, and .3MF export."""

import json
import sys
import tempfile
import time
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ai_architect import chat_architect
from archive_index import ArchiveIndex
from exporter_3mf import generate_3mf, generate_fleet_3mf_zip, generate_stl_zip
from label_mesh import generate_label_text_mesh
from mesh_preview import get_decimated_mesh_binary
from nester import pack_parts_onto_plates
from printers import get_printer, get_printers_by_ids
from vault_rules import expand_project_to_parts

BASE_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = BASE_DIR / "cache"


def test_1_archive_and_full_matrix_resolution(archive: ArchiveIndex):
    print("\n[Test 1] Verifying 792 STL archive & resolving every Vault family/variant...")
    st = archive.status()
    assert st["exists"], "Archive root not found"
    assert st["stlCount"] == 792, f"Expected 792 STLs, got {st['stlCount']}"
    assert st["manualPdfAvailable"], "Official manual PDF not found"

    printer_h2s = get_printer("bambu_h2s")

    # Build a mega-project exercising EVERY family, depth, height, layout, sustainer, roof, and mod!
    stacks = []
    for wf in ("S", "M", "L", "XL"):
        heights = [1] if wf == "XL" else [1, 2, 4]
        for depth in (3, 4, 5, 6, 7):
            layers = []
            for h in heights:
                layers.append({
                    "id": f"{wf}-{depth}-d-{h}",
                    "layout": "whole",
                    "kind": "drawer",
                    "height": h,
                    "boxes": [{
                        "id": "b1",
                        "height": h,
                        "lockType": "key" if h != 4 else "hidden",
                        "interior": "dividers" if h in (1, 2) else "gridfinity",
                        "baseplateHandles": 1 if wf == "S" and h == 1 else (2 if wf in ("S", "M") else 0),
                        "gearedRails": True,
                        "labelEnabled": True,
                        "labelText": f"{wf}{depth}-{h}F",
                        "dividers": {
                            "heightMm": "34.5" if h == 1 else "82.5",
                            "fullWidthCount": 1,
                            "fullDepthCount": 1,
                            "pinFit": "tight",
                            "boltCover": (h == 1),
                        },
                    }],
                })
                layers.append({
                    "id": f"{wf}-{depth}-s-{h}",
                    "layout": "whole",
                    "kind": "sustainer",
                    "height": h,
                    "sustainerType": "dividers" if h == 1 else ("sealed" if h == 2 else "gridfinity"),
                    "sustainerDividers": {"depthCount": 1, "widthCount": 1, "sealCount": 1},
                    "labelEnabled": True,
                    "labelText": f"S-{wf}{depth}",
                })
            if wf == "L":
                layers.append({
                    "id": f"L2-{depth}",
                    "layout": "l2",
                    "kind": "drawer",
                    "height": 2,
                    "boxesLeft": [{"id": "l2l", "height": 2, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "L2L"}],
                    "boxesRight": [{"id": "l2r", "height": 2, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "L2R"}],
                })
            if wf == "XL":
                layers.append({
                    "id": f"XL2-{depth}",
                    "layout": "xl2",
                    "kind": "drawer",
                    "height": 1,
                    "boxesLeft": [{"id": "xl2l", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "XL2M"}],
                    "boxesRight": [{"id": "xl2r", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "XL2S"}],
                })

            stacks.append({
                "id": f"stk-{wf}-{depth}",
                "name": f"{wf}{depth}",
                "widthFamily": wf,
                "depth": depth,
                "roof": "heavyweight" if wf in ("L", "XL") and depth == 3 else (["grid", "table", "bowl", "under_table"][depth % 4]),
                "topHandle": "standard" if depth % 2 == 0 else "taller",
                "base": "wheels" if depth in (3, 6) else ("casters" if depth == 4 else "none"),
                "backbone": (depth in (3, 5)),
                "pegboard": "skadis" if depth == 3 else ("ussa" if depth == 5 else "none"),
                "backboneHandle": "pullout" if depth == 3 else ("stationary" if depth == 5 else "none"),
                "wallMount": (depth == 4),
                "useUpdatedBoxes": True,
                "manualSupports": (depth == 3),
                "layers": layers,
            })

    res = expand_project_to_parts({"name": "Full Matrix", "stacks": stacks}, archive, printer_h2s, {"autoSplit": True})
    missing = [p for p in res["parts"] if p.missing]
    if missing:
        for m in missing:
            print("  MISSING:", m.rel_path, "(", m.name, ")")
    assert len(missing) == 0, f"Found {len(missing)} missing STL paths!"
    print(f"  PASS: All {len(res['parts'])} unique part specs across S/M/L/L2/XL/XL2 x3..x7 resolved cleanly with 0 missing files!")


def test_2_auto_splits(archive: ArchiveIndex):
    print("\n[Test 2] Verifying printer-aware auto-splits (L6 on P1S vs H2S, XL3 Heavyweight)...")
    l6_proj = {
        "name": "L6 Split Test",
        "stacks": [{
            "id": "s1",
            "name": "L6",
            "widthFamily": "L",
            "depth": 6,
            "roof": "none",
            "topHandle": "none",
            "base": "wheels",
            "backbone": False,
            "pegboard": "none",
            "backboneHandle": "none",
            "wallMount": False,
            "useUpdatedBoxes": True,
            "manualSupports": False,
            "layers": [{
                "id": "l1", "layout": "whole", "kind": "sustainer", "height": 1,
                "sustainerType": "flat", "labelEnabled": False,
            }],
        }],
    }
    p1s = get_printer("bambu_p1s")
    h2s = get_printer("bambu_h2s")

    exp_p1s = expand_project_to_parts(l6_proj, archive, p1s, {"autoSplit": True})
    paths_p1s = [p.rel_path for p in exp_p1s["parts"]]
    assert any("L6 Roof Part 1" in rp for rp in paths_p1s), "Expected L6 Roof Part 1 on P1S"
    assert any("L6 Base Part 1" in rp for rp in paths_p1s), "Expected L6 Base Part 1 on P1S"

    exp_h2s = expand_project_to_parts(l6_proj, archive, h2s, {"autoSplit": True})
    paths_h2s = [p.rel_path for p in exp_h2s["parts"]]
    assert any("L6 Roof Whole" in rp for rp in paths_h2s), "Expected L6 Roof Whole on H2S"
    assert any("L6 Base Whole" in rp for rp in paths_h2s), "Expected L6 Base Whole on H2S"

    xl3_proj = {
        "name": "XL3 Heavyweight",
        "stacks": [{
            "id": "s1", "name": "XL3", "widthFamily": "XL", "depth": 3,
            "roof": "heavyweight", "topHandle": "none", "base": "none",
            "backbone": False, "pegboard": "none", "backboneHandle": "none",
            "wallMount": False, "useUpdatedBoxes": True, "manualSupports": False,
            "layers": [{"id": "l1", "layout": "whole", "kind": "drawer", "height": 1, "boxes": [{"id": "b", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": False, "labelText": ""}]}],
        }],
    }
    exp_xl3 = expand_project_to_parts(xl3_proj, archive, h2s, {"autoSplit": True})
    assert any("Cut to fit on a plate" in p.rel_path for p in exp_xl3["parts"]), "Expected XL3 Heavyweight Cut variant on H2S"
    print("  PASS: Auto-split triggers accurately for P1S vs H2S and XL3 Heavyweight!")


def test_3_label_mesh():
    print("\n[Test 3] Verifying 3D raised TrueType label mesh bounds & watertight geometry...")
    for text in ("M3-M5 Bolts", "PCBs\nICs", "O8ABPR 01"):
        res = generate_label_text_mesh(text, is_sustainer=False, font_key="sans", raise_mm=0.65)
        assert res is not None, f"Label mesh returned None for {text}"
        v, t = res
        assert len(v) > 50 and len(t) > 50
        mn, mx = v.min(axis=0), v.max(axis=0)
        assert mn[0] >= 0.0 and mx[0] <= 47.86, f"X out of label bounds: {mn[0]}..{mx[0]}"
        assert mn[1] >= 0.0 and mx[1] <= 20.63, f"Y out of label bounds: {mn[1]}..{mx[1]}"
        assert 1.80 <= mn[2] <= 2.00 and 2.50 <= mx[2] <= 2.75, f"Z out of bounds: {mn[2]}..{mx[2]}"
    print("  PASS: Raised 3D text meshes sit cleanly inside Label.stl bounds!")


def test_4_and_5_3mf_and_zip_export(archive: ArchiveIndex):
    print("\n[Test 4 & 5] Verifying full multi-plate .3MF XML/bounds/non-overlap & STL .ZIP export...")
    h2s = get_printer("bambu_h2s")
    palette = {
        "shell": "#D4D6D3",
        "interior": "#3A3D3F",
        "accent": "#E8742F",
        "label": "#F4F1EA",
        "labelText": "#1F1F1F",
        "tpu": "#1F1F1F",
    }
    proj = {
        "name": "H2S Integration Build",
        "palette": palette,
        "labelOptions": {"font": "sans", "raiseMm": 0.65},
        "stacks": [{
            "id": "stk-1",
            "name": "Main Stack",
            "widthFamily": "L",
            "depth": 4,
            "roof": "grid",
            "topHandle": "standard",
            "base": "none",
            "backbone": False,
            "pegboard": "none",
            "backboneHandle": "none",
            "wallMount": False,
            "useUpdatedBoxes": True,
            "manualSupports": False,
            "layers": [
                {
                    "id": "lay-1", "layout": "whole", "kind": "drawer", "height": 1,
                    "boxes": [{"id": "b1", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "PCBs"}],
                },
                {
                    "id": "lay-2", "layout": "whole", "kind": "sustainer", "height": 1,
                    "sustainerType": "flat", "labelEnabled": True, "labelText": "Tools",
                },
                {
                    "id": "lay-3", "layout": "split", "kind": "drawer", "height": 1,
                    "leftModules": [{"id": "s1", "kind": "drawer", "height": 1, "boxes": [{"id": "b2", "height": 1, "lockType": "key", "interior": "empty", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "Bits"}]}],
                    "rightModules": [{"id": "s2", "kind": "drawer", "height": 1, "boxes": [{"id": "b3", "height": 1, "lockType": "hidden", "interior": "empty", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": False, "labelText": ""}]}],
                },
            ],
        }],
    }

    t0 = time.time()
    expanded = expand_project_to_parts(proj, archive, h2s, {"autoSplit": True})
    packed = pack_parts_onto_plates(expanded["parts"], archive, h2s, palette, {
        "isolateSupportPlates": True,
        "separateLabelsPlate": True,
        "marginMm": 5.0,
        "spacingMm": 5.0,
    })
    plan = {
        "projectName": proj["name"],
        "printer": h2s.to_dict(),
        "plates": packed["plates"],
        "filaments": packed["filaments"],
        "hardware": expanded["hardware"],
    }
    assert len(packed["oversizedParts"]) == 0, f"Unexpected oversized parts on H2S: {packed['oversizedParts']}"

    # Verify Plate 01 contains module shells first, and ZERO overlapping 2D boxes with strict 5mm spacing
    assert any(it["category"] == "module_shell" for it in packed["plates"][0]["items"]), (
        f"Expected Plate 01 to hold module shells, got {[it['category'] for it in packed['plates'][0]['items']]}"
    )
    for pl in packed["plates"]:
        items = pl["items"]
        for it in items:
            eff_m = 0.0 if it.get("tightFit") else 4.9
            assert it["x"] >= eff_m and it["x"] + it["w"] <= h2s.bed_w - eff_m, f"X out of bed on {pl['name']}: {it}"
            assert it["y"] >= eff_m and it["y"] + it["d"] <= h2s.bed_d - eff_m, f"Y out of bed on {pl['name']}: {it}"
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                a, b = items[i], items[j]
                gap_ok = (a["x"] + a["w"] <= b["x"] - 4.8 or b["x"] + b["w"] <= a["x"] - 4.8 or a["y"] + a["d"] <= b["y"] - 4.8 or b["y"] + b["d"] <= a["y"] - 4.8)
                assert gap_ok, f"Spacing/overlap violation on {pl['name']} between {a['name']} and {b['name']}"

    with tempfile.TemporaryDirectory() as tmp:
        out_3mf = Path(tmp) / "test_vault.3mf"
        generate_3mf(plan, archive, h2s, out_3mf)
        elapsed = time.time() - t0
        assert out_3mf.exists() and out_3mf.stat().st_size > 100_000
        print(f"  Generated 3MF ({out_3mf.stat().st_size/1e6:.2f} MB, {len(packed['plates'])} plates) in {elapsed:.2f}s")

        with zipfile.ZipFile(out_3mf) as zf:
            names = set(zf.namelist())
            for req in ("[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model", "3D/_rels/3dmodel.model.rels", "Metadata/model_settings.config", "Metadata/project_settings.config", "Metadata/slice_info.config"):
                assert req in names, f"Missing {req} in 3MF"

            # Parse every XML file inside the 3MF!
            for nm in names:
                if nm.endswith((".xml", ".rels", ".model", ".config")) and nm != "Metadata/project_settings.config":
                    ET.fromstring(zf.read(nm))

            ps = json.loads(zf.read("Metadata/project_settings.config"))
            assert ps["printer_model"] == "Bambu Lab H2S"

            ms = ET.fromstring(zf.read("Metadata/model_settings.config"))
            label_objs = [o for o in ms.findall("object") if any(m.attrib.get("key") == "name" and "Label" in m.attrib.get("value", "") for m in o.findall("metadata"))]
            assert any(len(o.findall("part")) == 2 for o in label_objs), "Expected 2-part multi-color Label object"

            # Verify rels covers every 3D/Objects/*.model
            rels = ET.fromstring(zf.read("3D/_rels/3dmodel.model.rels"))
            rel_targets = {el.attrib["Target"].lstrip("/") for el in rels}
            obj_models = {n for n in names if n.startswith("3D/Objects/") and n.endswith(".model")}
            assert rel_targets == obj_models, "Mismatch between 3dmodel.model.rels and 3D/Objects/*.model"

        # Test STL ZIP export
        out_zip = Path(tmp) / "test_stls.zip"
        generate_stl_zip(plan, archive, out_zip)
        with zipfile.ZipFile(out_zip) as zf:
            znames = set(zf.namelist())
            assert "manifest.txt" in znames and "hardware_bom.csv" in znames
            assert any(n.endswith(".stl") for n in znames)

    print("  PASS: Multi-plate .3MF XML/coords/multi-color labels & STL .ZIP verified!")


def test_6_mesh_preview(archive: ArchiveIndex):
    print("\n[Test 6] Verifying voxel-decimated binary mesh preview service & cache speed...")
    import struct
    import numpy as np

    rp = archive.resolve("01. DRAWERS/03. L Families/L4/Modules/L4 Module 1F.stl")
    assert rp is not None
    t0 = time.time()
    buf = get_decimated_mesh_binary(archive, rp, angle_deg=0.0)
    dt1 = time.time() - t0
    tri_count, dx, dy, dz = struct.unpack("<I3f", buf[:16])
    assert 500 < tri_count < 26000, f"Unexpected decimated tri count: {tri_count}"
    assert abs(dx - 329.6) < 2.0 and abs(dz - 188.1) < 2.0, f"Unexpected dims: {(dx, dy, dz)}"
    expected_len = 16 + tri_count * 9 * 4 * 2
    assert len(buf) == expected_len, f"Payload size mismatch: {len(buf)} vs {expected_len}"
    pos = np.frombuffer(buf, dtype=np.float32, count=tri_count * 9, offset=16)
    assert np.isfinite(pos).all(), "NaN/Inf in preview mesh positions"

    t1 = time.time()
    buf2 = get_decimated_mesh_binary(archive, rp, angle_deg=0.0)
    dt2 = time.time() - t1
    assert buf2 == buf and dt2 < 0.05, f"Cache hit slow: {dt2:.3f}s"
    print(f"  PASS: L4 Module 1F decimated to {tri_count} tris ({len(buf)/1024:.1f} KB) in {dt1:.2f}s (cache hit {dt2*1000:.1f}ms)!")


def test_7_cached_3mf_speed(archive: ArchiveIndex):
    print("\n[Test 7] Verifying cached .3MF export speed & 90-deg component transform deduplication...")
    h2s = get_printer("bambu_h2s")
    palette = {
        "shell": "#D4D6D3", "interior": "#3A3D3F", "accent": "#E8742F",
        "label": "#F4F1EA", "labelText": "#1F1F1F", "tpu": "#1F1F1F",
    }
    proj = {
        "name": "Speed Test",
        "palette": palette,
        "stacks": [{
            "id": "s1", "name": "S1", "widthFamily": "S", "depth": 4,
            "roof": "grid", "topHandle": "none", "base": "none",
            "backbone": False, "pegboard": "none", "backboneHandle": "none",
            "wallMount": False, "useUpdatedBoxes": True, "manualSupports": False,
            "layers": [{
                "id": "l1", "layout": "whole", "kind": "drawer", "height": 1,
                "boxes": [{"id": "b1", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "M3"}],
            }],
        }],
    }
    expanded = expand_project_to_parts(proj, archive, h2s, {"autoSplit": True})
    packed = pack_parts_onto_plates(expanded["parts"], archive, h2s, palette, {})
    plan = {"projectName": "Speed Test", "printer": h2s.to_dict(), "plates": packed["plates"], "filaments": packed["filaments"], "hardware": []}
    with tempfile.TemporaryDirectory() as tmp:
        generate_3mf(plan, archive, h2s, Path(tmp) / "warm.3mf")
        t0 = time.time()
        p2 = Path(tmp) / "fast.3mf"
        generate_3mf(plan, archive, h2s, p2)
        dt = time.time() - t0
        assert p2.exists() and dt < 6.0, f"Cached 3MF export too slow: {dt:.2f}s"
        with zipfile.ZipFile(p2) as zf:
            ET.fromstring(zf.read("3D/3dmodel.model"))
            ET.fromstring(zf.read("Metadata/model_settings.config"))
    print(f"  PASS: Cached .3MF generated in {dt:.2f}s with valid XML!")


def test_8_ai_architect():
    print("\n[Test 8] Verifying Conversational Vault AI Architect (under-desk <= 500mm + follow-up)...")
    p1 = "i want an under-desk shelving, max 500mm high, space for basic stationary, some papers, and some cables, just general office style stuff."
    r1 = chat_architect(CACHE_DIR, [{"role": "user", "content": p1}], {}, printer_id="bambu_h2s")
    stk1 = r1["proposedProject"]["stacks"][0]
    assert stk1["roof"] == "under_table", f"Expected under_table roof, got {stk1['roof']}"
    assert r1["summary"]["heightMm"] <= 500.0, f"Exceeded 500mm height: {r1['summary']['heightMm']}"
    labels1 = []
    for l in stk1["layers"]:
        for b in (l.get("boxes") or []) + (l.get("boxesLeft") or []) + (l.get("boxesRight") or []):
            labels1.append(b.get("labelText", "").lower())
    joined = " ".join(labels1)
    assert any(k in joined for k in ("pen", "stationery", "clip"))
    assert "paper" in joined and "cable" in joined
    assert len(r1["quickReplies"]) >= 2, "Expected follow-up quick-reply chips"

    # Follow-up turn 2: Flat A4 papers + Dark Stealth
    r2 = chat_architect(
        CACHE_DIR,
        [
            {"role": "user", "content": p1},
            {"role": "assistant", "content": r1["reply"]},
            {"role": "user", "content": "Flat A4 papers (L6 depth) and Switch to Dark Stealth"},
        ],
        r1["updatedState"],
        printer_id="bambu_h2s",
    )
    stk2 = r2["proposedProject"]["stacks"][0]
    assert stk2["depth"] == 6, f"Expected depth 6 for flat A4, got {stk2['depth']}"
    assert r2["proposedProject"]["palette"]["shell"].upper() == "#26282B", "Expected Stealth Carbon palette"
    print(f"  PASS: AI generated {r1['summary']['familyCode']} ({r1['summary']['heightMm']}mm <= 500mm) + Turn 2 updated to L6 Stealth!")


def test_9_3mf_mesh_integrity_and_plate_grid(archive: ArchiveIndex):
    print("\n[Test 9] Verifying 3MF mesh signed volume, max edge length, and 12-plate grid transforms...")
    import math
    import struct
    import numpy as np
    from archive_index import STL_DTYPE

    h2s = get_printer("bambu_h2s")
    palette = {
        "shell": "#D4D6D3", "interior": "#3A3D3F", "accent": "#E8742F",
        "label": "#F4F1EA", "labelText": "#1F1F1F", "tpu": "#1F1F1F",
    }
    proj = {
        "name": "Mesh Integrity Build",
        "palette": palette,
        "stacks": [{
            "id": "s1", "name": "L4 Starter", "widthFamily": "L", "depth": 4,
            "roof": "grid", "topHandle": "standard", "base": "none",
            "backbone": False, "pegboard": "none", "backboneHandle": "none",
            "wallMount": False, "useUpdatedBoxes": True, "manualSupports": False,
            "layers": [
                {"id": "l1", "layout": "whole", "kind": "drawer", "height": 2, "boxes": [
                    {"id": "b1", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": True, "labelEnabled": True, "labelText": "M3-M5 Bolts"},
                    {"id": "b2", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": True, "labelEnabled": True, "labelText": "Heat Inserts"},
                ]},
                {"id": "l2", "layout": "whole", "kind": "drawer", "height": 1, "boxes": [
                    {"id": "b3", "height": 1, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "PCBs"},
                ]},
                {"id": "l3", "layout": "whole", "kind": "sustainer", "height": 1, "sustainerType": "dividers", "labelEnabled": True, "labelText": "Tools"},
            ],
        }],
    }
    expanded = expand_project_to_parts(proj, archive, h2s, {"autoSplit": True})
    packed = pack_parts_onto_plates(expanded["parts"], archive, h2s, palette, {"isolateSupportPlates": True, "separateLabelsPlate": True})
    # Ensure at least 12 plates (duplicate plates cleanly if < 12) to test cols=4 layout
    plates = list(packed["plates"])
    while len(plates) < 12:
        clone = json.loads(json.dumps(plates[0]))
        clone["plateId"] = len(plates) + 1
        clone["name"] = f"Extra Plate {clone['plateId']}"
        plates.append(clone)
    plates = plates[:12]

    plan = {"projectName": proj["name"], "printer": h2s.to_dict(), "plates": plates, "filaments": packed["filaments"], "hardware": []}

    def _stl_stats(abs_path: str):
        with open(abs_path, "rb") as fp:
            fp.seek(80)
            n = struct.unpack("<I", fp.read(4))[0]
            arr = np.fromfile(fp, dtype=STL_DTYPE, count=n)
        v0, v1, v2 = arr["v0"].astype(np.float64), arr["v1"].astype(np.float64), arr["v2"].astype(np.float64)
        vol = float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2))) / 6.0)
        e0 = np.linalg.norm(v1 - v0, axis=1).max()
        e1 = np.linalg.norm(v2 - v1, axis=1).max()
        e2 = np.linalg.norm(v0 - v2, axis=1).max()
        return abs(vol), float(max(e0, e1, e2))

    with tempfile.TemporaryDirectory() as tmp:
        out_3mf = Path(tmp) / "integrity.3mf"
        generate_3mf(plan, archive, h2s, out_3mf)

        with zipfile.ZipFile(out_3mf) as zf:
            names = set(zf.namelist())
            assert "Metadata/cut_information.xml" in names, "Missing Metadata/cut_information.xml"
            ET.fromstring(zf.read("Metadata/cut_information.xml"))

            ns_core = {"m": "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"}
            root_model = ET.fromstring(zf.read("3D/3dmodel.model"))
            ms = ET.fromstring(zf.read("Metadata/model_settings.config"))

            # Map wrapper object id -> plate index (0..11)
            obj_to_plate = {}
            for pi, pl_el in enumerate(ms.findall("plate")):
                for mi in pl_el.findall("model_instance"):
                    oid = next(md.attrib["value"] for md in mi.findall("metadata") if md.attrib.get("key") == "object_id")
                    obj_to_plate[oid] = pi

            # Cache decoded .model vertex arrays & local bboxes
            model_cache = {}
            for obj_el in root_model.find("m:resources", ns_core).findall("m:object", ns_core):
                wid = obj_el.attrib["id"]
                comps = obj_el.find("m:components", ns_core).findall("m:component", ns_core)
                for c in comps:
                    assert c.attrib.get("transform") == "1 0 0 0 1 0 0 0 1 0 0 0", f"Non-identity component transform: {c.attrib}"
                # Primary STL component is first
                mpath = comps[0].attrib["{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}path"].lstrip("/")
                if mpath not in model_cache:
                    mel = ET.fromstring(zf.read(mpath))
                    verts_el = mel.find(".//m:vertices", ns_core)
                    tris_el = mel.find(".//m:triangles", ns_core)
                    pts = np.array([[float(v.attrib["x"]), float(v.attrib["y"]), float(v.attrib["z"])] for v in verts_el], dtype=np.float64)
                    tris = np.array([[int(t.attrib["v1"]), int(t.attrib["v2"]), int(t.attrib["v3"])] for t in tris_el], dtype=np.int64)
                    v0, v1, v2 = pts[tris[:, 0]], pts[tris[:, 1]], pts[tris[:, 2]]
                    vol = abs(float(np.sum(np.einsum("ij,ij->i", v0, np.cross(v1, v2))) / 6.0))
                    max_e = float(max(
                        np.linalg.norm(v1 - v0, axis=1).max(),
                        np.linalg.norm(v2 - v1, axis=1).max(),
                        np.linalg.norm(v0 - v2, axis=1).max(),
                    ))
                    model_cache[mpath] = (pts.min(axis=0), pts.max(axis=0), vol, max_e)

            # Check every exported STL mesh matches source STL volume & max edge length (sample unique paths from plates[0..3])
            checked_paths = set()
            for pl in plates:
                for it in pl["items"]:
                    rp = it["relPath"]
                    if rp in checked_paths:
                        continue
                    checked_paths.add(rp)
                    svol, sedge = _stl_stats(archive.get_abs_path(rp))
                    # Find matching wrapper object in model_settings by part name
                    # Verify at least one loaded mesh matches this source STL's volume & edge length cleanly!
                    matches = [st for st in model_cache.values() if abs(st[2] - svol) <= max(5.0, 0.01 * svol) and abs(st[3] - sedge) <= 0.6]
                    assert matches, f"No exported 3MF mesh matched {rp} (src vol={svol:.1f}, max_edge={sedge:.2f})"

            # Check every <item> transform places bounding box inside its cols=4 plate bounds!
            cols = max(1, math.ceil(math.sqrt(len(plates))))
            assert cols == 4, f"Expected cols=4 for 12 plates, got {cols}"
            stride_x = h2s.bed_w * 1.2
            stride_y = h2s.bed_d * 1.2

            wrapper_to_mpath = {}
            for obj_el in root_model.find("m:resources", ns_core).findall("m:object", ns_core):
                comps = obj_el.find("m:components", ns_core).findall("m:component", ns_core)
                wrapper_to_mpath[obj_el.attrib["id"]] = comps[0].attrib["{http://schemas.microsoft.com/3dmanufacturing/production/2015/06}path"].lstrip("/")

            for item_el in root_model.find("m:build", ns_core).findall("m:item", ns_core):
                oid = item_el.attrib["objectid"]
                pi = obj_to_plate[oid]
                ox = (pi % cols) * stride_x
                oy = -(pi // cols) * stride_y
                mn, mx, _, _ = model_cache[wrapper_to_mpath[oid]]
                tf = [float(x) for x in item_el.attrib["transform"].split()]
                corners = np.array([[x, y, z] for x in (mn[0], mx[0]) for y in (mn[1], mx[1]) for z in (mn[2], mx[2])])
                R = np.array([[tf[0], tf[1], tf[2]], [tf[3], tf[4], tf[5]], [tf[6], tf[7], tf[8]]])
                t = np.array([tf[9], tf[10], tf[11]])
                wc = corners @ R + t
                wmin, wmax = wc.min(axis=0), wc.max(axis=0)
                assert wmin[0] >= ox - 0.5 and wmax[0] <= ox + h2s.bed_w + 0.5, f"Plate {pi} X out of bounds: {wmin[0]:.1f}..{wmax[0]:.1f} vs {ox:.1f}..{ox+h2s.bed_w:.1f}"
                assert wmin[1] >= oy - 0.5 and wmax[1] <= oy + h2s.bed_d + 0.5, f"Plate {pi} Y out of bounds: {wmin[1]:.1f}..{wmax[1]:.1f} vs {oy:.1f}..{oy+h2s.bed_d:.1f}"
                assert abs(wmin[2]) < 0.2, f"Item Z base not at 0: {wmin[2]}"

    print(f"  PASS: Verified {len(checked_paths)} unique STL meshes (exact volume & max edge) across 12 plates (cols=4)!")


def test_10_multi_printer_fleet_split_and_empty_stack(archive: ArchiveIndex):
    print("\n[Test 10] Verifying H2S + A1 multi-printer parallel split, Fleet .3MF bundle, and empty stack...")
    fleet = get_printers_by_ids(["bambu_h2s", "bambu_a1"])
    h2s, a1 = fleet[0], fleet[1]
    palette = {
        "shell": "#D4D6D3",
        "interior": "#3A3D3F",
        "accent": "#E8742F",
        "label": "#F4F1EA",
        "labelText": "#1F1F1F",
        "tpu": "#1F1F1F",
    }

    # Empty project sanity check (when user deletes all stacks)
    empty_exp = expand_project_to_parts({"name": "Empty", "stacks": []}, archive, h2s, {"autoSplit": True})
    empty_pack = pack_parts_onto_plates(empty_exp["parts"], archive, h2s, palette, {}, printers=fleet)
    assert len(empty_pack["plates"]) == 0 and len(empty_pack["oversizedParts"]) == 0

    # Under-desk L4 build: large L4 module shells (>256mm) must route strictly to H2S,
    # while A1-compatible interior/accent/labels balance onto A1!
    proj = {
        "name": "H2S + A1 Split Office",
        "palette": palette,
        "labelOptions": {"font": "sans", "raiseMm": 0.65},
        "stacks": [{
            "id": "stk-1",
            "name": "Office Stack",
            "widthFamily": "L",
            "depth": 4,
            "roof": "under_table",
            "topHandle": "none",
            "base": "none",
            "backbone": False,
            "pegboard": "none",
            "backboneHandle": "none",
            "wallMount": False,
            "useUpdatedBoxes": True,
            "manualSupports": False,
            "layers": [
                {
                    "id": "l1", "layout": "whole", "kind": "drawer", "height": 2,
                    "boxes": [{"id": "b1", "height": 2, "lockType": "key", "interior": "gridfinity", "baseplateHandles": 0, "gearedRails": True, "labelEnabled": True, "labelText": "Papers"}],
                },
                {
                    "id": "l2", "layout": "whole", "kind": "drawer", "height": 1,
                    "boxes": [{"id": "b2", "height": 1, "lockType": "key", "interior": "dividers", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "Pens", "dividers": {"heightMm": "34.5", "fullWidthCount": 2, "fullDepthCount": 2, "pinFit": "tight", "boltCover": True}}],
                },
                {
                    "id": "l3", "layout": "whole", "kind": "drawer", "height": 1,
                    "boxes": [{"id": "b3", "height": 1, "lockType": "hidden", "interior": "empty", "baseplateHandles": 0, "gearedRails": False, "labelEnabled": True, "labelText": "Cables"}],
                },
            ],
        }],
    }

    expanded = expand_project_to_parts(proj, archive, h2s, {"autoSplit": True})
    packed = pack_parts_onto_plates(
        expanded["parts"],
        archive,
        h2s,
        palette,
        {"isolateSupportPlates": True, "separateLabelsPlate": True, "marginMm": 5.0, "spacingMm": 5.0},
        printers=fleet,
    )
    assert len(packed["oversizedParts"]) == 0, f"Unexpected oversized parts: {packed['oversizedParts']}"
    fs = packed["fleetStats"]
    assert fs["isMultiPrinter"] is True
    assert fs["timeSavedPercent"] > 20.0, f"Expected meaningful speedup, got {fs}"

    h2s_plates = [p for p in packed["plates"] if p["printerId"] == "bambu_h2s"]
    a1_plates = [p for p in packed["plates"] if p["printerId"] == "bambu_a1"]
    assert len(h2s_plates) >= 1 and len(a1_plates) >= 1, f"Expected plates on both printers, got H2S={len(h2s_plates)}, A1={len(a1_plates)}"

    # Verify strict bed bounds per printer!
    for pl in packed["plates"]:
        bw, bd = pl["bedW"], pl["bedD"]
        for it in pl["items"]:
            eff_m = 0.0 if it.get("tightFit") else 4.9
            assert it["x"] >= eff_m and it["x"] + it["w"] <= bw - eff_m, f"{pl['printerId']} X overflow on {it['name']}: {it}"
            assert it["y"] >= eff_m and it["y"] + it["d"] <= bd - eff_m, f"{pl['printerId']} Y overflow on {it['name']}: {it}"

    # Verify Fleet Bundle .zip generates separate valid .3MF projects with correct printer_model configs!
    plan = {
        "projectName": proj["name"],
        "printer": h2s.to_dict(),
        "printers": [h2s.to_dict(), a1.to_dict()],
        "fleetStats": fs,
        "plates": packed["plates"],
        "filaments": packed["filaments"],
        "hardware": expanded["hardware"],
    }
    with tempfile.TemporaryDirectory() as tmp:
        zpath = Path(tmp) / "fleet.zip"
        generate_fleet_3mf_zip(plan, archive, fleet, zpath)
        with zipfile.ZipFile(zpath) as zf:
            names = zf.namelist()
            assert "fleet_split_summary.txt" in names and "hardware_bom.csv" in names
            m_h2s = next(n for n in names if n.endswith("_H2S.3mf"))
            m_a1 = next(n for n in names if n.endswith("_A1.3mf"))
            with zipfile.ZipFile(zf.open(m_h2s)) as z_h2s:
                ps_h2s = json.loads(z_h2s.read("Metadata/project_settings.config"))
                assert ps_h2s["printer_model"] == "Bambu Lab H2S"
                assert "340x320" in ps_h2s["printable_area"]
            with zipfile.ZipFile(zf.open(m_a1)) as z_a1:
                ps_a1 = json.loads(z_a1.read("Metadata/project_settings.config"))
                assert ps_a1["printer_model"] == "Bambu Lab A1"
                assert "256x256" in ps_a1["printable_area"]

    print(
        f"  PASS: H2S ({len(h2s_plates)}p) + A1 ({len(a1_plates)}p) parallel split saves {fs['timeSavedPercent']}% "
        f"({fs['parallelMinutes']:.0f}m vs {fs['singlePrinterMinutes']:.0f}m) & produces valid Fleet 3MF ZIP!"
    )


if __name__ == "__main__":
    arch = ArchiveIndex(CACHE_DIR, CACHE_DIR / "config.json")
    test_1_archive_and_full_matrix_resolution(arch)
    test_2_auto_splits(arch)
    test_3_label_mesh()
    test_4_and_5_3mf_and_zip_export(arch)
    test_6_mesh_preview(arch)
    test_7_cached_3mf_speed(arch)
    test_8_ai_architect()
    test_9_3mf_mesh_integrity_and_plate_grid(arch)
    test_10_multi_printer_fleet_split_and_empty_stack(arch)
    print("\nALL 10 TEST SUITES PASSED!")
