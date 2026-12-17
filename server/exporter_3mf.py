"""Bambu Studio multi-plate .3mf generator, STL .zip packager, and native Windows launcher."""

from __future__ import annotations
import csv
import hashlib
import io
import json
import math
import os
import struct
import subprocess
import uuid
import winreg
import zipfile
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from xml.sax.saxutils import escape

import numpy as np

from archive_index import ArchiveIndex, STL_DTYPE
from label_mesh import generate_label_text_mesh
from printers import PrinterProfile


def _make_uuid(seed_int: int) -> str:
    return f"{seed_int:08x}-61cb-4c03-9d28-80fed5dfa1dc"


def _arrays_to_model_body(verts: np.ndarray, tris: np.ndarray) -> bytes:
    """Format <mesh>...</mesh> XML bytes quickly using list comprehensions."""
    v_lines = [f'     <vertex x="{x:.4f}" y="{y:.4f}" z="{z:.4f}"/>\n' for x, y, z in verts.tolist()]
    t_lines = [f'     <triangle v1="{a}" v2="{b}" v3="{c}"/>\n' for a, b, c in tris.tolist()]
    return (
        "   <mesh>\n"
        "    <vertices>\n"
        + "".join(v_lines)
        + "    </vertices>\n"
        "    <triangles>\n"
        + "".join(t_lines)
        + "    </triangles>\n"
        "   </mesh>\n"
    ).encode("ascii")


def _wrap_model_xml(mesh_body: bytes, object_id: int) -> bytes:
    uid = _make_uuid(object_id)
    head = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" '
        'xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" '
        'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" '
        'requiredextensions="p">\n'
        ' <metadata name="BambuStudio:3mfVersion">1</metadata>\n'
        ' <resources>\n'
        f'  <object id="{object_id}" p:UUID="{uid}" type="model">\n'
    ).encode("utf-8")
    tail = b"  </object>\n </resources>\n <build/>\n</model>\n"
    return head + mesh_body + tail


def _load_or_build_mesh_body(
    archive: ArchiveIndex,
    rel_path: str,
    base_angle: float,
) -> Tuple[bytes, Tuple[float, float, float]]:
    """Load binary STL, apply base_angle Z-rotation, normalize min_xyz=(0,0,0), deduplicate, and disk-cache zlib mesh body."""
    info = archive.files_by_rel[rel_path]
    cache_dir = archive.cache_dir / "models"
    cache_dir.mkdir(parents=True, exist_ok=True)
    key_raw = f"v2|{rel_path}|{info.size}|{info.mtime}|{base_angle:.2f}"
    key_hash = hashlib.sha1(key_raw.encode("utf-8")).hexdigest()
    body_path = cache_dir / f"{key_hash}.zlib"
    meta_path = cache_dir / f"{key_hash}.json"

    if body_path.exists() and meta_path.exists():
        dims = tuple(json.loads(meta_path.read_text(encoding="utf-8"))["dims"])
        return zlib.decompress(body_path.read_bytes()), dims  # type: ignore[return-value]

    with open(info.abs_path, "rb") as fp:
        fp.seek(80)
        n = struct.unpack("<I", fp.read(4))[0]
        arr = np.fromfile(fp, dtype=STL_DTYPE, count=n)

    # Interleave per-triangle vertices (v0_0, v1_0, v2_0, v0_1, v1_1, v2_1, ...) so triangle triplets stay intact!
    verts = np.stack([arr["v0"], arr["v1"], arr["v2"]], axis=1).reshape(-1, 3).astype(np.float64)
    if abs(base_angle % 360.0) > 0.01:
        rad = math.radians(base_angle)
        c, s = math.cos(rad), math.sin(rad)
        x = verts[:, 0] * c - verts[:, 1] * s
        y = verts[:, 0] * s + verts[:, 1] * c
        verts[:, 0] = x
        verts[:, 1] = y

    mn = verts.min(axis=0)
    verts -= mn
    mx = verts.max(axis=0)
    dims = (float(mx[0]), float(mx[1]), float(mx[2]))

    q = np.round(verts * 10000.0).astype(np.int64)
    row_view = np.ascontiguousarray(q).view(np.dtype((np.void, q.dtype.itemsize * 3))).ravel()
    _, first_idx, inv = np.unique(row_view, return_index=True, return_inverse=True)
    order = np.argsort(first_idx)
    remap = np.empty_like(order)
    remap[order] = np.arange(len(order))
    unique_verts = verts[first_idx[order]]
    tris = remap[inv].reshape(-1, 3)
    valid = (tris[:, 0] != tris[:, 1]) & (tris[:, 1] != tris[:, 2]) & (tris[:, 0] != tris[:, 2])
    tris = tris[valid]

    body = _arrays_to_model_body(unique_verts, tris)
    tmp_b = body_path.with_suffix(".tmp")
    tmp_b.write_bytes(zlib.compress(body, level=3))
    tmp_b.replace(body_path)
    meta_path.write_text(json.dumps({"dims": list(dims)}), encoding="utf-8")
    return body, dims


