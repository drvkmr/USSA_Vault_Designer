"""2D MaxRects-BSSF multi-plate auto-nester with optimal Z-rotation and exclusion-zone support."""

from __future__ import annotations
import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from archive_index import ArchiveIndex, rotated_hull_bbox
from printers import PrinterProfile
from vault_rules import PartRequest


@dataclass
class Rect:
    x: float
    y: float
    w: float
    d: float


def _rects_intersect(a: Rect, b: Rect, eps: float = 1e-4) -> bool:
    return not (
        a.x + a.w <= b.x + eps
        or b.x + b.w <= a.x + eps
        or a.y + a.d <= b.y + eps
        or b.y + b.d <= a.y + eps
    )


def _subtract_rect(free: List[Rect], cut: Rect) -> List[Rect]:
    """Split every free rect that intersects `cut` (MaxRects split)."""
    out: List[Rect] = []
    for r in free:
        if not _rects_intersect(r, cut):
            out.append(r)
            continue
        if cut.x > r.x + 1e-4:
            out.append(Rect(r.x, r.y, cut.x - r.x, r.d))
        if cut.x + cut.w < r.x + r.w - 1e-4:
            out.append(Rect(cut.x + cut.w, r.y, (r.x + r.w) - (cut.x + cut.w), r.d))
        if cut.y > r.y + 1e-4:
            out.append(Rect(r.x, r.y, r.w, cut.y - r.y))
        if cut.y + cut.d < r.y + r.d - 1e-4:
            out.append(Rect(r.x, cut.y + cut.d, r.w, (r.y + r.d) - (cut.y + cut.d)))
    return _prune_contained(out)


def _prune_contained(rects: List[Rect]) -> List[Rect]:
    kept: List[Rect] = []
    for i, a in enumerate(rects):
        if a.w <= 0.1 or a.d <= 0.1:
            continue
        contained = False
        for j, b in enumerate(rects):
            if i != j and b.x <= a.x + 1e-4 and b.y <= a.y + 1e-4 and b.x + b.w >= a.x + a.w - 1e-4 and b.y + b.d >= a.y + a.d - 1e-4:
                contained = True
                break
        if not contained:
            kept.append(a)
    return kept


CATEGORY_ORDER: Dict[str, int] = {
    "module_shell": 0,
    "roof": 1,
    "base": 1,
    "backbone": 1,
    "wall_mount": 1,
    "facade": 2,
    "drawer_box": 3,
    "baseplate": 4,
    "divider": 4,
    "runner": 5,
    "handle": 5,
    "lock": 6,
    "hinge_lock": 6,
    "mechanics": 7,
    "small_part": 7,
    "tpu": 8,
    "label": 9,
}

ROLE_ORDER: Dict[str, int] = {
    "shell": 0,
    "interior": 1,
    "accent": 2,
    "tpu": 3,
    "label": 4,
}

CATEGORY_DISPLAY: Dict[str, str] = {
    "module_shell": "Modules",
    "facade": "Facades",
    "roof": "Roofs",
    "base": "Bases",
    "backbone": "Backbone",
    "wall_mount": "Wall Mounts",
    "drawer_box": "Drawer Boxes",
    "baseplate": "Baseplates",
    "divider": "Dividers",
    "runner": "Runners",
    "handle": "Handles",
    "lock": "Key Locks",
    "hinge_lock": "Hinges & Locks",
    "mechanics": "Mechanics",
    "small_part": "Hardware Parts",
    "tpu": "TPU Tires",
    "label": "Labels",
}


