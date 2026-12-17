"""Complete USSA Vault domain engine: part expansion, auto-splits, hardware BOM, warnings, and manual mapping."""

from __future__ import annotations
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

from archive_index import ArchiveIndex
from printers import PrinterProfile

WIDTH_FAMILIES = {
    "S": {"folder": "01. S Families", "width_mm": 164.8, "grid_units": 3, "caps_1f": 2, "caps_tall": 4},
    "M": {"folder": "02. M Families", "width_mm": 254.2, "grid_units": 5, "caps_1f": 2, "caps_tall": 4},
    "L": {"folder": "03. L Families", "width_mm": 329.6, "grid_units": 7, "caps_1f": 3, "caps_tall": 6},
    "XL": {"folder": "05. XL Families", "width_mm": 419.0, "grid_units": 9, "caps_1f": 3, "caps_tall": 6},
}

SUSTAINER_FAMILY_FOLDERS = {
    "S": "01. S Families",
    "M": "02. M Families",
    "L": "03. L Families",
    "XL": "04. XL Families",
}

DEPTH_MM = {3: 146.1, 4: 188.1, 5: 230.1, 6: 272.1, 7: 314.1}
HEIGHT_PITCH_MM = {1: 48.0, 2: 96.0, 4: 192.0}
AXLE_ROD_MM = {"S": 248, "M": 338, "L": 414, "XL": 504}

# Grid divider peg-hole capacities (inner holes across width and depth)
DRAWER_WIDTH_DIVIDER_CODE = {
    "S": ("10-S, x3.stl", 10),
    "M": ("18-M, x5.stl", 18),
    "L": ("26-L, x7.stl", 26),
    "XL": ("32-XL.stl", 32),
}
DRAWER_DEPTH_DIVIDER_CODE = {
    3: ("10-S, x3.stl", 10),
    4: ("14, x4.stl", 14),
    5: ("18-M, x5.stl", 18),
    6: ("22, x6.stl", 22),
    7: ("26-L, x7.stl", 26),
}


@dataclass
class PartRequest:
    key: str
    rel_path: str
    name: str
    qty: int
    role: str  # shell | interior | accent | label | tpu
    category: str  # used for print setting overrides
    support_mode: str = "none"  # none | normal | tree | module_tree
    wall_loops: int = 2
    stack_id: str = ""
    stack_name: str = ""
    label_text: str = ""
    auto_split_note: str = ""
    missing: bool = False
    palette: Dict[str, str] = field(default_factory=dict)


def _add_part(
    parts: List[PartRequest],
    archive: ArchiveIndex,
    expected_rel: str,
    name: str,
    qty: int,
    role: str,
    category: str,
    support_mode: str = "none",
    wall_loops: int = 2,
    stack_id: str = "",
    stack_name: str = "",
    label_text: str = "",
    auto_split_note: str = "",
    palette: Optional[Dict[str, str]] = None,
) -> Optional[str]:
    if qty <= 0:
        return None
    resolved = archive.resolve(expected_rel)
    rel = resolved if resolved else expected_rel.replace("\\", "/")
    key = f"{rel}||{role}||{category}||{support_mode}||{label_text}||{stack_id if palette else ''}"
    for p in parts:
        if p.key == key:
            p.qty += qty
            if auto_split_note and auto_split_note not in p.auto_split_note:
                p.auto_split_note = (p.auto_split_note + "; " + auto_split_note).strip("; ")
            return rel
    parts.append(
        PartRequest(
            key=key,
            rel_path=rel,
            name=name,
            qty=qty,
            role=role,
            category=category,
            support_mode=support_mode,
            wall_loops=wall_loops,
            stack_id=stack_id,
            stack_name=stack_name,
            label_text=label_text,
            auto_split_note=auto_split_note,
            missing=(resolved is None),
            palette=dict(palette or {}),
        )
    )
    return rel


def _fits_printer_raw(archive: ArchiveIndex, rel_path: Optional[str], printer: PrinterProfile, margin: float = 5.0) -> bool:
    if not rel_path:
        return False
    m = archive.get_metrics(rel_path)
    cw, cd, cz = m["canonDims"]
    if cz > printer.bed_h + 0.2:
        return False
    if (cw <= printer.bed_w + 0.05 and cd <= printer.bed_d + 0.05) or (cd <= printer.bed_w + 0.05 and cw <= printer.bed_d + 0.05):
        return True
    # Check full 0..180° rotation via hull2d
    import math
    hull = m.get("hull2d") or []
    if not hull:
        return False
    for deg in range(0, 180, 2):
        rad = math.radians(deg)
        c, s = math.cos(rad), math.sin(rad)
        xs = [p[0] * c - p[1] * s for p in hull]
        ys = [p[0] * s + p[1] * c for p in hull]
        w = max(xs) - min(xs)
        d = max(ys) - min(ys)
        if w <= printer.bed_w + 0.05 and d <= printer.bed_d + 0.05:
            return True
    return False


def _divider_height_folder(height_mm: str) -> str:
    if height_mm == "34.5":
        return "34.5MM TALL (full height of 1F drawers)"
    if height_mm == "82.5":
        return "82.5MM TALL (full height of 2F drawers)"
    return "20MM TALL"


def _divider_edge_suffix(height_mm: str) -> str:
    if height_mm == "34.5":
        return "1F"
    if height_mm == "82.5":
        return "2F"
    return "20MM"


def _resolve_divider_file(folder: str, code_num: int) -> str:
    special = {
        10: "10-S, x3.stl",
        14: "14, x4.stl",
        18: "18-M, x5.stl",
        22: "22, x6.stl",
        26: "26-L, x7.stl",
        32: "32-XL.stl",
    }
    fn = special.get(code_num, f"{code_num}.stl")
    return f"01. DRAWERS/07. Universal/Grid Dividers/{folder}/{fn}"