_BAMBU_PROFILE_META_KEYS = {
    "type",
    "inherits",
    "setting_id",
    "instantiation",
    "compatible_printers",
    "compatible_printers_condition",
    "description",
    "renamed_from",
    "filament_id",
    "from",
    "name",
    "base_id",
    "sub_path",
    "updated_time",
    "sync_info",
    "include",
}

_PROFILE_ROOT_CACHE: Optional[str] = None
_PROFILE_ROOT_CHECKED = False
_PROFILE_JSON_CACHE: Dict[Tuple[str, str], dict] = {}


def _find_bambu_profile_root() -> Optional[str]:
    global _PROFILE_ROOT_CACHE, _PROFILE_ROOT_CHECKED
    if _PROFILE_ROOT_CHECKED:
        return _PROFILE_ROOT_CACHE
    _PROFILE_ROOT_CHECKED = True
    for cand in (
        os.path.expandvars(r"%APPDATA%\BambuStudio\system\BBL"),
        r"C:\Program Files\Bambu Studio\resources\profiles\BBL",
        r"C:\Program Files (x86)\Bambu Studio\resources\profiles\BBL",
    ):
        if cand and os.path.isdir(cand):
            _PROFILE_ROOT_CACHE = cand
            return cand
    return None


def _load_bambu_profile_chain(sub: str, name: Optional[str], _seen: Optional[set] = None) -> dict:
    """Resolve a Bambu Studio system profile JSON by recursively merging its `inherits` chain."""
    if not name:
        return {}
    key = (sub, name)
    if key in _PROFILE_JSON_CACHE:
        return dict(_PROFILE_JSON_CACHE[key])
    root = _find_bambu_profile_root()
    if not root:
        return {}
    seen = _seen if _seen is not None else set()
    if name in seen:
        return {}
    seen.add(name)

    sub_dir = os.path.join(root, sub)
    direct = os.path.join(sub_dir, f"{name}.json")
    path = direct if os.path.isfile(direct) else None
    if path is None and os.path.isdir(sub_dir):
        for rdir, _, files in os.walk(sub_dir):
            target_fn = f"{name}.json"
            if target_fn in files:
                path = os.path.join(rdir, target_fn)
                break
    if not path:
        return {}
    try:
        with open(path, "r", encoding="utf-8") as fp:
            raw = json.load(fp)
    except Exception:
        return {}
    merged = _load_bambu_profile_chain(sub, raw.get("inherits"), seen)
    merged.update(raw)
    _PROFILE_JSON_CACHE[key] = dict(merged)
    return merged