class MaxRectsBin:
    def __init__(
        self,
        bed_w: float,
        bed_d: float,
        margin: float,
        spacing: float,
        exclude_areas: List[List[float]],
    ) -> None:
        self.bed_w = bed_w
        self.bed_d = bed_d
        self.margin = margin
        self.spacing = spacing
        self.exclude_rects: List[Rect] = []
        free = [Rect(margin, margin, max(1.0, bed_w - 2 * margin), max(1.0, bed_d - 2 * margin))]
        for ex in exclude_areas:
            if len(ex) == 4:
                ex1, ey1, ex2, ey2 = ex
                er = Rect(ex1 - 2.0, ey1 - 2.0, (ex2 - ex1) + 4.0, (ey2 - ey1) + 4.0)
                self.exclude_rects.append(er)
                free = _subtract_rect(free, er)
        self.free_rects = free
        self.placed: List[dict] = []
        self.used_max_x = 0.0
        self.used_max_y = 0.0
        self.rel_orient: Dict[str, bool] = {}

    def try_place(
        self,
        w: float,
        d: float,
        allow_90: bool = True,
        preferred_rot90: Optional[bool] = None,
        rel_path: str = "",
    ) -> Optional[Tuple[float, float, float, float, bool]]:
        """Return (x, y, pw, pd, rotated90) using compact orientation-consistent packing, or None."""
        if preferred_rot90 is None and rel_path and rel_path in self.rel_orient:
            preferred_rot90 = self.rel_orient[rel_path]

        best_score: Optional[Tuple[int, float, float, float, float]] = None
        best_res = None

        orientations = [(w, d, False)]
        if allow_90 and abs(w - d) > 0.2:
            orientations.append((d, w, True))

        for ow, od, rot90 in orientations:
            orient_penalty = 0 if (preferred_rot90 is None or rot90 == preferred_rot90) else 1
            for fr in self.free_rects:
                if ow <= fr.w + 1e-4 and od <= fr.d + 1e-4:
                    new_mx = max(self.used_max_x, fr.x + ow)
                    new_my = max(self.used_max_y, fr.y + od)
                    compact_cost = round(max(new_mx, new_my) * 0.5 + (new_mx + new_my), 1)
                    short_side = round(min(fr.w - ow, fr.d - od), 1)
                    score = (orient_penalty, compact_cost, round(fr.y, 1), round(fr.x, 1), short_side)
                    if best_score is None or score < best_score:
                        best_score = score
                        best_res = (fr.x, fr.y, ow, od, rot90)

        if not best_res:
            return None

        px, py, ow, od, rot90 = best_res
        # Cut 4-sided spaced bounding rectangle so parts placed from any direction respect spacing
        cut = Rect(px - self.spacing, py - self.spacing, ow + 2.0 * self.spacing, od + 2.0 * self.spacing)
        self.free_rects = _subtract_rect(self.free_rects, cut)
        self.used_max_x = max(self.used_max_x, px + ow)
        self.used_max_y = max(self.used_max_y, py + od)
        if rel_path:
            self.rel_orient.setdefault(rel_path, rot90)
        return px, py, ow, od, rot90

    def center_cluster(self) -> None:
        if not self.placed:
            return
        eff_margin = 0.0 if any(it.get("tightFit") for it in self.placed) else self.margin
        min_x = min(it["x"] for it in self.placed)
        min_y = min(it["y"] for it in self.placed)
        max_x = max(it["x"] + it["w"] for it in self.placed)
        max_y = max(it["y"] + it["d"] for it in self.placed)
        cw = max_x - min_x
        cd = max_y - min_y
        target_x = (self.bed_w - cw) * 0.5
        target_y = (self.bed_d - cd) * 0.5
        dx = max(eff_margin - min_x, min((self.bed_w - eff_margin) - max_x, target_x - min_x))
        dy = max(eff_margin - min_y, min((self.bed_d - eff_margin) - max_y, target_y - min_y))

        # Ensure shift does not cross any exclusion rect
        for it in self.placed:
            shifted = Rect(it["x"] + dx, it["y"] + dy, it["w"], it["d"])
            for ex in self.exclude_rects:
                if _rects_intersect(shifted, ex):
                    return
        for it in self.placed:
            it["x"] = round(it["x"] + dx, 2)
            it["y"] = round(it["y"] + dy, 2)