def _expand_drawer_box(
    parts: List[PartRequest],
    archive: ArchiveIndex,
    box_cfg: dict,
    width_fam: str,
    depth: int,
    box_h: int,
    use_upd: bool,
    multi_box: bool,
    stack_id: str,
    stack_name: str,
    palette: Optional[Dict[str, str]],
    hw_counts: dict,
) -> None:
    fam_dir = WIDTH_FAMILIES[width_fam]["folder"]
    h_str = f"{box_h}F"
    hw_counts["m4_14"] += 4 if box_h == 1 else 6

    # 1. Drawer Box
    if width_fam == "XL":
        if depth <= 5:
            _add_part(
                parts, archive,
                f"01. DRAWERS/05. XL Families/XL{depth}/Boxes/XL{depth} Box 1F.stl",
                f"XL{depth} Drawer Box 1F", 1, "interior", "drawer_box",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
            _add_part(
                parts, archive,
                f"01. DRAWERS/05. XL Families/XL{depth}/Boxes/XL{depth} Back Panel.stl",
                f"XL{depth} Box Back Panel", 1, "interior", "drawer_box",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        else:
            for p_idx in (1, 2):
                _add_part(
                    parts, archive,
                    f"01. DRAWERS/05. XL Families/XL{depth}/Boxes/XL{depth} Box 1F Part {p_idx}.stl",
                    f"XL{depth} Drawer Box 1F (Part {p_idx})", 1, "interior", "drawer_box",
                    auto_split_note="XL6/XL7 drawer box comes pre-split in 2 parts",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            _add_part(
                parts, archive,
                "01. DRAWERS/07. Universal/Runners/XL Box Connector Short.stl",
                "XL Box Connector Short", 2, "accent", "connector",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
            _add_part(
                parts, archive,
                "01. DRAWERS/07. Universal/Runners/XL Box Connector Tall.stl",
                "XL Box Connector Tall", 2, "accent", "connector",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
    else:
        suffix = " Upd.stl" if use_upd else ".stl"
        _add_part(
            parts, archive,
            f"01. DRAWERS/{fam_dir}/{width_fam}{depth}/Boxes/{width_fam}{depth} Box {h_str}{suffix}",
            f"{width_fam}{depth} Drawer Box {h_str}", 1, "interior", "drawer_box",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    # 2. Facade + Facade Caps
    if width_fam == "XL":
        facade_path = "01. DRAWERS/05. XL Families/XL Facade 1F.stl"
    else:
        facade_path = f"01. DRAWERS/{fam_dir}/Facades/{width_fam}{h_str} (Turn On Supports).stl"
    _add_part(
        parts, archive, facade_path,
        f"{width_fam}{h_str} Drawer Facade", 1, "shell", "facade",
        support_mode="normal", wall_loops=3,
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    caps_qty = WIDTH_FAMILIES[width_fam]["caps_1f"] if box_h == 1 else WIDTH_FAMILIES[width_fam]["caps_tall"]
    _add_part(
        parts, archive, "01. DRAWERS/07. Universal/Facade Cap.stl",
        "Facade Cap", caps_qty, "shell", "small_part",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 3. Key Lock + Springs
    lock_type = box_cfg.get("lockType", "key")
    if lock_type == "hidden":
        _add_part(
            parts, archive, "01. DRAWERS/07. Universal/Hidden Key (Turn On Supports).stl",
            "Hidden Key Lock", 1, "interior", "lock",
            support_mode="normal", wall_loops=3,
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
        _add_part(
            parts, archive, "01. DRAWERS/07. Universal/Hidden Key Part 2 (Turn on Supports).stl",
            "Hidden Key Lock (Part 2)", 1, "interior", "lock",
            support_mode="normal", wall_loops=3,
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
    else:
        _add_part(
            parts, archive, "01. DRAWERS/07. Universal/Key (Turn On Supports).stl",
            "Drawer Key Lock", 1, "interior", "lock",
            support_mode="normal", wall_loops=3,
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
        _add_part(
            parts, archive, "01. DRAWERS/07. Universal/Key Cap.stl",
            "Key Cap", 1, "shell", "small_part",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    _add_part(
        parts, archive, "01. DRAWERS/07. Universal/Springs.stl",
        "Lock Springs (Pair)", 1, "accent", "mechanics",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 4. Runners + Stoppers
    if width_fam == "XL":
        guide_path = f"01. DRAWERS/07. Universal/Runners/XL Runners/x{depth} Runner Guide XL.stl"
        slide_path = f"01. DRAWERS/07. Universal/Runners/XL Runners/x{depth} Runner Slide XL.stl"
    else:
        guide_path = f"01. DRAWERS/07. Universal/Runners/S-M-L Runners/x{depth} Runner Guide.stl"
        slide_path = f"01. DRAWERS/07. Universal/Runners/S-M-L Runners/x{depth} Runner Slide.stl"
    _add_part(
        parts, archive, guide_path,
        f"x{depth} Runner Guide" + (" XL" if width_fam == "XL" else ""), 2, "shell", "runner",
        wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, slide_path,
        f"x{depth} Runner Slide" + (" XL" if width_fam == "XL" else ""), 2, "interior", "runner",
        wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, "01. DRAWERS/07. Universal/Runners/Runner Stopper.stl",
        "Runner Stopper", 2, "accent", "small_part",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 5. Geared Rails (recommended if multi-box or explicitly requested)
    if multi_box or box_cfg.get("gearedRails", False):
        _add_part(
            parts, archive, f"01. DRAWERS/07. Universal/Geared Rails/{width_fam} Rails.stl",
            f"{width_fam} Geared Rails (Pair)", 1, "accent", "mechanics",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    # 6. Label
    if box_cfg.get("labelEnabled", True):
        l_text = (box_cfg.get("labelText") or "").strip()
        _add_part(
            parts, archive, "01. DRAWERS/07. Universal/Label.stl",
            f"Drawer Label ({l_text})" if l_text else "Drawer Label", 1, "label", "label",
            label_text=l_text, stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    # 7. Interior (Gridfinity Baseplate OR Grid Dividers)
    interior = box_cfg.get("interior", "gridfinity")
    if interior == "gridfinity":
        handles = int(box_cfg.get("baseplateHandles", 0))
        if width_fam == "XL" and depth >= 6:
            for p_idx in (1, 2):
                _add_part(
                    parts, archive,
                    f"01. DRAWERS/05. XL Families/XL{depth}/Gridfinity Baseplate/XL{depth} Baseplate Part {p_idx}.stl",
                    f"XL{depth} Gridfinity Baseplate (Part {p_idx})", 1, "shell", "baseplate",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
        else:
            bp_name = f"{width_fam}{depth} Baseplate.stl"
            if width_fam == "S" and handles == 1:
                bp_name = f"{width_fam}{depth} Baseplate_With 1 Handle.stl"
            elif width_fam in ("S", "M") and handles >= 2:
                bp_name = f"{width_fam}{depth} Baseplate_With 2 Handles.stl"
            _add_part(
                parts, archive,
                f"01. DRAWERS/{fam_dir}/{width_fam}{depth}/Gridfinity Baseplate/{bp_name}",
                f"{width_fam}{depth} Gridfinity Baseplate", 1, "shell", "baseplate",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
    elif interior == "dividers":
        div_cfg = box_cfg.get("dividers") or {}
        h_mm = str(div_cfg.get("heightMm", "34.5" if box_h == 1 else "82.5"))
        if box_h == 1 and h_mm == "82.5":
            h_mm = "34.5"
        folder = _divider_height_folder(h_mm)
        edge_sfx = _divider_edge_suffix(h_mm)

        full_w_count = int(div_cfg.get("fullWidthCount", 1))
        full_d_count = int(div_cfg.get("fullDepthCount", 0))
        custom_divs: List[dict] = div_cfg.get("customPieces") or []

        total_pins = 0
        straight_edges = 0
        rounded_edges = 0

        if custom_divs:
            for piece in custom_divs:
                code = int(piece.get("code", 10))
                qty = int(piece.get("qty", 1))
                seal = piece.get("edge", "none")
                _add_part(
                    parts, archive, _resolve_divider_file(folder, code),
                    f"Grid Divider {code} ({h_mm}mm)", qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
                total_pins += qty * 2
                if seal == "straight":
                    straight_edges += qty * 2
                elif seal == "rounded":
                    rounded_edges += qty * 2
        else:
            if full_w_count > 0:
                w_fn, _ = DRAWER_WIDTH_DIVIDER_CODE[width_fam]
                _add_part(
                    parts, archive, f"01. DRAWERS/07. Universal/Grid Dividers/{folder}/{w_fn}",
                    f"Width Grid Divider {width_fam} ({h_mm}mm)", full_w_count, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
                straight_edges += full_w_count * 2
                total_pins += full_w_count * 2
            if full_d_count > 0:
                d_fn, _ = DRAWER_DEPTH_DIVIDER_CODE[depth]
                _add_part(
                    parts, archive, f"01. DRAWERS/07. Universal/Grid Dividers/{folder}/{d_fn}",
                    f"Depth Grid Divider x{depth} ({h_mm}mm)", full_d_count, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
                rounded_edges += full_d_count * 2
                total_pins += full_d_count * 2

        if straight_edges > 0:
            _add_part(
                parts, archive, f"01. DRAWERS/07. Universal/Grid Dividers/{folder}/Straight Edge Piece {edge_sfx}.stl",
                f"Divider Straight Edge ({edge_sfx})", straight_edges, "accent", "divider",
                support_mode="normal", stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        if rounded_edges > 0:
            _add_part(
                parts, archive, f"01. DRAWERS/07. Universal/Grid Dividers/{folder}/Rounded Edge Piece {edge_sfx}.stl",
                f"Divider Rounded Edge ({edge_sfx})", rounded_edges, "accent", "divider",
                support_mode="normal", stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        if total_pins > 0:
            pin_file = "grid divider pin_loose.stl" if div_cfg.get("pinFit") == "loose" else "grid divider pin_tight.stl"
            _add_part(
                parts, archive, f"01. DRAWERS/07. Universal/Grid Dividers/{pin_file}",
                "Grid Divider Pin", total_pins, "accent", "small_part",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        if div_cfg.get("boltCover", False):
            _add_part(
                parts, archive, "01. DRAWERS/07. Universal/Grid Dividers/Box Coverfor bolts.stl",
                "Drawer Bolt Cover", 1, "interior", "divider",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )


def _expand_sustainer_unit(
    parts: List[PartRequest],
    archive: ArchiveIndex,
    printer: PrinterProfile,
    mod: dict,
    width_fam: str,
    depth: int,
    height_f: int,
    auto_split: bool,
    stack_id: str,
    stack_name: str,
    palette: Optional[Dict[str, str]],
    hw_counts: dict,
) -> None:
    fam_dir = SUSTAINER_FAMILY_FOLDERS[width_fam]
    h_str = f"{height_f}F"
    if width_fam == "XL":
        h_str = "1F"
        height_f = 1

    hw_counts["m4_10"] += 8
    hw_counts["m4_14"] += 16
    hw_counts["m4_20"] += 7

    # 1. Shell
    interior_style = mod.get("sustainerType", "flat")  # flat | gridfinity | dividers | sealed
    if width_fam in ("L", "XL"):
        variant_word = "Dividers" if interior_style == "dividers" else ("Sealed" if interior_style == "sealed" else "Flat")
        shell_rel = f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Modules/{width_fam}{depth} {h_str} {variant_word} Module.stl"
    elif width_fam == "M":
        if height_f == 1:
            shell_rel = f"02. SUSTAINERS/02. M Families/M{depth}/Modules/M{depth} 1F Module_Sustainer.stl"
        else:
            shell_rel = f"02. SUSTAINERS/02. M Families/M{depth}/Modules/M{depth} {h_str} Module .stl"
    else:
        shell_rel = f"02. SUSTAINERS/01. S Families/S{depth}/Modules/S{depth} {h_str} Module.stl"

    _add_part(
        parts, archive, shell_rel,
        f"{width_fam}{depth} {h_str} Sustainer Body", 1, "shell", "module_shell",
        support_mode="module_tree", stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 2. Lid / Roof (auto-split for x6/x7 when whole exceeds bed)
    if depth <= 5:
        roof_rel = f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Roofs/{width_fam}{depth} Roof.stl"
        _add_part(
            parts, archive, roof_rel,
            f"{width_fam}{depth} Sustainer Lid", 1, "shell", "roof",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
    else:
        whole_rel = archive.resolve(f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Roofs/{width_fam}{depth} Roof Whole.stl")
        use_split = False
        if auto_split and whole_rel and not _fits_printer_raw(archive, whole_rel, printer):
            use_split = True
        if use_split:
            for p_idx in (1, 2):
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Roofs/{width_fam}{depth} Roof Part {p_idx}.stl",
                    f"{width_fam}{depth} Sustainer Lid (Part {p_idx})", 1, "shell", "roof",
                    auto_split_note=f"Auto-split for {printer.name} bed",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            _add_part(
                parts, archive,
                f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Roofs/Connector For Split Roof.stl",
                "Split Roof Connector", 2, "accent", "connector",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        else:
            _add_part(
                parts, archive,
                f"02. SUSTAINERS/{fam_dir}/{width_fam}{depth}/Roofs/{width_fam}{depth} Roof Whole.stl",
                f"{width_fam}{depth} Sustainer Lid", 1, "shell", "roof",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )

    # 3. Facade
    if width_fam == "S":
        facade_rel = f"02. SUSTAINERS/01. S Families/Facades/S{h_str} Facade.stl"
    elif width_fam == "M":
        facade_rel = f"02. SUSTAINERS/02. M Families/Facades/M{h_str} Facade" + ("_Sustainer.stl" if height_f >= 2 else ".stl")
    elif width_fam == "L":
        facade_rel = f"02. SUSTAINERS/03. L Families/Facades/L{h_str} Facade.stl"
    else:
        facade_rel = "02. SUSTAINERS/04. XL Families/XL1F Facade.stl"
    _add_part(
        parts, archive, facade_rel,
        f"{width_fam}{h_str} Sustainer Facade", 1, "shell", "facade",
        support_mode="normal", wall_loops=3,
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 4. Hinges & Rods
    if width_fam in ("S", "M"):
        top_hinge = f"02. SUSTAINERS/05. Universal/Hinges/{width_fam} Hinge Top.stl"
        bot_hinge = f"02. SUSTAINERS/05. Universal/Hinges/S-M {'1F' if height_f == 1 else '2-4F'} Hinge.stl"
        rod_file = "02. SUSTAINERS/05. Universal/Rods/S-M Rods.stl"
    else:
        top_hinge = "02. SUSTAINERS/05. Universal/Hinges/L-XL Hinge Top.stl"
        bot_hinge = "02. SUSTAINERS/05. Universal/Hinges/L-XL 1F Hinge.stl" if height_f == 1 else "02. SUSTAINERS/05. Universal/Hinges/L 2-4F Hinge.stl"
        rod_file = "02. SUSTAINERS/05. Universal/Rods/L-XL Rods.stl"

    _add_part(
        parts, archive, top_hinge, f"{width_fam} Top Hinge", 2, "interior", "hinge_lock",
        support_mode="tree", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, bot_hinge, f"{width_fam}{h_str} Bottom Hinge", 2, "interior", "hinge_lock",
        support_mode="tree", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, rod_file, "Sustainer Hinge Rods (Pair)", 1, "accent", "mechanics",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 5. Sustainer Locks (2 sets per Sustainer)
    _add_part(
        parts, archive, "02. SUSTAINERS/05. Universal/Locks/LOCK HOLDER.stl",
        "Sustainer Lock Holder", 2, "interior", "hinge_lock",
        support_mode="tree", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, "02. SUSTAINERS/05. Universal/Locks/LOCK INNER PART.stl",
        "Sustainer Lock Inner", 2, "interior", "hinge_lock",
        support_mode="tree", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    outer_lock = "LOCK OUTER PART 1F.stl" if height_f == 1 else "LOCK OUTER PART 2-4F.stl"
    _add_part(
        parts, archive, f"02. SUSTAINERS/05. Universal/Locks/{outer_lock}",
        f"Sustainer Lock Outer ({h_str})", 2, "interior", "hinge_lock",
        support_mode="tree", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, "02. SUSTAINERS/05. Universal/Locks/1 SET OF PINS FOR 1 LOCK.stl",
        "Sustainer Lock Pins (Set)", 2, "accent", "small_part",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )

    # 6. Bottom Stack Latches + Label
    _add_part(
        parts, archive, "01. DRAWERS/07. Universal/Latch.stl",
        "Stack Latch", 2, "accent", "mechanics",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    if mod.get("labelEnabled", True):
        l_text = (mod.get("labelText") or "").strip()
        _add_part(
            parts, archive, "02. SUSTAINERS/05. Universal/Label for Sustainers.stl",
            f"Sustainer Label ({l_text})" if l_text else "Sustainer Label", 1, "label", "label",
            label_text=l_text, stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    # 7. Interior Baseplate or Dividers
    if interior_style == "gridfinity":
        bp_folder = {"S": "01. S", "M": "02. M", "L": "03. L", "XL": "04. XL"}[width_fam]
        if width_fam == "XL":
            if depth >= 6:
                for p_idx in (1, 2):
                    _add_part(
                        parts, archive,
                        f"02. SUSTAINERS/05. Universal/Baseplates/04. XL/XL{depth} Part {p_idx}  Gridfinity Baseplate.stl",
                        f"Sustainer XL{depth} Baseplate (Part {p_idx})", 1, "shell", "baseplate",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
            else:
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/05. Universal/Baseplates/04. XL/XL{depth}  Gridfinity Baseplate.stl",
                    f"Sustainer XL{depth} Baseplate", 1, "shell", "baseplate",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
        else:
            _add_part(
                parts, archive,
                f"02. SUSTAINERS/05. Universal/Baseplates/{bp_folder}/{width_fam}{depth} Baseplate.stl",
                f"Sustainer {width_fam}{depth} Baseplate", 1, "shell", "baseplate",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
    elif interior_style in ("dividers", "sealed"):
        s_div = mod.get("sustainerDividers") or {}
        d_qty = int(s_div.get("depthCount", 1))
        w_qty = int(s_div.get("widthCount", 1 if interior_style == "dividers" else 0))
        seal_qty = int(s_div.get("sealCount", 2 if interior_style == "sealed" else 0))
        if width_fam in ("S", "M"):
            qty = max(1, d_qty + w_qty)
            _add_part(
                parts, archive,
                f"02. SUSTAINERS/05. Universal/Dividers/{width_fam} Dividers/{width_fam}{h_str} Divider.stl",
                f"Sustainer {width_fam}{h_str} Divider", qty, "interior", "divider",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        elif width_fam == "L":
            if d_qty > 0:
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/05. Universal/Dividers/L Depth Dividers/L{depth}-{h_str} Depth Divider.stl",
                    f"Sustainer L{depth}-{h_str} Depth Divider", d_qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            if w_qty > 0:
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/05. Universal/Dividers/L Width Dividers/L-{h_str} Width Divider.stl",
                    f"Sustainer L-{h_str} Width Divider", w_qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            if seal_qty > 0:
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/05. Universal/Dividers/L Seal Dividers/L-{h_str} Seal Divider.stl",
                    f"Sustainer L-{h_str} Seal Divider", seal_qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
        else:  # XL
            if d_qty > 0:
                _add_part(
                    parts, archive,
                    f"02. SUSTAINERS/05. Universal/Dividers/XL Depth Dividers/XL{depth} Depth Divider.stl",
                    f"Sustainer XL{depth} Depth Divider", d_qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            if w_qty > 0:
                _add_part(
                    parts, archive,
                    "02. SUSTAINERS/05. Universal/Dividers/XL Width Divider.stl",
                    "Sustainer XL Width Divider", w_qty, "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            if seal_qty > 0:
                _add_part(
                    parts, archive,
                    "02. SUSTAINERS/05. Universal/Dividers/XL Seal Divider (Center).stl",
                    "Sustainer XL Seal Divider (Center)", max(1, seal_qty // 2), "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
                _add_part(
                    parts, archive,
                    "02. SUSTAINERS/05. Universal/Dividers/XL Seal Divider (Sides).stl",
                    "Sustainer XL Seal Divider (Sides)", max(1, seal_qty), "interior", "divider",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )


def _expand_drawer_module(
    parts: List[PartRequest],
    archive: ArchiveIndex,
    mod: dict,
    shell_fam: str,
    depth: int,
    height_f: int,
    use_upd: bool,
    manual_supports: bool,
    stack_id: str,
    stack_name: str,
    palette: Optional[Dict[str, str]],
    hw_counts: dict,
) -> None:
    h_str = f"{height_f}F"
    if shell_fam == "XL":
        h_str = "1F"
        height_f = 1

    # Shell
    if shell_fam == "L2":
        shell_rel = f"01. DRAWERS/04. L² Families/L{depth}²/L{depth}² Module {h_str}.stl"
        _add_part(
            parts, archive,
            f"01. DRAWERS/07. Universal/L² Accessories/x{depth} Accessory 1st.stl",
            f"L² x{depth} Accessory 1st", 1, "interior", "connector",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
        _add_part(
            parts, archive,
            f"01. DRAWERS/07. Universal/L² Accessories/x{depth} Accessory 2nd.stl",
            f"L² x{depth} Accessory 2nd", 1, "interior", "connector",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
    elif shell_fam == "XL2":
        shell_rel = f"01. DRAWERS/06. XL² Families/XL{depth}²/XL{depth}² Module 1F.stl"
        _add_part(
            parts, archive,
            f"01. DRAWERS/07. Universal/L² Accessories/x{depth} Accessory 1st.stl",
            f"XL² x{depth} Accessory 1st", 1, "interior", "connector",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
        _add_part(
            parts, archive,
            f"01. DRAWERS/07. Universal/L² Accessories/x{depth} Accessory 2nd.stl",
            f"XL² x{depth} Accessory 2nd", 1, "interior", "connector",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )
    else:
        fam_dir = WIDTH_FAMILIES[shell_fam]["folder"]
        shell_rel = f"01. DRAWERS/{fam_dir}/{shell_fam}{depth}/Modules/{shell_fam}{depth} Module {h_str}.stl"

    _add_part(
        parts, archive, shell_rel,
        f"{shell_fam}{depth} Module {h_str}", 1, "shell", "module_shell",
        support_mode="module_tree", stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    _add_part(
        parts, archive, "01. DRAWERS/07. Universal/Latch.stl",
        "Stack Latch", 2, "accent", "mechanics",
        stack_id=stack_id, stack_name=stack_name, palette=palette,
    )
    if manual_supports:
        _add_part(
            parts, archive, f"01. DRAWERS/07. Universal/Manual Supports/x{depth}.stl",
            f"Manual Support x{depth}", 2, "shell", "support_helper",
            stack_id=stack_id, stack_name=stack_name, palette=palette,
        )

    # Sub-boxes
    if shell_fam == "L2":
        bays = [("S", mod.get("boxesLeft") or mod.get("boxes") or [{"height": height_f}]),
                ("S", mod.get("boxesRight") or [{"height": height_f}])]
    elif shell_fam == "XL2":
        bays = [("M", mod.get("boxesLeft") or mod.get("boxes") or [{"height": 1}]),
                ("S", mod.get("boxesRight") or [{"height": 1}])]
    else:
        bays = [(shell_fam, mod.get("boxes") or [{"height": height_f}])]

    for bay_w, box_list in bays:
        multi = len(box_list) > 1
        for b in box_list:
            bh = int(b.get("height", 1))
            if shell_fam in ("XL", "XL2"):
                bh = 1
            _expand_drawer_box(
                parts, archive, b, bay_w, depth, bh, use_upd, multi,
                stack_id, stack_name, palette, hw_counts,
            )


def expand_project_to_parts(
    project: dict,
    archive: ArchiveIndex,
    printer: PrinterProfile,
    pack_options: Optional[dict] = None,
) -> dict:
    """Expand an entire Vault project (stacks + extraParts) into parts, hardware BOM, warnings, and assembly steps."""
    pack_options = pack_options or {}
    auto_split = bool(pack_options.get("autoSplit", True))

    parts: List[PartRequest] = []
    warnings: List[dict] = []
    hw_counts = {
        "m4_10": 0,
        "m4_14": 0,
        "m4_20": 0,
        "m4_25": 0,
        "m4_40": 0,
        "m4_60": 0,
        "m4_80": 0,
        "m6_30": 0,
        "m6_35": 0,
        "m6_50": 0,
        "m6_90": 0,
        "heat_insert_m6": 0,
        "bearing_6205zz": 0,
        "scsaw_stopper": 0,
        "casters_m8": 0,
        "axle_rods": [],
        "trolley_rods": [],
    }

    flags = {
        "hasDrawers": False,
        "hasSustainers": False,
        "hasDividers": False,
        "hasWheels": False,
        "hasCasters": False,
        "hasBackbone": False,
        "hasStationaryHandle": False,
        "hasPulloutHandle": False,
        "hasWallMount": False,
        "hasUnderTable": False,
        "hasTopHandle": False,
        "hasLabels": False,
        "drawerCount": 0,
        "sustainerCount": 0,
    }

    stack_summaries = []
    jig_added = False

    for s_idx, stack in enumerate(project.get("stacks", [])):
        stack_id = stack.get("id", f"stack-{s_idx+1}")
        stack_name = stack.get("name", f"Stack {s_idx+1}")
        w_fam = stack.get("widthFamily", "L")
        if w_fam not in WIDTH_FAMILIES:
            w_fam = "L"
        depth = max(3, min(7, int(stack.get("depth", 4))))
        use_upd = bool(stack.get("useUpdatedBoxes", True))
        manual_supports = bool(stack.get("manualSupports", False))
        palette = stack.get("paletteOverride") or None
        layers = stack.get("layers", [])

        total_f = 0
        layer_heights: List[int] = []
        has_sustainer_below_top = False

        for l_idx, layer in enumerate(layers):
            lh = int(layer.get("height", 1))
            if w_fam == "XL":
                lh = 1
            total_f += lh
            layer_heights.append(lh)
            layout = layer.get("layout", "whole")
            is_top_layer = (l_idx == len(layers) - 1)

            if layout == "l2" and w_fam == "L":
                flags["hasDrawers"] = True
                flags["drawerCount"] += len(layer.get("boxesLeft") or [1]) + len(layer.get("boxesRight") or [1])
                _expand_drawer_module(
                    parts, archive, layer, "L2", depth, lh, use_upd, manual_supports,
                    stack_id, stack_name, palette, hw_counts,
                )
            elif layout == "xl2" and w_fam == "XL":
                flags["hasDrawers"] = True
                flags["drawerCount"] += len(layer.get("boxesLeft") or [1]) + len(layer.get("boxesRight") or [1])
                _expand_drawer_module(
                    parts, archive, layer, "XL2", depth, 1, use_upd, manual_supports,
                    stack_id, stack_name, palette, hw_counts,
                )
            elif layout == "split" and w_fam in ("L", "XL"):
                left_w = "S"
                right_w = "S" if w_fam == "L" else "M"
                for col_w, col_key in ((left_w, "leftModules"), (right_w, "rightModules")):
                    col_mods = layer.get(col_key) or [{"kind": "drawer", "height": lh, "boxes": [{"height": lh}]}]
                    for m_idx, cmod in enumerate(col_mods):
                        ch = int(cmod.get("height", 1))
                        if cmod.get("kind") == "sustainer":
                            flags["hasSustainers"] = True
                            flags["sustainerCount"] += 1
                            if not is_top_layer or m_idx < len(col_mods) - 1:
                                has_sustainer_below_top = True
                            _expand_sustainer_unit(
                                parts, archive, printer, cmod, col_w, depth, ch, auto_split,
                                stack_id, stack_name, palette, hw_counts,
                            )
                        else:
                            flags["hasDrawers"] = True
                            flags["drawerCount"] += len(cmod.get("boxes") or [1])
                            _expand_drawer_module(
                                parts, archive, cmod, col_w, depth, ch, use_upd, manual_supports,
                                stack_id, stack_name, palette, hw_counts,
                            )
            else:
                # Whole unit
                if layer.get("kind") == "sustainer":
                    flags["hasSustainers"] = True
                    flags["sustainerCount"] += 1
                    if not is_top_layer:
                        has_sustainer_below_top = True
                    _expand_sustainer_unit(
                        parts, archive, printer, layer, w_fam, depth, lh, auto_split,
                        stack_id, stack_name, palette, hw_counts,
                    )
                else:
                    flags["hasDrawers"] = True
                    flags["drawerCount"] += len(layer.get("boxes") or [1])
                    _expand_drawer_module(
                        parts, archive, layer, w_fam, depth, lh, use_upd, manual_supports,
                        stack_id, stack_name, palette, hw_counts,
                    )

        if has_sustainer_below_top:
            warnings.append({
                "severity": "warn",
                "stackId": stack_id,
                "message": f"{stack_name}: A Sustainer is stacked beneath another module — you must unlatch upper modules to open its lid.",
            })

        # Roof (top of stack)
        roof_type = stack.get("roof", "grid")
        fam_dir = WIDTH_FAMILIES[w_fam]["folder"]
        roof_map = {
            "grid": "Grid Roof",
            "table": "Table Roof",
            "bowl": "Bowl Roof",
            "under_table": "Under Table Mount Roof",
        }
        if roof_type in roof_map:
            if roof_type == "under_table":
                flags["hasUnderTable"] = True
            _add_part(
                parts, archive,
                f"01. DRAWERS/{fam_dir}/{w_fam}{depth}/Roofs/{w_fam}{depth} {roof_map[roof_type]}.stl",
                f"{w_fam}{depth} {roof_map[roof_type]}", 1, "shell", "roof",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
        elif roof_type == "heavyweight" and w_fam in ("L", "XL"):
            if w_fam == "XL":
                whole_hw = archive.resolve(f"01. DRAWERS/05. XL Families/XL{depth}/Roofs/XL{depth} Heawyweight Roof.stl")
                cut_hw = f"01. DRAWERS/05. XL Families/XL{depth}/Roofs/XL{depth} Heawyweight Roof (Cut to fit on a plate).stl"
                if auto_split and whole_hw and not _fits_printer_raw(archive, whole_hw, printer):
                    _add_part(
                        parts, archive, cut_hw,
                        f"XL{depth} Heavyweight Roof (Cut)", 1, "shell", "roof",
                        auto_split_note=f"Swapped to pre-cut version for {printer.name}",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                else:
                    _add_part(
                        parts, archive, whole_hw or cut_hw,
                        f"XL{depth} Heavyweight Roof", 1, "shell", "roof",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
            else:
                _add_part(
                    parts, archive,
                    f"01. DRAWERS/03. L Families/L{depth}/Roofs/L{depth} Heawyweight Roof.stl",
                    f"L{depth} Heavyweight Roof", 1, "shell", "roof",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            _add_part(
                parts, archive, "01. DRAWERS/07. Universal/Heawyweight Roof Handle.stl",
                "Heavyweight Roof Handle", 1, "interior", "roof",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )
            _add_part(
                parts, archive, "01. DRAWERS/07. Universal/Heawyweight Roof Insert.stl",
                "Heavyweight Roof Insert", 1, "accent", "roof",
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )

        # Top Carry Handle (Gridfinity Roof only)
        top_handle = stack.get("topHandle", "none")
        if top_handle in ("standard", "taller") and roof_type == "grid":
            flags["hasTopHandle"] = True
            hw_counts["m6_50"] += 2
            th_file = "Top Handle Taller (Turn On Supports).stl" if top_handle == "taller" else "Top Handle (Turn On Supports).stl"
            _add_part(
                parts, archive, f"01. DRAWERS/07. Universal/{th_file}",
                "Top Carry Handle" + (" (Taller)" if top_handle == "taller" else ""), 1, "interior", "handle",
                support_mode="tree", wall_loops=3,
                stack_id=stack_id, stack_name=stack_name, palette=palette,
            )

        # Base / Wheels / Casters (incompatible with under-table mount or wall mount)
        wall_mount_active = bool(stack.get("wallMount", False)) and not stack.get("backbone", False) and roof_type != "under_table"
        base_mode = stack.get("base", "none")
        if roof_type == "under_table" or wall_mount_active:
            base_mode = "none"
        if base_mode in ("wheels", "casters"):
            if depth <= 5:
                _add_part(
                    parts, archive, f"03. MODIFICATIONS/Base/{w_fam}/{w_fam}{depth} Base.stl",
                    f"{w_fam}{depth} Mod Base", 1, "shell", "mod_base",
                    stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            else:
                whole_base = archive.resolve(f"03. MODIFICATIONS/Base/{w_fam}/{w_fam}{depth} Base Whole.stl")
                use_split_base = auto_split and whole_base and not _fits_printer_raw(archive, whole_base, printer)
                if use_split_base:
                    for p_idx in (1, 2):
                        _add_part(
                            parts, archive,
                            f"03. MODIFICATIONS/Base/{w_fam}/{w_fam}{depth} Base Part {p_idx}.stl",
                            f"{w_fam}{depth} Mod Base (Part {p_idx})", 1, "shell", "mod_base",
                            auto_split_note=f"Auto-split for {printer.name} bed",
                            stack_id=stack_id, stack_name=stack_name, palette=palette,
                        )
                    _add_part(
                        parts, archive, "03. MODIFICATIONS/Base/Base Connector.stl",
                        "Base Connector", 2, "accent", "connector",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                else:
                    _add_part(
                        parts, archive, f"03. MODIFICATIONS/Base/{w_fam}/{w_fam}{depth} Base Whole.stl",
                        f"{w_fam}{depth} Mod Base", 1, "shell", "mod_base",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )

            if base_mode == "wheels":
                flags["hasWheels"] = True
                hw_counts["m4_25"] += 12
                hw_counts["m6_90"] += 2
                hw_counts["bearing_6205zz"] += 2
                hw_counts["scsaw_stopper"] += 2
                hw_counts["axle_rods"].append({"stack": stack_name, "family": w_fam, "lengthMm": AXLE_ROD_MM[w_fam]})
                _add_part(parts, archive, "03. MODIFICATIONS/Wheels/Tyre (TPU).stl", "Wheel Tyre (TPU)", 2, "tpu", "tpu_tyre", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Wheels/Disk.stl", "Wheel Disk", 2, "interior", "wheel", support_mode="normal", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Wheels/Cover.stl", "Wheel Cover", 2, "shell", "wheel", support_mode="normal", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Wheels/Bushing.stl", "Wheel Axle Bushing", 2, "interior", "wheel", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette)
                if not jig_added:
                    _add_part(parts, archive, "03. MODIFICATIONS/Wheels/Jig.stl", "Bushing Depth Jig", 1, "accent", "small_part", stack_id=stack_id, stack_name=stack_name, palette=palette)
                    jig_added = True
                _add_part(parts, archive, f"03. MODIFICATIONS/Feet/{w_fam} Feet.stl", f"{w_fam} Rolling Front Foot", 1, "interior", "mod_base", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette)
            else:
                flags["hasCasters"] = True
                hw_counts["casters_m8"] += 4

        # Rear Backbone / Pegboard / Handles
        if stack.get("backbone", False):
            flags["hasBackbone"] = True
            if layer_heights and (layer_heights[0] != 2 or layer_heights[-1] != 2):
                warnings.append({
                    "severity": "info",
                    "stackId": stack_id,
                    "message": f"{stack_name}: USSA manual recommends 2F modules directly after Base and before Roof when using a Backbone.",
                })
            # Add backbone plates matched to each layer height (or Universal)
            for lh in layer_heights:
                if lh in (1, 2) and (w_fam != "XL" or lh == 1):
                    _add_part(
                        parts, archive, f"03. MODIFICATIONS/Backbone/{w_fam}{lh}F Backbone.stl",
                        f"{w_fam}{lh}F Backbone", 1, "interior", "backbone",
                        wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                    _add_part(
                        parts, archive, f"03. MODIFICATIONS/Backbone/Connector for Modules {lh}F.stl",
                        f"Backbone Connector {lh}F", 1, "accent", "connector",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                    hw_counts["m4_80"] += 4
                else:
                    # 4F uses two 2F Universal backbones
                    _add_part(
                        parts, archive, "03. MODIFICATIONS/Backbone/Universal 2F Backbone.stl",
                        "Universal 2F Backbone", 2, "interior", "backbone",
                        wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                    _add_part(
                        parts, archive, "03. MODIFICATIONS/Backbone/Connector for Modules 2F.stl",
                        "Backbone Connector 2F", 2, "accent", "connector",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                    hw_counts["m4_80"] += 8

            pegboard = stack.get("pegboard", "none")  # none | skadis | ussa
            if pegboard in ("skadis", "ussa") and layer_heights:
                pb_dir = "IKEA Skadis Pegboard" if pegboard == "skadis" else "USSA Pegboard"
                for lh in layer_heights:
                    pb_h = "1F" if (lh == 1 or w_fam == "XL") else "2F"
                    pb_qty = 2 if (lh == 4 and w_fam != "XL") else 1
                    _add_part(
                        parts, archive, f"03. MODIFICATIONS/Pegboard Attachment/{pb_dir}/{w_fam}{pb_h}.stl",
                        f"{'Skadis' if pegboard == 'skadis' else 'USSA'} Pegboard {w_fam}{pb_h}", pb_qty, "shell", "backbone",
                        stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                    hw_counts["m4_40"] += 4 * pb_qty

            bb_handle = stack.get("backboneHandle", "none")
            if bb_handle == "stationary":
                flags["hasStationaryHandle"] = True
                hw_counts["m4_60"] += 8
                _add_part(
                    parts, archive, f"03. MODIFICATIONS/Stationary Handle/{w_fam} Stationary Handle.stl",
                    f"{w_fam} Stationary Handle", 1, "shell", "handle",
                    wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
            elif bb_handle == "pullout" and roof_type != "under_table":
                flags["hasPulloutHandle"] = True
                hw_counts["m6_30"] += 4
                hw_counts["m6_35"] += 2
                hw_counts["heat_insert_m6"] += 2
                rod_len = round(total_f * 48.0 + (75 if base_mode != "none" else 35))
                hw_counts["trolley_rods"].append({"stack": stack_name, "lengthMm": rod_len})

                if w_fam in ("L", "XL"):
                    _add_part(
                        parts, archive, f"03. MODIFICATIONS/Pull-out Handle/{w_fam} Pull-out Handle (With Heat Inserts).stl",
                        f"{w_fam} Pull-out Handle", 1, "interior", "handle",
                        wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                    )
                else:
                    for p_idx in (1, 2):
                        _add_part(
                            parts, archive, f"03. MODIFICATIONS/Pull-out Handle/{w_fam} Pull-out Handle Part {p_idx}.stl",
                            f"{w_fam} Pull-out Handle (Part {p_idx})", 1, "interior", "handle",
                            wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                        )
                _add_part(parts, archive, "03. MODIFICATIONS/Pull-out Handle/Pull-Out Handle Front Cover.stl", "Pull-out Handle Front Cover", 1, "shell", "handle", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Pull-out Handle/Pull-Out Handle Top Covers.stl", "Pull-out Handle Top Covers", 1, "shell", "handle", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, f"03. MODIFICATIONS/Backbone/{w_fam} Pull-out Handle Lock.stl", f"{w_fam} Pull-out Handle Lock", 1, "interior", "handle", wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette)
                if w_fam == "S":
                    _add_part(parts, archive, "03. MODIFICATIONS/Backbone/S Pull-out Handle Lock Part 2.stl", "S Pull-out Handle Lock Part 2", 1, "interior", "handle", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Backbone/Handle Lock Knob Part 1.stl", "Handle Lock Knob Part 1", 2, "shell", "small_part", stack_id=stack_id, stack_name=stack_name, palette=palette)
                _add_part(parts, archive, "03. MODIFICATIONS/Backbone/Handle Lock Knob Part 2.stl", "Handle Lock Knob Part 2", 2, "interior", "small_part", stack_id=stack_id, stack_name=stack_name, palette=palette)

        # Wall Mounts (incompatible with under-table mount or backbone)
        if wall_mount_active and layer_heights:
            flags["hasWallMount"] = True
            has_tall = any(h >= 2 for h in layer_heights)
            if not has_tall:
                warnings.append({
                    "severity": "info",
                    "stackId": stack_id,
                    "message": f"{stack_name}: Wall mount with 1F-only modules cannot be used as a drilling template (USSA manual p.57).",
                })
            second_part_qty = 0
            for lh in layer_heights:
                mh = "1F" if w_fam == "XL" else f"{lh}F"
                _add_part(
                    parts, archive, f"03. MODIFICATIONS/Wall Mounts/{w_fam}{mh} Wall Mount.stl",
                    f"{w_fam}{mh} Wall Mount", 1, "shell", "wall_mount",
                    wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
                )
                second_part_qty += 2 if mh == "4F" else 1
            _add_part(
                parts, archive, "03. MODIFICATIONS/Wall Mounts/Wall Mount Second Part.stl",
                "Wall Mount Second Part", second_part_qty, "interior", "wall_mount",
                wall_loops=3, stack_id=stack_id, stack_name=stack_name, palette=palette,
            )

        stack_h_mm = round(total_f * 48.0 + (22.0 if roof_type != "none" else 9.0) + (55.0 if base_mode == "wheels" else (45.0 if base_mode == "casters" else 0.0)), 1)
        stack_summaries.append({
            "stackId": stack_id,
            "name": stack_name,
            "widthMm": WIDTH_FAMILIES[w_fam]["width_mm"],
            "depthMm": DEPTH_MM[depth],
            "heightMm": stack_h_mm,
            "floors": total_f,
        })

    # Extra / spare user-picked archive STLs
    for extra in project.get("extraParts", []):
        rel_path = extra.get("relPath", "")
        if not rel_path:
            continue
        _add_part(
            parts, archive, rel_path,
            extra.get("name") or rel_path.split("/")[-1].replace(".stl", ""),
            max(1, int(extra.get("qty", 1))),
            extra.get("role", "shell"),
            "extra",
            support_mode=extra.get("supportMode", "none"),
            label_text=extra.get("labelText", ""),
        )

    for p in parts:
        if p.category == "divider":
            flags["hasDividers"] = True
        if p.role == "label":
            flags["hasLabels"] = True

    # Build Hardware Shopping List
    hardware: List[dict] = []
    hw_defs = [
        ("m4_10", "M4 × 10 mm machine screws", "Bolts", "Sustainer bottom hinges (8 per sustainer)"),
        ("m4_14", "M4 × 14 mm machine screws", "Bolts", "Drawer facades & Sustainer locks/top hinges"),
        ("m4_20", "M4 × 20 mm machine screws", "Bolts", "Sustainer facade mounting (7 per sustainer)"),
        ("m4_25", "M4 × 25 mm machine screws", "Bolts", "Wheel covers (6 per wheel)"),
        ("m4_40", "M4 × 40 mm machine screws", "Bolts", "Pegboard attachments (4 per pegboard)"),
        ("m4_60", "M4 × 60 mm machine screws", "Bolts", "Stationary handle (8 per handle)"),
        ("m4_80", "M4 × 60–100 mm machine screws", "Bolts", "Backbone reinforcement (4 per segment)"),
        ("m6_30", "M6 × 30 mm flat-head bolts", "Bolts", "Pull-out handle clamp (4 per handle)"),
        ("m6_35", "M6 × 35 mm hex bolts", "Bolts", "Pull-out handle lock knobs (2 per handle)"),
        ("m6_50", "M6 × 50 mm bolts", "Bolts", "Top carry handle (2 per handle)"),
        ("m6_90", "M6 × 90 mm bolts", "Bolts", "Rolling base front feet (2 per base)"),
        ("heat_insert_m6", "M6 × 8 × 8 mm brass heat-set inserts", "Hardware", "Pull-out handle & lock knobs"),
        ("bearing_6205zz", "6205ZZ ball bearings (25×52×15 mm)", "Wheels & Casters", "2 per wheeled rolling base"),
        ("scsaw_stopper", "SCSAW shaft collar stoppers (16×35×10 mm)", "Wheels & Casters", "2 per wheeled rolling base"),
        ("casters_m8", "M8 threaded swivel casters", "Wheels & Casters", "4 per caster base"),
    ]
    for key, label, grp, note in hw_defs:
        q = hw_counts[key]
        if q > 0:
            hardware.append({"id": key, "name": label, "category": grp, "qty": q, "note": note})
    for idx, rod in enumerate(hw_counts["axle_rods"]):
        hardware.append({
            "id": f"axle-{idx}",
            "name": f"M16 steel/aluminum rod — cut to {rod['lengthMm']} mm",
            "category": "M16 Rods",
            "qty": 1,
            "note": f"Wheel axle for {rod['stack']} ({rod['family']} base)",
        })
    for idx, rod in enumerate(hw_counts["trolley_rods"]):
        hardware.append({
            "id": f"trolley-{idx}",
            "name": f"M16 steel/aluminum rod — cut to {rod['lengthMm']} mm",
            "category": "M16 Rods",
            "qty": 2,
            "note": f"Pull-out trolley handle rails for {rod['stack']}",
        })

    # Dynamic Build-Aware Assembly Guide sections
    assembly_steps = build_assembly_guide(flags)

    return {
        "parts": parts,
        "hardware": hardware,
        "warnings": warnings,
        "stackSummaries": stack_summaries,
        "assemblySteps": assembly_steps,
        "flags": flags,
    }


def build_assembly_guide(flags: dict) -> List[dict]:
    steps: List[dict] = []
    if flags["hasDrawers"]:
        steps.append({
            "id": "drawers",
            "title": f"Assemble {flags['drawerCount']} Drawer Module(s)",
            "manualPages": [24, 25, 26, 27, 28, 29, 30, 31],
            "tasks": [
                "Insert Key Lock into Facade in open orientation and tap Key Cap into place.",
                "Press Springs flat-side-up into Facade channels.",
                "Snap off manual supports from Drawer Box front cutout (if present).",
                "Optional: insert Geared Rails (recommended for multi-box 2F/4F modules).",
                "Slide Runner Slides into Drawer Box sides, attach Facade with M4 × 14mm bolts, slide Label & Facade Caps.",
                "Clip Runner Guides on, slide assembled box into Module Shell, press Runner Stoppers into sides, snap orange Latch on bottom.",
            ],
        })
    if flags["hasSustainers"]:
        steps.append({
            "id": "sustainers",
            "title": f"Assemble {flags['sustainerCount']} Sustainer Case(s)",
            "manualPages": [32, 33, 34, 35, 36, 37, 38],
            "tasks": [
                "Assemble each front Lock: pin Lock Inner Part to Lock Holder (small pins), then pin Lock Outer Part (big pins) with 'UP' facing up.",
                "Bolt both Locks onto Sustainer Facade using M4 × 14mm bolts.",
                "Bolt Top Hinges to Lid/Roof (M4 × 14mm) and Bottom Hinges to Body (M4 × 10mm), join with Hinge Rods.",
                "Attach Facade to Body with M4 × 20mm bolts, slide in Sustainer Label, remove manual support bridges, drop in dividers.",
            ],
        })
    if flags["hasDividers"]:
        steps.append({
            "id": "dividers",
            "title": "Install Grid Dividers",
            "manualPages": [16, 17, 18, 19],
            "tasks": [
                "Seat full-span dividers into the perforated drawer floor holes.",
                "Lock junctions and outer walls using Grid Divider Pins and Straight/Rounded Edge Pieces for a gap-free seal.",
            ],
        })
    if flags["hasWheels"]:
        steps.append({
            "id": "wheels",
            "title": "Assemble Rolling Base & Wheels",
            "manualPages": [39, 40, 41, 42, 43, 44],
            "tasks": [
                "Slide M16 Axle Rod through Base; use Bushing Depth Jig to leave 10 mm rod overhang past each Bushing.",
                "Seat Disks, press 6205ZZ bearings onto bushings, lock with SCSAW shaft stoppers.",
                "Slide TPU Tyres onto Disks, bolt Covers with 6 × M4 × 25mm screws per wheel, bolt Front Foot with 2 × M6 × 90mm bolts.",
            ],
        })
    if flags["hasCasters"]:
        steps.append({
            "id": "casters",
            "title": "Mount Swivel Casters",
            "manualPages": [55],
            "tasks": [
                "Flip Base upside down and thread 4 × M8 swivel casters into the corner bosses.",
            ],
        })
    if flags["hasBackbone"] or flags["hasStationaryHandle"] or flags["hasPulloutHandle"]:
        steps.append({
            "id": "backbone",
            "title": "Attach Backbone, Pegboards & Handles",
            "manualPages": [45, 46, 47, 48, 49, 50, 51, 52, 53],
            "tasks": [
                "Recommended: start and finish stack with 2F modules when using a Backbone.",
                "Mark and drill the 3 pre-marked alignment spots on Backbones with a 4 mm bit, then bolt modules & Base together (M4 × 60–100mm).",
                "For Pull-out Handle: press M6×8×8 heat inserts into handle & knobs, slide twin M16 vertical rods through Backbone channels, tighten Lock Knobs (M6 × 35mm).",
                "Bolt IKEA Skadis or USSA Pegboards onto rear Backbone faces with M4 × 40mm screws.",
            ],
        })
    if flags["hasWallMount"]:
        steps.append({
            "id": "wall_mount",
            "title": "Wall Mount Installation",
            "manualPages": [56, 57, 58, 59, 60, 61, 62, 63, 64],
            "tasks": [
                "Use a 2F/4F Wall Mount temporarily on the stack to mark alignment lines on the wall.",
                "Attach Wall Mount Second Part cleats to wall studs/anchors, bolt Wall Mounts to modules, hang tower onto cleats.",
            ],
        })
    if flags["hasUnderTable"]:
        steps.append({
            "id": "under_table",
            "title": "Under-Table Desk Mount",
            "manualPages": [65, 66, 67],
            "tasks": [
                "Screw Under Table Mount Roof directly into underside of desk (wood screws or threaded inserts).",
                "Slide Vault modules up into the roof dovetails and lock with bottom Latches.",
            ],
        })
    return steps