def _build_project_settings(
    printer: PrinterProfile,
    filaments: List[dict],
    print_settings: Optional[dict] = None,
) -> bytes:
    ps = print_settings or {}
    layer_h_val = float(ps.get("layerHeight", 0.2))
    layer_h = f"{layer_h_val:g}"
    infill = str(ps.get("infillPercent", 15))
    if not infill.endswith("%"):
        infill += "%"
    default_walls = str(ps.get("defaultWalls", 2))
    infill_pattern_override = ps.get("infillPattern")  # keep native system profile default ("grid") unless explicitly set

    sfx = printer.filament_suffix
    colors = [f["colorHex"] for f in filaments] or ["#D4D6D3"]
    ftypes = [f["type"] for f in filaments] or ["PLA"]
    n_fil = len(ftypes)
    fsettings = [
        f"Bambu TPU 95A {sfx}" if ft == "TPU" else (f"Bambu PETG HF {sfx}" if ft == "PETG" else f"Bambu PLA Basic {sfx}")
        for ft in ftypes
    ]
    fids = ["GFU01" if ft == "TPU" else ("GFG02" if ft == "PETG" else "GFA00") for ft in ftypes]
    fvendors = ["Bambu Lab" for _ in ftypes]
    bed_ex = [
        f"{int(e[0])}x{int(e[1])}"
        for ex in printer.bed_exclude_area
        for e in [(ex[0], ex[1]), (ex[2], ex[1]), (ex[2], ex[3]), (ex[0], ex[3])]
    ]

    # Pick matching Bambu process profile for requested layer height when installed
    proc_id = printer.print_settings_id
    if abs(layer_h_val - 0.16) < 0.005:
        cand_proc = f"0.16mm Standard {sfx}"
        if _load_bambu_profile_chain("process", cand_proc):
            proc_id = cand_proc
    elif abs(layer_h_val - 0.24) < 0.005:
        cand_proc = f"0.24mm Standard {sfx}"
        if _load_bambu_profile_chain("process", cand_proc):
            proc_id = cand_proc

    machine_cfg = _load_bambu_profile_chain("machine", printer.printer_settings_id)
    process_cfg = _load_bambu_profile_chain("process", proc_id)
    if not process_cfg and proc_id != printer.print_settings_id:
        proc_id = printer.print_settings_id
        process_cfg = _load_bambu_profile_chain("process", proc_id)

    data: dict = {}
    for src in (machine_cfg, process_cfg):
        for k, v in src.items():
            if k not in _BAMBU_PROFILE_META_KEYS:
                data[k] = v

    # Merge resolved per-filament settings (speeds/volumetric flow/temps/cooling) into N-slot arrays
    fil_cfgs = [_load_bambu_profile_chain("filament", fsid) for fsid in fsettings]
    if any(fil_cfgs):
        all_fil_keys = set()
        for fc in fil_cfgs:
            all_fil_keys.update(fc.keys())
        for k in sorted(all_fil_keys):
            if k in _BAMBU_PROFILE_META_KEYS:
                continue
            vals = []
            for fc in fil_cfgs:
                raw_v = fc.get(k)
                if raw_v is None:
                    # Fallback to first resolved filament that has this key
                    for other in fil_cfgs:
                        if k in other:
                            raw_v = other[k]
                            break
                if isinstance(raw_v, list) and len(raw_v) > 0:
                    vals.append(raw_v[0])
                elif raw_v is not None:
                    vals.append(raw_v)
            if len(vals) == n_fil:
                data[k] = vals

    # Track only actual process overrides relative to the loaded system profile
    proc_diffs: List[str] = []
    if str(process_cfg.get("layer_height", layer_h)) != layer_h:
        proc_diffs.append("layer_height")
    if str(process_cfg.get("wall_loops", default_walls)) != default_walls:
        proc_diffs.append("wall_loops")
    if str(process_cfg.get("sparse_infill_density", infill)) != infill:
        proc_diffs.append("sparse_infill_density")
    if infill_pattern_override and str(process_cfg.get("sparse_infill_pattern", "")) != infill_pattern_override:
        proc_diffs.append("sparse_infill_pattern")

    diff_list = [";".join(proc_diffs)] + [""] * (n_fil + 1)

    data.update({
        "from": "project",
        "version": "02.09.01.70",
        "name": "project_settings",
        "printer_model": printer.printer_model,
        "printer_settings_id": printer.printer_settings_id,
        "print_settings_id": proc_id,
        "printable_area": [
            "0x0",
            f"{int(printer.bed_w)}x0",
            f"{int(printer.bed_w)}x{int(printer.bed_d)}",
            f"0x{int(printer.bed_d)}",
        ],
        "printable_height": str(int(printer.bed_h)),
        "bed_exclude_area": bed_ex,
        "nozzle_diameter": ["0.4"],
        "layer_height": layer_h,
        "initial_layer_print_height": str(process_cfg.get("initial_layer_print_height", "0.2")),
        "wall_loops": default_walls,
        "sparse_infill_density": infill,
        "sparse_infill_pattern": infill_pattern_override or str(process_cfg.get("sparse_infill_pattern", "grid")),
        "enable_support": "0",
        "support_type": str(process_cfg.get("support_type", "tree(auto)")),
        "filament_colour": colors,
        "filament_type": ftypes,
        "filament_settings_id": fsettings,
        "filament_vendor": fvendors,
        "filament_ids": fids,
        "filament_extruder_variant": ["Direct Drive Standard"] * n_fil,
        "filament_self_index": [str(i + 1) for i in range(n_fil)],
        "default_filament_profile": [f"Bambu PLA Basic {sfx}"],
        "default_print_profile": proc_id,
        "different_settings_to_system": diff_list,
        "inherits_group": [""] * (n_fil + 2),
        "curr_bed_type": "Textured PEI Plate",
    })
    return json.dumps(data, indent=2).encode("utf-8")