def find_best_orientation(
    metrics: dict,
    bed_w: float,
    bed_d: float,
    bed_h: float,
    margin: float,
    prefer_horizontal: bool = False,
) -> dict:
    """Choose best Z-rotation angle (axis-aligned preferred, else full 0..180° + tight-fit scan)."""
    theta0 = float(metrics.get("thetaAlignDeg", 0.0))
    cw, cd, cz = metrics["canonDims"]
    hull = metrics.get("hull2d") or []
    avail_w = max(1.0, bed_w - 2 * margin)
    avail_d = max(1.0, bed_d - 2 * margin)
    fits_z = cz <= bed_h + 0.2

    # Candidate 1 & 2: canonical 0 deg and +90 deg within safe margin
    cands = []
    for extra in (0.0, 90.0):
        ang = theta0 + extra
        w, d = (cw, cd) if extra == 0.0 else (cd, cw)
        if w <= avail_w + 0.05 and d <= avail_d + 0.05:
            cands.append((ang, w, d))

    if cands:
        if prefer_horizontal:
            cands.sort(key=lambda c: (0 if c[1] >= c[2] else 1, 0 if abs(c[0]) < 0.05 else 1))
        else:
            cands.sort(key=lambda c: (0 if abs(c[0]) < 0.05 else 1, c[2]))
        ang, w, d = cands[0]
        return {
            "angleDeg": round(ang, 2),
            "w": round(w, 2),
            "d": round(d, 2),
            "z": round(cz, 2),
            "fitsXY": True,
            "fitsZ": fits_z,
            "diagonal": False,
            "tightFit": False,
        }

    # Candidate 3: scan 0..179 deg on hull2d (handles diagonal L / XL parts on rectangular or square beds)
    best_margin_fit = None
    best_tight_fit = None
    best_overflow = float("inf")
    best_any = (theta0, cw, cd)
    if hull:
        hull_pts = [(float(p[0]), float(p[1])) for p in hull]
        # Check canonical + 0..179 deg
        test_angles = [theta0, theta0 + 90.0] + [float(deg) for deg in range(0, 180)]
        for ang in test_angles:
            w, d = rotated_hull_bbox(hull_pts, ang)
            if w <= avail_w + 0.05 and d <= avail_d + 0.05:
                clearance = min(avail_w - w, avail_d - d)
                is_axis = abs(ang % 90.0) < 0.2
                score = (1 if is_axis else 0, clearance)
                if best_margin_fit is None or score > best_margin_fit[0]:
                    best_margin_fit = (score, ang, w, d)
            elif w <= bed_w + 0.05 and d <= bed_d + 0.05:
                clearance = min(bed_w - w, bed_d - d)
                is_axis = abs(ang % 90.0) < 0.2
                score = (1 if is_axis else 0, clearance)
                if best_tight_fit is None or score > best_tight_fit[0]:
                    best_tight_fit = (score, ang, w, d)

            ov = max(0.0, w - bed_w) + max(0.0, d - bed_d)
            if ov < best_overflow:
                best_overflow = ov
                best_any = (ang, w, d)

    if best_margin_fit is not None:
        _, ang, w, d = best_margin_fit
        return {
            "angleDeg": round(ang % 360.0, 2),
            "w": round(w, 2),
            "d": round(d, 2),
            "z": round(cz, 2),
            "fitsXY": True,
            "fitsZ": fits_z,
            "diagonal": abs(ang % 90.0) > 1.0,
            "tightFit": False,
        }

    if best_tight_fit is not None:
        _, ang, w, d = best_tight_fit
        return {
            "angleDeg": round(ang % 360.0, 2),
            "w": round(w, 2),
            "d": round(d, 2),
            "z": round(cz, 2),
            "fitsXY": True,
            "fitsZ": fits_z,
            "diagonal": abs(ang % 90.0) > 1.0,
            "tightFit": True,
        }

    ang, w, d = best_any
    return {
        "angleDeg": round(ang % 360.0, 2),
        "w": round(w, 2),
        "d": round(d, 2),
        "z": round(cz, 2),
        "fitsXY": False,
        "fitsZ": fits_z,
        "diagonal": abs(ang % 90.0) > 1.0,
        "tightFit": False,
    }


def _rotate_hull_to_origin(hull2d: List[List[float]], angle_deg: float) -> Tuple[List[List[float]], float, float]:
    if not hull2d:
        return [], 0.0, 0.0
    rad = math.radians(angle_deg)
    c, s = math.cos(rad), math.sin(rad)
    pts = [(p[0] * c - p[1] * s, p[0] * s + p[1] * c) for p in hull2d]
    mnx = min(p[0] for p in pts)
    mny = min(p[1] for p in pts)
    mxx = max(p[0] for p in pts)
    mxy = max(p[1] for p in pts)
    norm = [[round(p[0] - mnx, 2), round(p[1] - mny, 2)] for p in pts]
    return norm, round(mxx - mnx, 2), round(mxy - mny, 2)


def _estimate_part_minutes(grams: float, support_mode: str, role: str) -> float:
    """Estimate realistic Bambu high-speed print minutes for load balancing across printers."""
    base_per_g = 0.65  # ~92 g/h standard 0.2mm PLA
    factor = 1.0
    if role == "tpu":
        factor = 1.55
    elif support_mode in ("tree", "module_tree"):
        factor = 1.24
    elif support_mode == "normal":
        factor = 1.16
    return round(max(1.5, grams * base_per_g * factor), 1)


