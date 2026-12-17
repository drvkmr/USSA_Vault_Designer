"""Conversational USSA Vault AI Architect (local Ollama/LM Studio + offline built-in engineering engine)."""

from __future__ import annotations
import json
import re
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from printers import get_printer
from vault_rules import DEPTH_MM, WIDTH_FAMILIES

PALETTES = {
    "ussa_official": {
        "shell": "#D4D6D3",
        "interior": "#3A3D3F",
        "accent": "#E8742F",
        "label": "#F4F1EA",
        "labelText": "#1F1F1F",
        "tpu": "#1F1F1F",
    },
    "arctic_mono": {
        "shell": "#F2F4F5",
        "interior": "#5C646D",
        "accent": "#2B3036",
        "label": "#FFFFFF",
        "labelText": "#111315",
        "tpu": "#1F1F1F",
    },
    "stealth_carbon": {
        "shell": "#26282B",
        "interior": "#18191B",
        "accent": "#E8742F",
        "label": "#2D3136",
        "labelText": "#F4F1EA",
        "tpu": "#1F1F1F",
    },
    "bambu_lab": {
        "shell": "#ECEEEF",
        "interior": "#2E3238",
        "accent": "#00AE42",
        "label": "#FFFFFF",
        "labelText": "#1F1F1F",
        "tpu": "#1F1F1F",
    },
}

ITEM_CATALOG = [
    {
        "id": "stationery",
        "keywords": ["stationery", "stationary", "pen", "pens", "pencil", "pencils", "marker", "markers", "sticky", "office", "desk", "notes", "stapler", "clips"],
        "label": "Stationery",
        "height": 1,
        "interior": "dividers",
        "splitL2": ("Pens & Markers", "Office Clips"),
    },
    {
        "id": "papers",
        "keywords": ["paper", "papers", "document", "documents", "folder", "folders", "notebook", "notebooks", "a4", "a5", "mail", "letters", "sheets"],
        "label": "Papers & Docs",
        "height": 1,
        "interior": "empty",
        "splitL2": None,
    },
    {
        "id": "cables",
        "keywords": ["cable", "cables", "cord", "cords", "charger", "chargers", "usb", "adapter", "adapters", "power", "dongle", "dongles", "tech", "wire", "wires"],
        "label": "Cables & Tech",
        "height": 2,
        "interior": "dividers",
        "splitL2": ("USB Cables", "Chargers"),
    },
    {
        "id": "hardware",
        "keywords": ["screw", "screws", "bolt", "bolts", "nut", "nuts", "fastener", "fasteners", "washer", "insert", "inserts", "hardware"],
        "label": "Bolts & Hardware",
        "height": 1,
        "interior": "gridfinity",
        "splitL2": ("M2-M3 Bolts", "M4-M6 Bolts"),
    },
    {
        "id": "electronics",
        "keywords": ["pcb", "pcbs", "electronics", "resistor", "resistors", "arduino", "esp32", "sensor", "sensors", "solder", "multimeter", "ic", "ics"],
        "label": "Electronics",
        "height": 1,
        "interior": "gridfinity",
        "splitL2": ("PCBs & MCUs", "Components"),
    },
    {
        "id": "tools",
        "keywords": ["tool", "tools", "wrench", "wrenches", "screwdriver", "pliers", "drill", "bits", "caliper", "workshop", "craft"],
        "label": "Tools",
        "height": 2,
        "interior": "dividers",
        "splitL2": ("Drivers & Bits", "Hand Tools"),
    },
]

_uid_seq = 100


def _uid(prefix: str) -> str:
    global _uid_seq
    _uid_seq += 1
    return f"{prefix}-ai-{_uid_seq}"