def _item_transform(rot_steps: int, bw: float, bd: float, tx: float, ty: float) -> str:
    """3MF row-vector affine transform rotating a [0..bw, 0..bd] mesh by rot_steps*90 deg CCW and placing min=(tx,ty,0)."""
    r = rot_steps % 4
    if r == 1:
        return f"0 1 0 -1 0 0 0 0 1 {tx + bd:.3f} {ty:.3f} 0"
    if r == 2:
        return f"-1 0 0 0 -1 0 0 0 1 {tx + bw:.3f} {ty + bd:.3f} 0"
    if r == 3:
        return f"0 -1 0 1 0 0 0 0 1 {tx:.3f} {ty + bw:.3f} 0"
    return f"1 0 0 0 1 0 0 0 1 {tx:.3f} {ty:.3f} 0"


def generate_3mf(
    plan: dict,
    archive: ArchiveIndex,
    printer: PrinterProfile,
    out_path: str | Path,
    plate_ids: Optional[List[int]] = None,
    label_options: Optional[dict] = None,
    print_settings: Optional[dict] = None,
) -> Path:
    """Generate a Bambu Studio multi-plate .3mf file on disk and return its Path."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    label_opts = label_options or {}
    font_key = label_opts.get("font", "sans")
    raise_mm = float(label_opts.get("raiseMm", 0.65))

    ps_cfg = print_settings or {}
    cat_overrides: Dict[str, dict] = ps_cfg.get("categoryOverrides") or {}

    all_plates = plan.get("plates", [])
    selected_plates = (
        [p for p in all_plates if p["plateId"] in set(plate_ids)]
        if plate_ids
        else list(all_plates)
    )
    if not selected_plates:
        raise ValueError("No plates selected for 3MF export.")

    filaments = plan.get("filaments", [])

    # Deduplicate 90-degree rotations: group by (relPath, round(angle % 90, 2))
    unique_jobs: List[Tuple[str, float]] = []
    seen_jobs = set()
    for plate in selected_plates:
        for item in plate.get("items", []):
            rp = item["relPath"]
            if not archive.get_abs_path(rp):
                continue
            ang = round(float(item.get("angleDeg", 0.0)), 2)
            base_ang = round(ang % 90.0, 2)
            if abs(base_ang - 90.0) < 0.05:
                base_ang = 0.0
            jk = (rp, base_ang)
            if jk not in seen_jobs:
                seen_jobs.add(jk)
                unique_jobs.append(jk)

    # Convert / load cached mesh bodies in parallel
    mesh_bodies: Dict[Tuple[str, float], Tuple[bytes, Tuple[float, float, float]]] = {}
    with ThreadPoolExecutor(max_workers=min(4, max(1, len(unique_jobs)))) as pool:
        futs = {pool.submit(_load_or_build_mesh_body, archive, rp, ba): (rp, ba) for rp, ba in unique_jobs}
        for fut, jk in futs.items():
            mesh_bodies[jk] = fut.result()

    cols = max(1, math.ceil(math.sqrt(len(selected_plates))))
    stride_x = printer.bed_w * 1.2
    stride_y = printer.bed_d * 1.2

    next_obj_id = 1
    unique_mesh_ids: Dict[Tuple[str, float], Tuple[int, Tuple[float, float, float]]] = {}
    model_files: List[Tuple[str, bytes]] = []
    rels_entries: List[str] = []
    resource_objects_xml: List[str] = []
    build_items_xml: List[str] = []
    model_settings_objects_xml: List[str] = []
    model_settings_plates_xml: List[str] = []
    cut_info_entries: List[str] = []

    for p_idx, plate in enumerate(selected_plates):
        origin_x = (p_idx % cols) * stride_x
        origin_y = -(p_idx // cols) * stride_y
        plate_instances_xml: List[str] = []

        for item in plate.get("items", []):
            rel_path = item["relPath"]
            if not archive.get_abs_path(rel_path):
                continue
            ang = round(float(item.get("angleDeg", 0.0)), 2)
            base_ang = round(ang % 90.0, 2)
            if abs(base_ang - 90.0) < 0.05:
                base_ang = 0.0
            rot_steps = int(round((ang - base_ang) / 90.0)) % 4
            mkey = (rel_path, base_ang)

            if mkey not in unique_mesh_ids:
                mesh_id = next_obj_id
                next_obj_id += 2
                body_bytes, base_dims = mesh_bodies[mkey]
                model_rel_path = f"3D/Objects/object_{mesh_id}.model"
                model_files.append((model_rel_path, _wrap_model_xml(body_bytes, mesh_id)))
                rels_entries.append(
                    f' <Relationship Target="/{model_rel_path}" Id="rel-{len(rels_entries)+1}" '
                    'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
                )
                unique_mesh_ids[mkey] = (mesh_id, base_dims)

            mesh_id, base_dims = unique_mesh_ids[mkey]
            wrapper_id = next_obj_id
            next_obj_id += 1

            # Optional 3D raised label text mesh
            label_text = (item.get("labelText") or "").strip()
            text_mesh_id = None
            if item.get("role") == "label" and label_text:
                is_sust = "sustainer" in rel_path.lower()
                text_res = generate_label_text_mesh(
                    label_text,
                    is_sustainer=is_sust,
                    font_key=font_key,
                    raise_mm=raise_mm,
                    base_dims=base_dims,
                    angle_deg=0.0,
                )
                if text_res is not None:
                    tv, tt = text_res
                    text_mesh_id = next_obj_id
                    next_obj_id += 1
                    t_body = _arrays_to_model_body(tv, tt)
                    t_rel = f"3D/Objects/object_{text_mesh_id}.model"
                    model_files.append((t_rel, _wrap_model_xml(t_body, text_mesh_id)))
                    rels_entries.append(
                        f' <Relationship Target="/{t_rel}" Id="rel-{len(rels_entries)+1}" '
                        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
                    )

            comp_lines = [
                f'    <component p:path="/3D/Objects/object_{mesh_id}.model" objectid="{mesh_id}" '
                f'p:UUID="{_make_uuid(wrapper_id * 100 + 1)}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
            ]
            if text_mesh_id is not None:
                comp_lines.append(
                    f'    <component p:path="/3D/Objects/object_{text_mesh_id}.model" objectid="{text_mesh_id}" '
                    f'p:UUID="{_make_uuid(wrapper_id * 100 + 2)}" transform="1 0 0 0 1 0 0 0 1 0 0 0"/>'
                )

            resource_objects_xml.append(
                f'  <object id="{wrapper_id}" p:UUID="{_make_uuid(wrapper_id + 20000)}" type="model">\n'
                f'   <components>\n'
                + "\n".join(comp_lines)
                + "\n   </components>\n  </object>"
            )

            tx = origin_x + float(item["x"])
            ty = origin_y + float(item["y"])
            item_tf = _item_transform(rot_steps, base_dims[0], base_dims[1], tx, ty)
            build_items_xml.append(
                f'  <item objectid="{wrapper_id}" p:UUID="{_make_uuid(wrapper_id + 30000)}" '
                f'transform="{item_tf}" printable="1"/>'
            )
            cut_info_entries.append(
                f' <object id="{len(cut_info_entries) + 1}">\n'
                '  <cut_id id="0" check_sum="1" connectors_cnt="0"/>\n'
                ' </object>'
            )

            cat = item.get("category", "standard")
            ovr = cat_overrides.get(cat, {})
            walls = int(ovr.get("wallLoops", item.get("wallLoops", 2)))
            infill_ovr = ovr.get("infillPercent")
            sup_mode = ovr.get("supportMode", item.get("supportMode", "none"))
            slot = int(item.get("slot", plate["filamentSlot"]))
            part_name = escape(item.get("name", "Vault Part"))

            meta_lines = [
                f'    <metadata key="name" value="{part_name}"/>',
                f'    <metadata key="extruder" value="{slot}"/>',
            ]
            if walls != int(ps_cfg.get("defaultWalls", 2)):
                meta_lines.append(f'    <metadata key="wall_loops" value="{walls}"/>')
            if infill_ovr is not None:
                meta_lines.append(f'    <metadata key="sparse_infill_density" value="{int(infill_ovr)}%"/>')

            if sup_mode == "module_tree":
                meta_lines.extend([
                    '    <metadata key="enable_support" value="1"/>',
                    '    <metadata key="support_type" value="tree(auto)"/>',
                    '    <metadata key="support_style" value="default"/>',
                    '    <metadata key="support_threshold_angle" value="80"/>',
                    '    <metadata key="support_on_build_plate_only" value="1"/>',
                    '    <metadata key="support_critical_regions_only" value="1"/>',
                    '    <metadata key="support_remove_small_overhang" value="1"/>',
                ])
            elif sup_mode == "tree":
                meta_lines.extend([
                    '    <metadata key="enable_support" value="1"/>',
                    '    <metadata key="support_type" value="tree(auto)"/>',
                    '    <metadata key="support_on_build_plate_only" value="1"/>',
                ])
            elif sup_mode == "normal":
                meta_lines.extend([
                    '    <metadata key="enable_support" value="1"/>',
                ])

            part_blocks = [
                f'    <part id="{mesh_id}" subtype="normal_part">\n'
                f'      <metadata key="name" value="{part_name}"/>\n'
                '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n'
                '    </part>'
            ]
            if text_mesh_id is not None:
                t_slot = int(item.get("labelTextSlot") or slot)
                t_name = escape(f"Label text: {label_text}")
                part_blocks.append(
                    f'    <part id="{text_mesh_id}" subtype="normal_part">\n'
                    f'      <metadata key="name" value="{t_name}"/>\n'
                    '      <metadata key="matrix" value="1 0 0 0 0 1 0 0 0 0 1 0 0 0 0 1"/>\n'
                    f'      <metadata key="extruder" value="{t_slot}"/>\n'
                    '    </part>'
                )

            model_settings_objects_xml.append(
                f'  <object id="{wrapper_id}">\n'
                + "\n".join(meta_lines)
                + "\n"
                + "\n".join(part_blocks)
                + "\n  </object>"
            )

            plate_instances_xml.append(
                '    <model_instance>\n'
                f'      <metadata key="object_id" value="{wrapper_id}"/>\n'
                '      <metadata key="instance_id" value="0"/>\n'
                f'      <metadata key="identify_id" value="{wrapper_id}"/>\n'
                '    </model_instance>'
            )

        plater_name = escape(plate.get("name", f"Plate {p_idx+1}"))
        model_settings_plates_xml.append(
            '  <plate>\n'
            f'    <metadata key="plater_id" value="{p_idx + 1}"/>\n'
            f'    <metadata key="plater_name" value="{plater_name}"/>\n'
            '    <metadata key="locked" value="false"/>\n'
            + "\n".join(plate_instances_xml)
            + "\n  </plate>"
        )

    today = date.today().isoformat()
    root_model_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" '
        'xmlns:BambuStudio="http://schemas.bambulab.com/package/2021" '
        'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" '
        'requiredextensions="p">\n'
        ' <metadata name="Application">BambuStudio-02.09.01.70</metadata>\n'
        ' <metadata name="BambuStudio:3mfVersion">1</metadata>\n'
        f' <metadata name="CreationDate">{today}</metadata>\n'
        f' <metadata name="ModificationDate">{today}</metadata>\n'
        f' <metadata name="Title">{escape(plan.get("projectName", "Vault Studio Plan"))}</metadata>\n'
        ' <resources>\n'
        + "\n".join(resource_objects_xml)
        + "\n </resources>\n"
        f' <build p:UUID="{uuid.uuid4()}">\n'
        + "\n".join(build_items_xml)
        + "\n </build>\n</model>\n"
    ).encode("utf-8")

    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
        + "\n".join(rels_entries)
        + "\n</Relationships>\n"
    ).encode("utf-8")

    model_settings_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n"
        + "\n".join(model_settings_objects_xml)
        + "\n"
        + "\n".join(model_settings_plates_xml)
        + "\n  <assemble>\n  </assemble>\n</config>\n"
    ).encode("utf-8")

    project_settings_bytes = _build_project_settings(printer, filaments, ps_cfg)

    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
        ' <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
        ' <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n'
        ' <Default Extension="png" ContentType="image/png"/>\n'
        ' <Default Extension="gcode" ContentType="text/x.gcode"/>\n'
        "</Types>\n"
    ).encode("utf-8")

    root_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
        ' <Relationship Target="/3D/3dmodel.model" Id="rel-1" '
        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n'
        "</Relationships>\n"
    ).encode("utf-8")

    slice_info_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n  <header>\n"
        '    <header_item key="X-BBL-Client-Type" value="slicer"/>\n'
        '    <header_item key="X-BBL-Client-Version" value="02.09.01.70"/>\n'
        "  </header>\n</config>\n"
    ).encode("utf-8")

    cut_info_xml = (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        "<objects>\n"
        + "\n".join(cut_info_entries)
        + "\n</objects>\n"
    ).encode("utf-8")

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", root_rels_xml)
        zf.writestr("3D/_rels/3dmodel.model.rels", rels_xml)
        zf.writestr("3D/3dmodel.model", root_model_xml)
        zf.writestr("Metadata/model_settings.config", model_settings_xml)
        zf.writestr("Metadata/project_settings.config", project_settings_bytes)
        zf.writestr("Metadata/slice_info.config", slice_info_xml)
        zf.writestr("Metadata/cut_information.xml", cut_info_xml)
        for path_in_zip, data_bytes in model_files:
            zf.writestr(path_in_zip, data_bytes)

    return out_path


def generate_fleet_3mf_zip(
    plan: dict,
    archive: ArchiveIndex,
    fleet_printers: List[PrinterProfile],
    out_path: str | Path,
    plate_ids: Optional[List[int]] = None,
    label_options: Optional[dict] = None,
    print_settings: Optional[dict] = None,
) -> Path:
    """Package one Bambu Studio .3mf per active printer + fleet split manifest + hardware BOM CSV into a .zip."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    all_plates = plan.get("plates", [])
    pid_filter = set(plate_ids) if plate_ids else None
    selected = [p for p in all_plates if (pid_filter is None or p["plateId"] in pid_filter)]
    if not selected:
        raise ValueError("No plates selected for fleet export.")

    base_name = "".join(c if (c.isalnum() or c in "._-") else "_" for c in (plan.get("projectName") or "vault_build")).strip("_") or "vault_build"
    summary_lines = [
        f"Vault Studio Multi-Printer Fleet Package — {plan.get('projectName', 'Vault Build')}",
        "",
        "PRINTERS:",
    ]
    fs = plan.get("fleetStats") or {}
    if fs.get("isMultiPrinter"):
        summary_lines.append(
            f"Parallel estimated print time: ~{fs.get('parallelMinutes', 0):.0f} min "
            f"(vs ~{fs.get('singlePrinterMinutes', 0):.0f} min sequential — {fs.get('timeSavedPercent', 0):.0f}% faster)"
        )
        summary_lines.append("")

    tmp_files: List[Path] = []
    try:
        with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_STORED) as zf:
            for pr in fleet_printers:
                pr_plates = [p for p in selected if p.get("printerId", pr.id) == pr.id]
                if not pr_plates:
                    continue
                pr_plate_ids = [p["plateId"] for p in pr_plates]
                tmp_3mf = out_path.parent / f"._tmp_{out_path.stem}_{pr.id}.3mf"
                tmp_files.append(tmp_3mf)
                generate_3mf(
                    plan,
                    archive,
                    pr,
                    tmp_3mf,
                    plate_ids=pr_plate_ids,
                    label_options=label_options,
                    print_settings=print_settings,
                )
                short_tag = pr.short_name.replace(" ", "_")
                zf.write(tmp_3mf, arcname=f"{base_name}_{short_tag}.3mf")
                pr_grams = round(sum(p["estimatedGrams"] for p in pr_plates), 1)
                pr_mins = round(sum(p.get("estimatedMinutes", 0) for p in pr_plates), 0)
                summary_lines.append(
                    f"- {pr.name} ({int(pr.bed_w)}x{int(pr.bed_d)}x{int(pr.bed_h)} mm): "
                    f"{len(pr_plates)} plates, ~{pr_grams}g, ~{pr_mins:.0f} min -> {base_name}_{short_tag}.3mf"
                )
                for p in pr_plates:
                    summary_lines.append(f"    * {p['name']} ({p['partCount']} parts, ~{p['estimatedGrams']}g)")

            csv_buf = io.StringIO()
            writer = csv.writer(csv_buf)
            writer.writerow(["Category", "Item", "Qty", "Notes"])
            for hw in plan.get("hardware", []):
                writer.writerow([hw["category"], hw["name"], hw["qty"], hw["note"]])
            zf.writestr("hardware_bom.csv", csv_buf.getvalue().encode("utf-8"))
            zf.writestr("fleet_split_summary.txt", "\n".join(summary_lines).encode("utf-8"))
    finally:
        for tf in tmp_files:
            try:
                if tf.exists():
                    tf.unlink()
            except Exception:
                pass

    return out_path