def _pack_printer_groups(
    pr: PrinterProfile,
    groups: Dict[Tuple[int, str], dict],
    margin: float,
    spacing: float,
) -> List[dict]:
    """Pack a single printer's grouped instances into oriented & ordered plates."""
    raw_plates: List[dict] = []

    def group_sort_key(item):
        (sl, knd), _ = item
        kind_order = {"supports": 0, "standard": 1, "labels": 2, "tpu": 3}.get(knd, 4)
        return (sl, kind_order)

    for (slot, kind), grp in sorted(groups.items(), key=group_sort_key):
        instances = sorted(
            grp["instances"],
            key=lambda it: (
                CATEGORY_ORDER.get(it["category"], 7),
                -max(it["w"], it["d"]),
                -(it["w"] * it["d"]),
                it["relPath"],
            ),
        )

        bins: List[MaxRectsBin] = []
        group_rel_orient: Dict[str, bool] = {}

        for inst in instances:
            if not inst["fits"]:
                ob = MaxRectsBin(pr.bed_w, pr.bed_d, margin, spacing, pr.bed_exclude_area)
                ox = round((pr.bed_w - inst["w"]) * 0.5, 2)
                oy = round((pr.bed_d - inst["d"]) * 0.5, 2)
                hnorm, _, _ = _rotate_hull_to_origin(inst["hull2d"], inst["angleDeg"])
                ob.placed.append({
                    **{k: v for k, v in inst.items() if k != "hull2d"},
                    "x": ox,
                    "y": oy,
                    "hull2d": hnorm,
                    "oversized": True,
                })
                bins.append(ob)
                continue

            is_label = inst["role"] == "label"
            allow_90 = (not inst.get("tightFit")) and (not is_label)
            pref_rot = group_rel_orient.get(inst["relPath"])

            placed = False
            for b in bins:
                res = b.try_place(
                    inst["w"],
                    inst["d"],
                    allow_90=allow_90,
                    preferred_rot90=pref_rot,
                    rel_path=inst["relPath"],
                )
                if res is None and is_label:
                    res = b.try_place(
                        inst["w"],
                        inst["d"],
                        allow_90=True,
                        preferred_rot90=pref_rot,
                        rel_path=inst["relPath"],
                    )
                if res is not None:
                    px, py, pw, pd, rot90 = res
                    group_rel_orient.setdefault(inst["relPath"], rot90)
                    final_angle = round((inst["angleDeg"] + (90.0 if rot90 else 0.0)) % 360.0, 2)
                    hnorm, rw, rd = _rotate_hull_to_origin(inst["hull2d"], final_angle)
                    b.placed.append({
                        **{k: v for k, v in inst.items() if k != "hull2d"},
                        "x": round(px, 2),
                        "y": round(py, 2),
                        "w": rw if rw > 0 else pw,
                        "d": rd if rd > 0 else pd,
                        "angleDeg": final_angle,
                        "hull2d": hnorm,
                        "oversized": False,
                    })
                    placed = True
                    break

            if not placed:
                eff_m = 0.0 if inst.get("tightFit") else margin
                eff_ex = [] if inst.get("tightFit") else pr.bed_exclude_area
                nb = MaxRectsBin(pr.bed_w, pr.bed_d, eff_m, spacing, eff_ex)
                res = nb.try_place(
                    inst["w"],
                    inst["d"],
                    allow_90=allow_90,
                    preferred_rot90=pref_rot,
                    rel_path=inst["relPath"],
                )
                if res is None and (is_label or inst.get("tightFit")):
                    nb_open = MaxRectsBin(pr.bed_w, pr.bed_d, 0.0, spacing, [])
                    res = nb_open.try_place(
                        inst["w"],
                        inst["d"],
                        allow_90=True,
                        preferred_rot90=pref_rot,
                        rel_path=inst["relPath"],
                    )
                    nb = nb_open
                if res is not None:
                    px, py, pw, pd, rot90 = res
                    group_rel_orient.setdefault(inst["relPath"], rot90)
                    final_angle = round((inst["angleDeg"] + (90.0 if rot90 else 0.0)) % 360.0, 2)
                    hnorm, rw, rd = _rotate_hull_to_origin(inst["hull2d"], final_angle)
                    nb.placed.append({
                        **{k: v for k, v in inst.items() if k != "hull2d"},
                        "x": round(px, 2),
                        "y": round(py, 2),
                        "w": rw if rw > 0 else pw,
                        "d": rd if rd > 0 else pd,
                        "angleDeg": final_angle,
                        "hull2d": hnorm,
                        "oversized": False,
                    })
                bins.append(nb)

        for b in bins:
            if not any(it.get("oversized") for it in b.placed):
                b.center_cluster()

            has_supports = any(it["supportMode"] != "none" for it in b.placed)
            parts_min = sum(float(it.get("estimatedMinutes", 2.0)) for it in b.placed)
            raw_plates.append({
                "printerId": pr.id,
                "printerName": pr.name,
                "printerShortName": pr.short_name,
                "bedW": pr.bed_w,
                "bedD": pr.bed_d,
                "bedH": pr.bed_h,
                "bedExcludeArea": pr.bed_exclude_area,
                "slot": slot,
                "kind": kind,
                "colorHex": grp["colorHex"],
                "filamentType": grp["filamentType"],
                "filamentName": grp["filamentName"],
                "hasSupports": has_supports,
                "hasOversized": any(it.get("oversized") for it in b.placed),
                "estimatedGrams": round(sum(it["grams"] for it in b.placed), 1),
                "estimatedMinutes": round(6.0 + parts_min, 1),
                "partCount": len(b.placed),
                "items": b.placed,
            })

    def plate_sort_key(pl: dict) -> Tuple[int, int, int, float]:
        items = pl["items"]
        min_cat = min((CATEGORY_ORDER.get(it["category"], 7) for it in items), default=9)
        role_rank = ROLE_ORDER.get(items[0]["role"], 5) if items else 5
        lbl_last = 1 if pl["kind"] == "labels" else 0
        return (min_cat, role_rank, lbl_last, -pl["estimatedGrams"])

    return sorted(raw_plates, key=plate_sort_key)


