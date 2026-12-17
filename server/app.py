"""Vault Studio Flask API server + built frontend static host."""

from __future__ import annotations
import os
import re
import time
from pathlib import Path

import fitz
from flask import Flask, Response, jsonify, request, send_file, send_from_directory

from ai_architect import chat_architect, get_ai_status, save_ai_config
from archive_index import ArchiveIndex
from exporter_3mf import (
    find_bambu_studio_exe,
    generate_3mf,
    generate_fleet_3mf_zip,
    generate_stl_zip,
    open_in_bambu_studio,
    reveal_in_explorer,
)
from mesh_preview import get_decimated_mesh_binary, get_label_text_preview_binary
from nester import pack_parts_onto_plates
from placements_service import PlacementsService
from printers import get_printer, get_printers_by_ids, list_printers
from vault_rules import expand_project_to_parts

BASE_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = BASE_DIR / "cache"
EXPORTS_DIR = BASE_DIR / "exports"
MANUAL_CACHE_DIR = CACHE_DIR / "manual_pages"
FRONTEND_DIST = BASE_DIR / "frontend" / "dist"

EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
MANUAL_CACHE_DIR.mkdir(parents=True, exist_ok=True)

archive = ArchiveIndex(CACHE_DIR, CACHE_DIR / "config.json")
placements = PlacementsService(archive)

app = Flask(__name__, static_folder=None)