def generate_stl_zip(
    plan: dict,
    archive: ArchiveIndex,
    out_path: str | Path,
) -> Path:
    """Package raw STL files organized by plate folders + manifest + hardware BOM CSV."""
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    printers_list = plan.get("printers") or ([plan["printer"]] if plan.get("printer") else [])
    pr_names = ", ".join(p.get("name", "") for p in printers_list if p.get("name"))
    manifest_lines = [
        f"Vault Studio STL Pack — {plan.get('projectName', 'Vault Build')}",
        f"Printers: {pr_names}",
        "",
        "PLATES:",
    ]

    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for plate in plan.get("plates", []):
            folder = plate["name"].replace("/", "-").replace(":", "").replace("[", "").replace("]", "")
            manifest_lines.append(f"\n[{folder}] ({plate['partCount']} parts, ~{plate['estimatedGrams']}g)")
            counts: Dict[str, int] = {}
            for it in plate.get("items", []):
                rp = it["relPath"]
                counts[rp] = counts.get(rp, 0) + 1
            for rp, qty in counts.items():
                abs_p = archive.get_abs_path(rp)
                if not abs_p:
                    continue
                bn = os.path.basename(rp)
                prefix = f"{qty}x_" if qty > 1 else ""
                zf.write(abs_p, arcname=f"{folder}/{prefix}{bn}")
                manifest_lines.append(f"  - {qty}x {bn}  ({rp})")

        csv_buf = io.StringIO()
        writer = csv.writer(csv_buf)
        writer.writerow(["Category", "Item", "Qty", "Notes"])
        for hw in plan.get("hardware", []):
            writer.writerow([hw["category"], hw["name"], hw["qty"], hw["note"]])
        zf.writestr("hardware_bom.csv", csv_buf.getvalue().encode("utf-8"))
        zf.writestr("manifest.txt", "\n".join(manifest_lines).encode("utf-8"))

    return out_path