def pack_parts_onto_plates(
    parts: List[PartRequest],
    archive: ArchiveIndex,
    printer: PrinterProfile,
    palette: dict,
    pack_options: Optional[dict] = None,
    printers: Optional[List[PrinterProfile]] = None,
) -> dict:
    """Measure all resolved STLs lazily, balance across 1+ printers, and nest onto exact beds."""
    opts = pack_options or {}
    margin = float(opts.get("marginMm", 5.0))
    spacing = float(opts.get("spacingMm", 5.0))
    isolate_supports = bool(opts.get("isolateSupportPlates", True))
    separate_labels = bool(opts.get("separateLabelsPlate", True))
    printer_pins: Dict[str, str] = dict(opts.get("printerPins") or {})

    fleet: List[PrinterProfile] = list(printers) if printers else [printer]
    is_multi = len(fleet) > 1

    valid_parts = [p for p in parts if not p.missing]
    archive.warm_metrics([p.rel_path for p in valid_parts])

    # Build ordered AMS filament slot table (TPU always placed last)
    role_to_color_key = {
        "shell": ("shell", "PLA", "Shell"),
        "interior": ("interior", "PLA", "Interior"),
        "accent": ("accent", "PLA", "Accent"),
        "label": ("label", "PLA", "Label"),
        "tpu": ("tpu", "TPU", "TPU Tyre"),
    }

    filaments: List[dict] = []
    slot_lookup: Dict[Tuple[str, str], int] = {}

    def ensure_filament(hex_color: str, f_type: str, label: str) -> int:
        c_up = hex_color.upper()
        key = (c_up, f_type)
        if key in slot_lookup:
            return slot_lookup[key]
        slot = len(filaments) + 1
        filaments.append({
            "slot": slot,
            "colorHex": c_up,
            "type": f_type,
            "name": label,
            "grams": 0.0,
        })
        slot_lookup[key] = slot
        return slot

    for role in ("shell", "interior", "accent", "label"):
        ck, ft, nm = role_to_color_key[role]
        ensure_filament(palette.get(ck, "#D4D6D3"), ft, nm)
    ensure_filament(palette.get("labelText", "#1F1F1F"), "PLA", "Label Text")
    for p in valid_parts:
        if p.palette and p.role != "tpu":
            ck, ft, nm = role_to_color_key.get(p.role, ("shell", "PLA", "Custom"))
            col = p.palette.get(ck) or palette.get(ck, "#D4D6D3")
            ensure_filament(col, ft, f"{p.stack_name} {nm}")
            if p.role == "label" and p.label_text:
                lt_col = p.palette.get("labelText") or palette.get("labelText", "#1F1F1F")
                ensure_filament(lt_col, "PLA", f"{p.stack_name} Text")

    has_tpu = any(p.role == "tpu" for p in valid_parts)
    if has_tpu:
        ensure_filament(palette.get("tpu", "#1F1F1F"), "TPU", "TPU 95A")

    # Evaluate every part across all printers in the fleet
    oversized_parts: List[dict] = []
    bom_rows: List[dict] = []
    evaluated_reqs: List[dict] = []

    largest_printer = max(fleet, key=lambda pr: pr.bed_w * pr.bed_d)

    for p in parts:
        if p.missing:
            bom_rows.append({
                "key": p.key,
                "relPath": p.rel_path,
                "name": p.name,
                "qty": p.qty,
                "role": p.role,
                "category": p.category,
                "supportMode": p.support_mode,
                "wallLoops": p.wall_loops,
                "labelText": p.label_text,
                "autoSplitNote": p.auto_split_note,
                "missing": True,
                "dims": None,
                "gramsEach": 0.0,
                "fitsPrinter": False,
                "colorHex": palette.get(p.role, "#D4D6D3"),
                "stackName": p.stack_name,
            })
            continue

        m = archive.get_metrics(p.rel_path)
        orients_by_pid: Dict[str, dict] = {}
        compat_printers: List[PrinterProfile] = []
        for pr in fleet:
            o = find_best_orientation(
                m, pr.bed_w, pr.bed_d, pr.bed_h, margin,
                prefer_horizontal=(p.role == "label"),
            )
            orients_by_pid[pr.id] = o
            if o["fitsXY"] and o["fitsZ"]:
                compat_printers.append(pr)

        fits_any = len(compat_printers) > 0
        rep_pr = compat_printers[0] if compat_printers else largest_printer
        rep_orient = orients_by_pid[rep_pr.id]

        ck, ft, nm = role_to_color_key.get(p.role, ("shell", "PLA", "Shell"))
        part_pal = p.palette or palette
        col_hex = part_pal.get(ck) or palette.get(ck, "#D4D6D3")
        slot = ensure_filament(col_hex, ft, nm)

        label_text_slot = None
        if p.role == "label" and p.label_text:
            lt_hex = part_pal.get("labelText") or palette.get("labelText", "#1F1F1F")
            label_text_slot = ensure_filament(lt_hex, "PLA", "Label Text")

        grams_each = round(float(m.get("volumeCm3", 0.0)) * 1.24 * 0.48, 1)
        filaments[slot - 1]["grams"] = round(filaments[slot - 1]["grams"] + grams_each * p.qty, 1)
        est_min_each = _estimate_part_minutes(grams_each, p.support_mode, p.role)

        bom_rows.append({
            "key": p.key,
            "relPath": p.rel_path,
            "name": p.name,
            "qty": p.qty,
            "role": p.role,
            "category": p.category,
            "supportMode": p.support_mode,
            "wallLoops": p.wall_loops,
            "labelText": p.label_text,
            "autoSplitNote": p.auto_split_note,
            "missing": False,
            "dims": [rep_orient["w"], rep_orient["d"], rep_orient["z"]],
            "gramsEach": grams_each,
            "fitsPrinter": fits_any,
            "compatiblePrinterIds": [c.id for c in compat_printers],
            "colorHex": col_hex.upper(),
            "stackName": p.stack_name,
        })

        if not fits_any:
            oversized_parts.append({
                "name": p.name,
                "relPath": p.rel_path,
                "qty": p.qty,
                "dims": [rep_orient["w"], rep_orient["d"], rep_orient["z"]],
                "bed": [rep_pr.bed_w, rep_pr.bed_d, rep_pr.bed_h],
                "overflowX": round(max(0.0, rep_orient["w"] - (rep_pr.bed_w - 2 * margin)), 1),
                "overflowY": round(max(0.0, rep_orient["d"] - (rep_pr.bed_d - 2 * margin)), 1),
                "overflowZ": round(max(0.0, rep_orient["z"] - rep_pr.bed_h), 1),
            })

        if p.role == "tpu":
            kind = "tpu"
        elif separate_labels and p.role == "label":
            kind = "labels"
        elif isolate_supports and p.support_mode != "none":
            kind = "supports"
        else:
            kind = "standard"

        evaluated_reqs.append({
            "part": p,
            "metrics": m,
            "orientsByPid": orients_by_pid,
            "compatPrinters": compat_printers if compat_printers else [largest_printer],
            "fitsAny": fits_any,
            "slot": slot,
            "kind": kind,
            "colHex": col_hex.upper(),
            "ft": ft,
            "fName": filaments[slot - 1]["name"],
            "gramsEach": grams_each,
            "estMinEach": est_min_each,
            "labelTextSlot": label_text_slot,
        })

    # Smart Multi-Printer Workload Balancer
    printer_groups: Dict[str, Dict[Tuple[int, str], dict]] = {pr.id: {} for pr in fleet}
    printer_load_min: Dict[str, float] = {pr.id: 0.0 for pr in fleet}
    printer_slot_kinds: Dict[str, set] = {pr.id: set() for pr in fleet}

    def assign_units(pr: PrinterProfile, req: dict, count: int, pinned_manually: bool = False) -> None:
        p: PartRequest = req["part"]
        gkey = (req["slot"], req["kind"])
        if gkey not in printer_groups[pr.id]:
            printer_groups[pr.id][gkey] = {
                "slot": req["slot"],
                "kind": req["kind"],
                "colorHex": req["colHex"],
                "filamentType": req["ft"],
                "filamentName": req["fName"],
                "instances": [],
            }
        orient = req["orientsByPid"][pr.id]
        compat_ids = [c.id for c in req["compatPrinters"]] if req["fitsAny"] else []
        for _ in range(count):
            printer_groups[pr.id][gkey]["instances"].append({
                "relPath": p.rel_path,
                "name": p.name,
                "role": p.role,
                "category": p.category,
                "supportMode": p.support_mode,
                "wallLoops": p.wall_loops,
                "slot": req["slot"],
                "colorHex": req["colHex"],
                "labelText": p.label_text,
                "labelTextSlot": req["labelTextSlot"],
                "w": orient["w"],
                "d": orient["d"],
                "z": orient["z"],
                "angleDeg": orient["angleDeg"],
                "diagonal": orient["diagonal"],
                "tightFit": orient.get("tightFit", False),
                "fits": req["fitsAny"],
                "grams": req["gramsEach"],
                "estimatedMinutes": req["estMinEach"],
                "compatiblePrinterIds": compat_ids,
                "pinnedManually": pinned_manually,
                "hull2d": req["metrics"].get("hull2d") or [],
            })
        printer_load_min[pr.id] += req["estMinEach"] * count
        printer_slot_kinds[pr.id].add(gkey)

    flex_reqs: List[dict] = []
    for req in evaluated_reqs:
        p = req["part"]
        compat = req["compatPrinters"]
        compat_map = {c.id: c for c in compat}
        pin_target = printer_pins.get(p.rel_path) or printer_pins.get(p.key)
        if pin_target and pin_target in compat_map:
            assign_units(compat_map[pin_target], req, p.qty, pinned_manually=True)
        elif len(compat) == 1 or not is_multi:
            assign_units(compat[0], req, p.qty, pinned_manually=False)
        else:
            flex_reqs.append(req)

    # Sort flexible batches by (total minutes desc, category priority) so large batches balance first
    flex_reqs.sort(
        key=lambda r: (
            -(r["estMinEach"] * r["part"].qty),
            CATEGORY_ORDER.get(r["part"].category, 7),
            r["part"].rel_path,
        )
    )

    for req in flex_reqs:
        p = req["part"]
        compat = req["compatPrinters"]
        gkey = (req["slot"], req["kind"])
        total_min = req["estMinEach"] * p.qty

        def choose_best_printer(affinity_bonus: float) -> PrinterProfile:
            return min(
                compat,
                key=lambda c: (
                    printer_load_min[c.id] - (affinity_bonus if gkey in printer_slot_kinds[c.id] else 0.0),
                    -(c.bed_w * c.bed_d),
                    c.id,
                ),
            )

        # Split larger homogeneous batches across printers when it balances total print time;
        # keep small accessory/label batches grouped onto the lightest-loaded compatible printer.
        if p.qty >= 2 and total_min >= 75.0:
            for _ in range(p.qty):
                target_pr = choose_best_printer(affinity_bonus=8.0)
                assign_units(target_pr, req, 1)
        else:
            target_pr = choose_best_printer(affinity_bonus=18.0)
            assign_units(target_pr, req, p.qty)

    # Pack each printer's parts onto plates matching its exact build bed dimensions
    plates: List[dict] = []
    per_printer_stats: List[dict] = []
    global_idx = 1

    for pr in fleet:
        pr_raw_plates = _pack_printer_groups(pr, printer_groups[pr.id], margin, spacing)
        pr_grams = round(sum(pl["estimatedGrams"] for pl in pr_raw_plates), 1)
        pr_mins = round(sum(pl["estimatedMinutes"] for pl in pr_raw_plates), 1)
        pr_parts = sum(pl["partCount"] for pl in pr_raw_plates)

        for local_idx, pl in enumerate(pr_raw_plates, start=1):
            items = pl["items"]
            kind = pl["kind"]
            suffix = ""
            if kind == "supports":
                suffix = " - Supports"
            elif kind == "labels":
                suffix = " - Labels"
            elif kind == "tpu":
                suffix = " - TPU"

            seen_cats: List[str] = []
            for it in sorted(items, key=lambda x: CATEGORY_ORDER.get(x["category"], 7)):
                lbl = CATEGORY_DISPLAY.get(it["category"], "Parts")
                if lbl not in seen_cats:
                    seen_cats.append(lbl)
            cat_str = " & ".join(seen_cats[:2]) if seen_cats else pl["filamentName"]

            prefix = f"[{pr.short_name}] " if is_multi else ""
            base_title = (
                f"Plate {local_idx:02d} - {pl['filamentName']} ({cat_str}){suffix}"
                if seen_cats
                else f"Plate {local_idx:02d} - {pl['filamentName']}{suffix}"
            )
            plate_title = f"{prefix}{base_title}"

            # Which other active printers can physically fit every part on this plate?
            plate_compat = set(pr.id for _ in [0])
            if is_multi and items:
                shared = None
                for it in items:
                    cset = set(it.get("compatiblePrinterIds") or [pr.id])
                    shared = cset if shared is None else (shared & cset)
                plate_compat = shared or {pr.id}

            plates.append({
                "plateId": global_idx,
                "printerPlateIndex": local_idx,
                "printerId": pr.id,
                "printerName": pr.name,
                "printerShortName": pr.short_name,
                "bedW": pr.bed_w,
                "bedD": pr.bed_d,
                "bedH": pr.bed_h,
                "bedExcludeArea": pr.bed_exclude_area,
                "name": plate_title,
                "filamentSlot": pl["slot"],
                "colorHex": pl["colorHex"],
                "filamentType": pl["filamentType"],
                "filamentName": pl["filamentName"],
                "kind": kind,
                "hasSupports": pl["hasSupports"],
                "hasOversized": pl["hasOversized"],
                "estimatedGrams": pl["estimatedGrams"],
                "estimatedMinutes": pl["estimatedMinutes"],
                "partCount": pl["partCount"],
                "compatiblePrinterIds": [c.id for c in fleet if c.id in plate_compat],
                "hasPinnedParts": any(it.get("pinnedManually") for it in items),
                "items": items,
            })
            global_idx += 1

        per_printer_stats.append({
            "printerId": pr.id,
            "printerName": pr.name,
            "shortName": pr.short_name,
            "bedW": pr.bed_w,
            "bedD": pr.bed_d,
            "bedH": pr.bed_h,
            "plateCount": len(pr_raw_plates),
            "partCount": pr_parts,
            "totalGrams": pr_grams,
            "estimatedMinutes": pr_mins,
        })

    parallel_min = round(max((s["estimatedMinutes"] for s in per_printer_stats), default=0.0), 1)
    single_min = round(sum(s["estimatedMinutes"] for s in per_printer_stats), 1)
    saved_min = round(max(0.0, single_min - parallel_min), 1)
    saved_pct = round((saved_min / single_min) * 100.0, 1) if single_min > 0 else 0.0

    return {
        "plates": plates,
        "filaments": [f for f in filaments if f["grams"] > 0 or f["slot"] <= 4],
        "oversizedParts": oversized_parts,
        "bomRows": bom_rows,
        "fleetStats": {
            "isMultiPrinter": is_multi,
            "perPrinter": per_printer_stats,
            "parallelMinutes": parallel_min,
            "singlePrinterMinutes": single_min,
            "timeSavedMinutes": saved_min,
            "timeSavedPercent": saved_pct,
        },
    }