@app.after_request
def _add_cors_headers(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
    resp.headers["Access-Control-Allow-Methods"] = "GET,POST,OPTIONS"
    return resp


def _safe_filename(name: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", (name or "vault_plan").strip()).strip("_")
    return cleaned or "vault_plan"


def _compute_full_plan(payload: dict) -> tuple:
    project = payload.get("project") or {}
    printer_ids = payload.get("printerIds")
    printer_id = payload.get("printerId") or (printer_ids[0] if printer_ids else "bambu_h2s")
    custom_bed = payload.get("customBed")
    pack_opts = payload.get("packOptions") or {}
    palette = project.get("palette") or {
        "shell": "#D4D6D3",
        "interior": "#3A3D3F",
        "accent": "#E8742F",
        "label": "#F4F1EA",
        "labelText": "#1F1F1F",
        "tpu": "#1F1F1F",
    }

    fleet_printers = get_printers_by_ids(printer_ids, fallback_id=printer_id, custom_bed=custom_bed)
    primary_printer = fleet_printers[0]
    largest_printer = max(fleet_printers, key=lambda pr: pr.bed_w * pr.bed_d)

    expanded = expand_project_to_parts(project, archive, largest_printer, pack_opts)
    packed = pack_parts_onto_plates(
        expanded["parts"], archive, primary_printer, palette, pack_opts, printers=fleet_printers
    )

    missing_count = sum(1 for p in expanded["parts"] if p.missing)
    total_parts = sum(p.qty for p in expanded["parts"])
    total_grams = round(sum(pl["estimatedGrams"] for pl in packed["plates"]), 1)

    plan = {
        "projectName": project.get("name", "My Vault Build"),
        "printer": primary_printer.to_dict(),
        "printers": [p.to_dict() for p in fleet_printers],
        "fleetStats": packed["fleetStats"],
        "bom": packed["bomRows"],
        "hardware": expanded["hardware"],
        "plates": packed["plates"],
        "filaments": packed["filaments"],
        "oversizedParts": packed["oversizedParts"],
        "warnings": expanded["warnings"],
        "stackSummaries": expanded["stackSummaries"],
        "assemblySteps": expanded["assemblySteps"],
        "stats": {
            "totalParts": total_parts,
            "uniqueStls": len(expanded["parts"]),
            "plateCount": len(packed["plates"]),
            "totalGrams": total_grams,
            "missingFiles": missing_count,
            "hardwareCount": sum(h["qty"] for h in expanded["hardware"]),
        },
    }
    return plan, primary_printer, fleet_printers


@app.get("/api/health")
def api_health():
    bambu_exe = find_bambu_studio_exe()
    return jsonify({
        "ok": True,
        "archive": archive.status(),
        "bambuStudioAvailable": bool(bambu_exe),
        "bambuStudioPath": bambu_exe,
    })


@app.get("/api/archive/status")
def api_archive_status():
    return jsonify(archive.status())


@app.post("/api/archive/config")
def api_archive_config():
    data = request.get_json(silent=True) or {}
    new_root = data.get("archiveRoot")
    if new_root:
        st = archive.set_root(new_root)
    else:
        st = archive.reindex()
    return jsonify(st)


@app.get("/api/archive/search")
def api_archive_search():
    q = request.args.get("q", "")
    limit = min(120, max(1, int(request.args.get("limit", "60"))))
    return jsonify({"results": archive.search(q, limit=limit)})


@app.get("/api/printers")
def api_printers():
    return jsonify({"printers": list_printers()})


@app.post("/api/plan")
def api_plan():
    payload = request.get_json(silent=True) or {}
    plan, _, _ = _compute_full_plan(payload)
    return jsonify(plan)


@app.get("/api/mesh/preview")
def api_mesh_preview():
    rel_path = request.args.get("path", "")
    angle = float(request.args.get("angle", "0"))
    if not rel_path:
        return jsonify({"error": "Missing path"}), 400
    resolved = archive.resolve(rel_path) or rel_path
    try:
        data = get_decimated_mesh_binary(archive, resolved, angle_deg=angle)
    except FileNotFoundError:
        return jsonify({"error": "STL not found"}), 404
    resp = Response(data, mimetype="application/octet-stream")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.get("/api/mesh/label-text")
def api_mesh_label_text():
    text = request.args.get("text", "")
    is_sust = request.args.get("sustainer", "0") == "1"
    font_key = request.args.get("font", "sans")
    raise_mm = float(request.args.get("raise", "0.65"))
    angle = float(request.args.get("angle", "0"))
    data = get_label_text_preview_binary(
        text, is_sustainer=is_sust, font_key=font_key, raise_mm=raise_mm, angle_deg=angle
    )
    resp = Response(data, mimetype="application/octet-stream")
    resp.headers["Cache-Control"] = "public, max-age=3600"
    return resp


@app.get("/api/placements/data")
def api_placements_data():
    accept_enc = request.headers.get("Accept-Encoding", "")
    wants_gz = "gzip" in accept_enc.lower()
    body, is_gz = placements.get_placements_bytes(accept_gzip=wants_gz)
    resp = Response(body, mimetype="application/json")
    if is_gz:
        resp.headers["Content-Encoding"] = "gzip"
        resp.headers["Vary"] = "Accept-Encoding"
    resp.headers["Cache-Control"] = "public, max-age=86400"
    return resp


@app.get("/api/stl/raw")
def api_stl_raw():
    rel_path = request.args.get("path", "")
    apply_rev = request.args.get("rev", "1") != "0"
    if not rel_path:
        return jsonify({"error": "Missing path"}), 400
    target = placements.resolve_stl_target(rel_path, apply_revision=apply_rev)
    if not target:
        return jsonify({"error": "STL not found", "path": rel_path}), 404
    abs_path, resolved_rel, fix_vals = target
    if not fix_vals:
        resp = send_file(abs_path, mimetype="application/octet-stream", conditional=True)
        resp.headers["Cache-Control"] = "public, max-age=86400"
        return resp
    hit = placements.resolve_raw_stl(rel_path, apply_revision=apply_rev)
    if not hit:
        return jsonify({"error": "STL not found", "path": rel_path}), 404
    raw_bytes, resolved_rel, rev_flag = hit
    resp = Response(raw_bytes, mimetype="application/octet-stream")
    resp.headers["Cache-Control"] = "public, max-age=86400"
    resp.headers["ETag"] = f'"{hash((resolved_rel, len(raw_bytes), rev_flag))}"'
    return resp


@app.post("/api/mesh/design-map")
def api_mesh_design_map():
    """Resolve exact archive STL paths & canonical angles for 3D scene rendering."""
    payload = request.get_json(silent=True) or {}
    project = payload.get("project") or {}
    printer = get_printer(payload.get("printerId") or "bambu_h2s")
    expanded = expand_project_to_parts(project, archive, printer, {"autoSplit": False})

    paths = sorted({p.rel_path for p in expanded["parts"] if not p.missing})
    archive.warm_metrics(paths)
    meta = {}
    for rp in paths:
        m = archive.get_metrics(rp)
        meta[rp] = {
            "thetaAlignDeg": m.get("thetaAlignDeg", 0.0),
            "canonDims": m.get("canonDims", [0, 0, 0]),
            "rawDims": m.get("rawDims", [0, 0, 0]),
        }

    items = []
    for p in expanded["parts"]:
        if p.missing:
            continue
        items.append({
            "stackId": p.stack_id,
            "relPath": p.rel_path,
            "name": p.name,
            "role": p.role,
            "category": p.category,
            "qty": p.qty,
            **meta.get(p.rel_path, {}),
        })
    return jsonify({"items": items, "meta": meta})


@app.post("/api/export/3mf")
def api_export_3mf():
    payload = request.get_json(silent=True) or {}
    plan, primary_printer, fleet_printers = _compute_full_plan(payload)
    plate_ids = payload.get("plateIds")
    target_printer_id = payload.get("targetPrinterId")
    label_opts = (payload.get("project") or {}).get("labelOptions") or {}
    print_settings = payload.get("printSettings") or {}

    base_name = _safe_filename(plan["projectName"])
    stamp = time.strftime("%Y%m%d_%H%M%S")

    pid_filter = set(plate_ids) if plate_ids else None
    selected = [
        p
        for p in plan.get("plates", [])
        if (pid_filter is None or p["plateId"] in pid_filter)
        and (target_printer_id is None or p.get("printerId") == target_printer_id)
    ]
    if not selected:
        return jsonify({"error": "No matching plates selected for export"}), 400

    distinct_pids = []
    for p in selected:
        pid = p.get("printerId", primary_printer.id)
        if pid not in distinct_pids:
            distinct_pids.append(pid)

    # If >1 active printers are present in selection and no single targetPrinterId was chosen, return a ZIP of per-printer .3MFs
    if len(distinct_pids) > 1 and target_printer_id is None:
        fname = f"{base_name}_Fleet_3MFs_{stamp}.zip"
        out_path = EXPORTS_DIR / fname
        sel_fleet = [pr for pr in fleet_printers if pr.id in set(distinct_pids)]
        generate_fleet_3mf_zip(
            plan,
            archive,
            sel_fleet,
            out_path,
            plate_ids=[p["plateId"] for p in selected],
            label_options=label_opts,
            print_settings=print_settings,
        )
        return send_file(out_path, as_attachment=True, download_name=fname, mimetype="application/zip")

    target_pid = target_printer_id or distinct_pids[0]
    target_pr = next((pr for pr in fleet_printers if pr.id == target_pid), primary_printer)
    export_plate_ids = [p["plateId"] for p in selected if p.get("printerId", target_pid) == target_pid]

    fname = f"{base_name}_{target_pr.id}_{stamp}.3mf"
    out_path = EXPORTS_DIR / fname

    generate_3mf(
        plan,
        archive,
        target_pr,
        out_path,
        plate_ids=export_plate_ids,
        label_options=label_opts,
        print_settings=print_settings,
    )

    if payload.get("mode") == "save":
        return jsonify({"ok": True, "filename": fname, "path": str(out_path), "sizeBytes": out_path.stat().st_size})
    return send_file(
        out_path,
        as_attachment=True,
        download_name=fname,
        mimetype="application/vnd.ms-package.3dmanufacturing-3dmodel+xml",
    )


@app.post("/api/export/open-bambu")
def api_export_open_bambu():
    payload = request.get_json(silent=True) or {}
    plan, primary_printer, fleet_printers = _compute_full_plan(payload)
    plate_ids = payload.get("plateIds")
    target_printer_id = payload.get("targetPrinterId")
    label_opts = (payload.get("project") or {}).get("labelOptions") or {}
    print_settings = payload.get("printSettings") or {}

    base_name = _safe_filename(plan["projectName"])
    stamp = time.strftime("%Y%m%d_%H%M%S")

    pid_filter = set(plate_ids) if plate_ids else None
    selected = [
        p
        for p in plan.get("plates", [])
        if (pid_filter is None or p["plateId"] in pid_filter)
        and (target_printer_id is None or p.get("printerId") == target_printer_id)
    ]
    if not selected:
        return jsonify({"error": "No matching plates selected"}), 400

    distinct_pids = []
    for p in selected:
        pid = p.get("printerId", primary_printer.id)
        if pid not in distinct_pids:
            distinct_pids.append(pid)

    exports = []
    exe = None
    for idx, t_pid in enumerate(distinct_pids):
        t_pr = next((pr for pr in fleet_printers if pr.id == t_pid), primary_printer)
        t_plate_ids = [p["plateId"] for p in selected if p.get("printerId", t_pid) == t_pid]
        fname = f"{base_name}_{t_pr.id}_{stamp}.3mf"
        out_path = EXPORTS_DIR / fname
        generate_3mf(
            plan,
            archive,
            t_pr,
            out_path,
            plate_ids=t_plate_ids,
            label_options=label_opts,
            print_settings=print_settings,
        )
        exe = open_in_bambu_studio(out_path)
        exports.append({
            "printerId": t_pr.id,
            "printerName": t_pr.name,
            "shortName": t_pr.short_name,
            "plateCount": len(t_plate_ids),
            "filename": fname,
            "path": str(out_path),
            "sizeBytes": out_path.stat().st_size,
        })
        if idx < len(distinct_pids) - 1:
            time.sleep(0.5)

    first = exports[0]
    return jsonify({
        "ok": True,
        "filename": first["filename"],
        "path": first["path"],
        "bambuExe": exe,
        "sizeBytes": sum(e["sizeBytes"] for e in exports),
        "exports": exports,
    })


@app.post("/api/export/reveal")
def api_export_reveal():
    data = request.get_json(silent=True) or {}
    target = data.get("path") or str(EXPORTS_DIR)
    reveal_in_explorer(target)
    return jsonify({"ok": True})


@app.post("/api/export/zip")
def api_export_zip():
    payload = request.get_json(silent=True) or {}
    plan, primary_printer, _ = _compute_full_plan(payload)
    base_name = _safe_filename(plan["projectName"])
    stamp = time.strftime("%Y%m%d_%H%M%S")
    fname = f"{base_name}_{primary_printer.id}_STLs_{stamp}.zip"
    out_path = EXPORTS_DIR / fname
    generate_stl_zip(plan, archive, out_path)
    return send_file(out_path, as_attachment=True, download_name=fname, mimetype="application/zip")


@app.get("/api/manual/page/<int:page_num>")
def api_manual_page(page_num: int):
    pdf_path = archive.manual_pdf_path
    if not pdf_path or not os.path.exists(pdf_path):
        return jsonify({"error": "Official manual PDF not found"}), 404
    cached = MANUAL_CACHE_DIR / f"page_{page_num:03d}.jpg"
    if not cached.exists():
        doc = fitz.open(pdf_path)
        if page_num < 1 or page_num > len(doc):
            doc.close()
            return jsonify({"error": "Page out of range"}), 404
        page = doc[page_num - 1]
        pix = page.get_pixmap(matrix=fitz.Matrix(1.6, 1.6))
        pix.save(str(cached), jpg_quality=88)
        doc.close()
    return send_file(cached, mimetype="image/jpeg")


@app.get("/api/ai/status")
def api_ai_status():
    return jsonify(get_ai_status(CACHE_DIR))


@app.post("/api/ai/config")
def api_ai_config():
    data = request.get_json(silent=True) or {}
    save_ai_config(CACHE_DIR, data)
    return jsonify(get_ai_status(CACHE_DIR))


@app.post("/api/ai/chat")
def api_ai_chat():
    data = request.get_json(silent=True) or {}
    messages = data.get("messages") or []
    state = data.get("state") or {}
    printer_id = data.get("printerId") or "bambu_h2s"
    res = chat_architect(CACHE_DIR, messages, state, printer_id=printer_id)
    return jsonify(res)


# Serve built Vite frontend if present
@app.route("/", defaults={"path": ""})
@app.route("/<path:path>")
def serve_frontend(path: str):
    if path.startswith("api/"):
        return jsonify({"error": "Not found"}), 404
    if FRONTEND_DIST.exists():
        target = FRONTEND_DIST / path
        if path and target.exists() and target.is_file():
            return send_from_directory(FRONTEND_DIST, path)
        return send_from_directory(FRONTEND_DIST, "index.html")
    return jsonify({"message": "Vault Studio API running. Frontend not built yet."})


if __name__ == "__main__":
    port = int(os.environ.get("VAULT_STUDIO_PORT", "5175"))
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