def find_bambu_studio_exe() -> Optional[str]:
    candidates = [
        r"C:\Program Files\Bambu Studio\bambu-studio.exe",
        r"C:\Program Files (x86)\Bambu Studio\bambu-studio.exe",
        os.path.expandvars(r"%LOCALAPPDATA%\Programs\Bambu Studio\bambu-studio.exe"),
        r"C:\Program Files\OrcaSlicer\orca-slicer.exe",
    ]
    for c in candidates:
        if c and os.path.exists(c):
            return c
    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"bambustudio\shell\open\command") as k:
            val, _ = winreg.QueryValueEx(k, "")
            if val:
                exe = val.strip().split('"')[1] if val.strip().startswith('"') else val.split()[0]
                if os.path.exists(exe):
                    return exe
    except Exception:
        pass
    return None


def open_in_bambu_studio(file_path: str | Path) -> str:
    """Launch Bambu Studio with the exported .3mf using interactive ShellExecute (visible GUI window)."""
    abs_file = os.path.abspath(str(file_path))
    exe = find_bambu_studio_exe()
    if not exe:
        raise FileNotFoundError("Bambu Studio executable not found on this machine.")
    try:
        os.startfile(abs_file)
        return exe
    except Exception:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 1  # SW_SHOWNORMAL
        subprocess.Popen(
            [exe, abs_file],
            cwd=os.path.dirname(exe),
            startupinfo=si,
            creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP,
            close_fds=True,
        )
        return exe


def reveal_in_explorer(file_path: str | Path) -> None:
    abs_file = os.path.abspath(str(file_path))
    subprocess.Popen(["explorer.exe", f"/select,{abs_file}"], close_fds=True)