def load_ai_config(cache_dir: Path) -> dict:
    cfg_path = cache_dir / "ai_config.json"
    default = {
        "mode": "auto",  # auto | builtin | ollama | lmstudio | openai_compat
        "ollamaUrl": "http://127.0.0.1:11434",
        "lmStudioUrl": "http://127.0.0.1:1234",
        "customUrl": "",
        "apiKey": "",
        "model": "",
    }
    if cfg_path.exists():
        try:
            saved = json.loads(cfg_path.read_text(encoding="utf-8"))
            default.update(saved)
        except Exception:
            pass
    return default


def save_ai_config(cache_dir: Path, patch: dict) -> dict:
    cfg = load_ai_config(cache_dir)
    cfg.update({k: v for k, v in patch.items() if v is not None})
    cfg_path = cache_dir / "ai_config.json"
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    cfg_path.write_text(json.dumps(cfg, indent=2), encoding="utf-8")
    return cfg


def _probe_json(url: str, timeout: float = 0.6) -> Optional[dict]:
    try:
        req = urllib.request.Request(url, method="GET")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


def get_ai_status(cache_dir: Path) -> dict:
    cfg = load_ai_config(cache_dir)
    ollama_models: List[str] = []
    lm_models: List[str] = []

    if cfg["mode"] in ("auto", "ollama"):
        res = _probe_json(cfg["ollamaUrl"].rstrip("/") + "/api/tags")
        if res and isinstance(res.get("models"), list):
            ollama_models = [m.get("name", "") for m in res["models"] if m.get("name")]

    if cfg["mode"] in ("auto", "lmstudio"):
        res = _probe_json(cfg["lmStudioUrl"].rstrip("/") + "/v1/models")
        if res and isinstance(res.get("data"), list):
            lm_models = [m.get("id", "") for m in res["data"] if m.get("id")]

    active_engine = "builtin"
    available_models: List[str] = []
    if cfg["mode"] == "ollama" and ollama_models:
        active_engine = "ollama"
        available_models = ollama_models
    elif cfg["mode"] == "lmstudio" and lm_models:
        active_engine = "lmstudio"
        available_models = lm_models
    elif cfg["mode"] == "openai_compat" and cfg.get("customUrl"):
        active_engine = "openai_compat"
    elif cfg["mode"] == "auto":
        if ollama_models:
            active_engine = "ollama"
            available_models = ollama_models
        elif lm_models:
            active_engine = "lmstudio"
            available_models = lm_models

    return {
        "activeEngine": active_engine,
        "availableModels": available_models,
        "ollamaModels": ollama_models,
        "lmStudioModels": lm_models,
        "config": {k: ("***" if k == "apiKey" and v else v) for k, v in cfg.items()},
    }


def _extract_dimension_mm(text: str, kind: str) -> Optional[float]:
    """Extract max height/width/depth in mm from natural text."""
    t = text.lower()
    if kind == "height":
        pats = [
            r"(?:max|under|below|up to|less than|<=|height(?:\s+of)?)\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)?\s*(?:high|tall|height)?",
            r"(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)\s*(?:high|tall|max(?:imum)?\s*height|height)",
        ]
    elif kind == "width":
        pats = [
            r"(?:max|under|<=|width(?:\s+of)?)\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)?\s*(?:wide|width)",
            r"(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)\s*(?:wide|width)",
        ]
    else:
        pats = [
            r"(?:max|under|<=|depth(?:\s+of)?)\s*(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)?\s*(?:deep|depth)",
            r"(\d+(?:\.\d+)?)\s*(mm|cm|in|inch|inches)\s*(?:deep|depth)",
        ]
    for pat in pats:
        m = re.search(pat, t)
        if m:
            val = float(m.group(1))
            unit = (m.group(2) or "mm").lower()
            if unit == "cm":
                val *= 10.0
            elif unit.startswith("in"):
                val *= 25.4
            elif val < 40 and m.group(2) is None:
                # Ambiguous small number without unit (e.g. "max 40 high" -> cm)
                val *= 10.0
            return val
    return None


def _make_box_dict(height: int, label_text: str, interior: str, lock_type: str, geared: bool = False) -> dict:
    return {
        "id": _uid("box"),
        "height": height,
        "lockType": lock_type,
        "interior": interior,
        "baseplateHandles": 0,
        "gearedRails": geared,
        "labelEnabled": True,
        "labelText": label_text,
        "dividers": {
            "heightMm": "34.5" if height == 1 else "82.5",
            "fullWidthCount": 1 if interior == "dividers" else 0,
            "fullDepthCount": 2 if (interior == "dividers" and "stationery" in label_text.lower()) else (1 if interior == "dividers" else 0),
            "pinFit": "tight",
            "boltCover": False,
        },
    }


def _estimate_stack_height(stack: dict) -> float:
    floors = sum(1 if stack["widthFamily"] == "XL" else int(l["height"]) for l in stack["layers"])
    roof = stack.get("roof", "grid")
    base = stack.get("base", "none")
    roof_h = 22.0 if roof not in ("none", "under_table") else (15.0 if roof == "under_table" else 9.0)
    base_h = 55.0 if base == "wheels" else (45.0 if base == "casters" else 0.0)
    return round(floors * 48.0 + roof_h + base_h, 1)


def _builtin_architect_turn(
    messages: List[dict],
    state: Optional[dict],
    printer_id: str,
) -> dict:
    printer = get_printer(printer_id)
    st = dict(state or {})
    st.setdefault("mountMode", None)
    st.setdefault("maxHeightMm", None)
    st.setdefault("maxWidthMm", None)
    st.setdefault("depth", None)
    st.setdefault("widthFamily", None)
    st.setdefault("items", [])
    st.setdefault("paperFormat", None)  # None | 'a4_flat' | 'a5_compact'
    st.setdefault("interiorPref", None)  # None | 'dividers' | 'gridfinity' | 'mixed'
    st.setdefault("paletteId", None)
    st.setdefault("lockType", None)
    st.setdefault("wantsSustainer", False)
    st.setdefault("wantsTwinBay", False)
    st.setdefault("kneeClearanceMode", False)

    latest = ""
    for msg in reversed(messages):
        if msg.get("role") == "user":
            latest = msg.get("content", "")
            break
    t = latest.lower()

    # 1. Extract constraints from latest user turn
    h_mm = _extract_dimension_mm(latest, "height")
    if h_mm:
        st["maxHeightMm"] = h_mm
    w_mm = _extract_dimension_mm(latest, "width")
    if w_mm:
        st["maxWidthMm"] = w_mm

    if any(k in t for k in ("under-desk", "under desk", "under table", "undertable", "hang under")):
        st["mountMode"] = "under_table"
    elif any(k in t for k in ("wall mount", "wall-mount", "on the wall", "pegboard wall")):
        st["mountMode"] = "wall"
    elif any(k in t for k in ("wheels", "rolling", "trolley", "cart", "mobile")):
        st["mountMode"] = "wheels"
    elif "caster" in t:
        st["mountMode"] = "casters"
    elif any(k in t for k in ("portable", "carry", "top handle")):
        st["mountMode"] = "portable"
    elif st["mountMode"] is None:
        st["mountMode"] = "desktop"

    # Paper format answers
    if any(k in t for k in ("flat a4", "a4", "letter", "full page", "full-size paper", "l6", "l7")):
        st["paperFormat"] = "a4_flat"
    elif any(k in t for k in ("a5", "folded", "compact", "half", "smaller", "l4")):
        st["paperFormat"] = "a5_compact"

    # Explicit depth/width overrides
    dm = re.search(r"\bx([3-7])\b", t)
    if dm:
        st["depth"] = int(dm.group(1))
    for wf in ("XL", "L", "M", "S"):
        if re.search(rf"\b{wf.lower()}\b(?:\s+size|\s+width|\s+stack|\s+family)?", t) and wf.lower() in t.split():
            st["widthFamily"] = wf

    # Interior preference
    if "gridfinity" in t:
        st["interiorPref"] = "gridfinity"
    elif "divider" in t:
        st["interiorPref"] = "dividers"

    # Style / Palette / Lock
    if any(k in t for k in ("dark", "stealth", "black")):
        st["paletteId"] = "stealth_carbon"
    elif any(k in t for k in ("white", "arctic", "minimal", "clean")):
        st["paletteId"] = "arctic_mono"
    elif any(k in t for k in ("bambu", "green")):
        st["paletteId"] = "bambu_lab"
    elif any(k in t for k in ("office", "general office", "desk", "professional")):
        if not st["paletteId"]:
            st["paletteId"] = "arctic_mono"
        if not st["lockType"]:
            st["lockType"] = "hidden"
    elif any(k in t for k in ("workshop", "garage", "orange", "industrial")):
        st["paletteId"] = "ussa_official"
        st["lockType"] = "key"

    if "hidden" in t or "flush" in t:
        st["lockType"] = "hidden"
    elif "knob" in t or "key lock" in t:
        st["lockType"] = "key"

    if any(k in t for k in ("sustainer", "top case", "hinged lid", "lid on top")):
        st["wantsSustainer"] = True
    if any(k in t for k in ("twin", "split", "2 bay", "two bay", "side by side", "side-by-side", "l2", "l²")):
        st["wantsTwinBay"] = True
    if any(k in t for k in ("compact height", "slimmer", "knee", "shorter", "300mm", "250mm")):
        st["kneeClearanceMode"] = True

    # Detect stored items (accumulate across conversation)
    existing_items = list(st["items"])
    for cat in ITEM_CATALOG:
        if any(kw in t for kw in cat["keywords"]):
            if cat["id"] not in existing_items:
                existing_items.append(cat["id"])
    if not existing_items:
        existing_items = ["stationery", "cables"]
    st["items"] = existing_items

    # 2. Choose optimal Vault widthFamily & depth
    has_papers = "papers" in existing_items
    width_fam = st["widthFamily"]
    if not width_fam:
        if st["maxWidthMm"] and st["maxWidthMm"] < 250:
            width_fam = "S"
        elif st["maxWidthMm"] and st["maxWidthMm"] < 325:
            width_fam = "M"
        elif has_papers:
            width_fam = "L" if (printer.bed_w >= 256) else "M"
        elif len(existing_items) >= 3 or st["wantsTwinBay"]:
            width_fam = "L" if printer.bed_w >= 256 else "M"
        else:
            width_fam = "M"

    depth = st["depth"]
    if not depth:
        if has_papers and st["paperFormat"] == "a4_flat":
            depth = 6 if printer.bed_d >= 270 else 6
        elif has_papers and st["paperFormat"] == "a5_compact":
            depth = 4
        elif has_papers:
            # Default to L4 if under-desk/compact unless user explicitly requested flat A4 (and ask!)
            depth = 4 if st["mountMode"] == "under_table" else 5
        else:
            depth = 4

    # 3. Choose style, palette, locks, roof, base
    palette_id = st["paletteId"] or ("arctic_mono" if st["mountMode"] == "under_table" else "ussa_official")
    palette = dict(PALETTES[palette_id])
    lock_type = st["lockType"] or ("hidden" if palette_id == "arctic_mono" else "key")

    mount_mode = st["mountMode"]
    roof = "under_table" if mount_mode == "under_table" else ("grid" if mount_mode == "portable" else ("table" if palette_id == "arctic_mono" else "grid"))
    base = "wheels" if mount_mode == "wheels" else ("casters" if mount_mode == "casters" else "none")
    backbone = mount_mode == "wheels"
    backbone_handle = "pullout" if mount_mode == "wheels" else "none"
    wall_mount = mount_mode == "wall"
    top_handle = "standard" if (mount_mode == "portable" and roof == "grid") else "none"

    # 4. Build layers respecting maxHeightMm strictly!
    max_h = st["maxHeightMm"]
    if st["kneeClearanceMode"] and (not max_h or max_h > 300):
        max_h = 280.0

    # Calculate max floors that fit inside max_h
    roof_h = 15.0 if roof == "under_table" else (22.0 if roof != "none" else 9.0)
    base_h = 55.0 if base == "wheels" else (45.0 if base == "casters" else 0.0)
    max_floors = 99
    if max_h:
        max_floors = max(1, int((max_h - roof_h - base_h) // 48.0))

    layers: List[dict] = []
    used_floors = 0

    for idx, item_id in enumerate(existing_items):
        spec = next(c for c in ITEM_CATALOG if c["id"] == item_id)
        desired_h = 1 if width_fam == "XL" else spec["height"]
        if used_floors + desired_h > max_floors:
            if used_floors + 1 <= max_floors:
                desired_h = 1
            else:
                break

        interior = st["interiorPref"] or spec["interior"]
        if item_id == "papers" and st["interiorPref"] is None:
            interior = "empty"

        # Use L² twin-bay for stationery if requested or if L-width and keeping compact
        use_l2 = (
            width_fam == "L"
            and desired_h in (1, 2)
            and spec["splitL2"] is not None
            and (st["wantsTwinBay"] or (item_id == "stationery" and mount_mode == "under_table"))
        )

        if use_l2:
            l_lbl, r_lbl = spec["splitL2"]
            layers.append({
                "id": _uid("layer"),
                "layout": "l2",
                "kind": "drawer",
                "height": desired_h,
                "boxes": [],
                "boxesLeft": [_make_box_dict(desired_h, l_lbl, interior, lock_type)],
                "boxesRight": [_make_box_dict(desired_h, r_lbl, interior, lock_type)],
            })
        else:
            layers.append({
                "id": _uid("layer"),
                "layout": "whole",
                "kind": "drawer",
                "height": desired_h,
                "boxes": [_make_box_dict(desired_h, spec["label"], interior, lock_type)],
            })
        used_floors += desired_h

    # Optional Sustainer top if requested and not under-table
    if st["wantsSustainer"] and mount_mode != "under_table" and used_floors + 1 <= max_floors:
        layers.append({
            "id": _uid("layer"),
            "layout": "whole",
            "kind": "sustainer",
            "height": 1,
            "boxes": [],
            "sustainerType": "dividers",
            "sustainerDividers": {"depthCount": 1, "widthCount": 1, "sealCount": 0},
            "labelEnabled": True,
            "labelText": "Top Case",
        })
        used_floors += 1

    # Under-table: put lightest/daily stationery at the top (closest to desk) and deep cables at bottom
    stack_name = (
        "Under-Desk Office Vault"
        if mount_mode == "under_table"
        else ("Mobile Shop Vault" if mount_mode == "wheels" else "Custom Vault Stack")
    )
    stack = {
        "id": "stack-1",
        "name": stack_name,
        "widthFamily": width_fam,
        "depth": depth,
        "roof": roof,
        "topHandle": top_handle,
        "base": base,
        "backbone": backbone,
        "pegboard": "none",
        "backboneHandle": backbone_handle,
        "wallMount": wall_mount,
        "useUpdatedBoxes": True,
        "manualSupports": False,
        "layers": layers,
    }
    est_h = _estimate_stack_height(stack)
    est_w = WIDTH_FAMILIES[width_fam]["width_mm"]
    est_d = DEPTH_MM[depth]

    project = {
        "name": stack_name,
        "palette": palette,
        "labelOptions": {"font": "sans", "raiseMm": 0.65},
        "extraParts": [],
        "stacks": [stack],
    }

    # 5. Craft concise engineering rationale + smart follow-up questions & quick replies
    reasons = []
    if mount_mode == "under_table":
        reasons.append(f"Mounted with an **Under-Table Mount Roof** ({est_w:.0f} × {est_d:.0f} × {est_h:.0f} mm total).")
    else:
        reasons.append(f"Configured as **{width_fam}{depth}** ({est_w:.0f} × {est_d:.0f} × {est_h:.0f} mm total).")
    if max_h:
        reasons.append(f"Total height **{est_h:.0f} mm** stays comfortably inside your **{max_h:.0f} mm** limit.")
    if st["lockType"] == "hidden":
        reasons.append("Used **Hidden Flush Locks** + clean **Arctic Mono** styling for an office look.")
    if any(l["layout"] == "l2" for l in layers):
        reasons.append("Split stationery into an **L² Twin-Bay drawer** (`Pens & Markers` + `Office Clips`) with Grid Dividers.")

    questions: List[str] = []
    quick_replies: List[str] = []

    if has_papers and st["paperFormat"] is None:
        questions.append(
            "Should papers lie **flat as full A4 (210×297 mm)** — which needs deeper `L6` (`272mm`) — or are **A5 / folded notes** fine on compact `L4` (`188mm`)?"
        )
        quick_replies.extend(["Flat A4 papers (L6 depth)", "A5 / folded is fine (L4)"])

    if st["interiorPref"] is None:
        questions.append("Prefer **Grid Dividers** or **Gridfinity bins** inside the drawers?")
        quick_replies.extend(["Use Grid Dividers", "Use Gridfinity bins"])

    if palette_id == "arctic_mono":
        quick_replies.append("Switch to Dark Stealth")
    else:
        quick_replies.append("Clean White Office colors")

    if mount_mode == "under_table" and est_h > 190:
        quick_replies.append("Slimmer for knee clearance (1F cables)")

    reply_text = " ".join(reasons)
    if questions:
        reply_text += "\n\n**Quick follow-ups to dial it in:**\n" + "\n".join(f"• {q}" for q in questions)

    return {
        "reply": reply_text,
        "summary": {
            "widthMm": est_w,
            "depthMm": est_d,
            "heightMm": est_h,
            "floors": used_floors,
            "layerCount": len(layers),
            "familyCode": f"{width_fam}{depth}",
            "printerName": printer.name,
        },
        "proposedProject": project,
        "quickReplies": quick_replies[:5],
        "engineUsed": "builtin",
        "updatedState": st,
    }


def _call_local_llm(
    cfg: dict,
    engine: str,
    model: str,
    messages: List[dict],
    printer_id: str,
) -> Optional[dict]:
    """Query local Ollama or OpenAI-compatible LM Studio for structured Vault JSON design."""
    printer = get_printer(printer_id)
    sys_prompt = (
        "You are Vault Architect, an expert designer for the USSA VAULT 3D-printed modular storage system.\n"
        f"Target printer: {printer.name} ({printer.bed_w}x{printer.bed_d}x{printer.bed_h} mm).\n"
        "Width families: S (164.8mm), M (254.2mm), L (329.6mm), XL (419.0mm, 1F only).\n"
        "Depths: 3 (146mm), 4 (188mm), 5 (230mm), 6 (272mm), 7 (314mm). A4 paper (210x297mm) fits flat in L6/L7.\n"
        "Heights: 1 (48mm), 2 (96mm), 4 (192mm). Roofs: grid, table, bowl, heavyweight, under_table, none.\n"
        "Respond strictly with valid JSON matching: "
        '{"reply": string, "quickReplies": string[], "proposedProject": {"name": string, "palette": {"shell": "#hex","interior":"#hex","accent":"#hex","label":"#hex","labelText":"#hex","tpu":"#hex"}, "labelOptions":{"font":"sans","raiseMm":0.65}, "extraParts":[], "stacks":[{"id":"stack-1","name":string,"widthFamily":"S|M|L|XL","depth":3|4|5|6|7,"roof":string,"topHandle":"none|standard|taller","base":"none|wheels|casters","backbone":bool,"pegboard":"none|skadis|ussa","backboneHandle":"none|stationary|pullout","wallMount":bool,"useUpdatedBoxes":true,"manualSupports":false,"layers":[{"id":string,"layout":"whole|l2","kind":"drawer|sustainer","height":1|2|4,"boxes":[{"id":string,"height":1|2|4,"lockType":"key|hidden","interior":"empty|gridfinity|dividers","baseplateHandles":0,"gearedRails":false,"labelEnabled":true,"labelText":string}]}]}]}}'
    )

    chat_msgs = [{"role": "system", "content": sys_prompt}] + [
        {"role": m.get("role", "user"), "content": m.get("content", "")} for m in messages[-8:]
    ]

    try:
        if engine == "ollama":
            url = cfg["ollamaUrl"].rstrip("/") + "/api/chat"
            body = {"model": model, "messages": chat_msgs, "stream": False, "format": "json"}
            headers = {"Content-Type": "application/json"}
        else:
            base = (cfg["lmStudioUrl"] if engine == "lmstudio" else cfg["customUrl"]).rstrip("/")
            url = base + "/v1/chat/completions"
            body = {"model": model or "local-model", "messages": chat_msgs, "temperature": 0.3}
            headers = {"Content-Type": "application/json"}
            if cfg.get("apiKey"):
                headers["Authorization"] = f"Bearer {cfg['apiKey']}"

        req = urllib.request.Request(url, data=json.dumps(body).encode("utf-8"), headers=headers)
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = json.loads(resp.read().decode("utf-8"))

        content = (
            raw.get("message", {}).get("content")
            if engine == "ollama"
            else raw.get("choices", [{}])[0].get("message", {}).get("content")
        )
        if not content:
            return None
        # Strip markdown fences if present
        cleaned = re.sub(r"^```json\s*|\s*```$", "", content.strip(), flags=re.I)
        parsed = json.loads(cleaned)
        proj = parsed.get("proposedProject")
        if not proj or not isinstance(proj.get("stacks"), list) or not proj["stacks"]:
            return None
        stk = proj["stacks"][0]
        wf = stk.get("widthFamily", "L")
        if wf not in WIDTH_FAMILIES:
            wf = "L"
            stk["widthFamily"] = wf
        d = max(3, min(7, int(stk.get("depth", 4))))
        stk["depth"] = d
        est_h = _estimate_stack_height(stk)
        floors = sum(1 if wf == "XL" else int(l.get("height", 1)) for l in stk.get("layers", []))
        return {
            "reply": str(parsed.get("reply", "Generated design from local LLM.")),
            "summary": {
                "widthMm": WIDTH_FAMILIES[wf]["width_mm"],
                "depthMm": DEPTH_MM[d],
                "heightMm": est_h,
                "floors": floors,
                "layerCount": len(stk.get("layers", [])),
                "familyCode": f"{wf}{d}",
                "printerName": printer.name,
            },
            "proposedProject": proj,
            "quickReplies": parsed.get("quickReplies") or [],
            "engineUsed": f"{engine}:{model}",
            "updatedState": {},
        }
    except Exception:
        return None


def chat_architect(
    cache_dir: Path,
    messages: List[dict],
    state: Optional[dict],
    printer_id: str = "bambu_h2s",
) -> dict:
    status = get_ai_status(cache_dir)
    engine = status["activeEngine"]
    cfg = load_ai_config(cache_dir)

    if engine in ("ollama", "lmstudio", "openai_compat"):
        model = cfg.get("model") or (status["availableModels"][0] if status["availableModels"] else "")
        llm_res = _call_local_llm(cfg, engine, model, messages, printer_id)
        if llm_res is not None:
            return llm_res

    return _builtin_architect_turn(messages, state, printer_id)
