"""TrueType 3D raised text mesh generator for Vault drawer & sustainer labels."""

from __future__ import annotations
import math
import os
import threading
from typing import Dict, List, Optional, Tuple

import numpy as np
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

FONT_CANDIDATES: Dict[str, List[str]] = {
    "sans": [r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\calibrib.ttf"],
    "bold": [r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\calibrib.ttf"],
    "mono": [r"C:\Windows\Fonts\consolab.ttf", r"C:\Windows\Fonts\courbd.ttf"],
    "industrial": [r"C:\Windows\Fonts\calibrib.ttf", r"C:\Windows\Fonts\segoeuib.ttf"],
}

_FONT_CACHE: Dict[str, TTFont] = {}
_FONT_LOCK = threading.RLock()


def _load_font(font_key: str) -> TTFont:
    with _FONT_LOCK:
        if font_key in _FONT_CACHE:
            return _FONT_CACHE[font_key]
        for path in FONT_CANDIDATES.get(font_key, FONT_CANDIDATES["sans"]) + FONT_CANDIDATES["bold"]:
            if os.path.exists(path):
                font = TTFont(path)
                # Eagerly decompile cmap/hmtx/glyf under lock so concurrent threads never race
                _ = font.getBestCmap()
                _ = font.getGlyphSet()
                _ = font["hmtx"].metrics
                _FONT_CACHE[font_key] = font
                return font
        raise FileNotFoundError("No usable TrueType font found under C:\\Windows\\Fonts")


class _PolygonPen(BasePen):
    """Samples TrueType glyph contours (lines, quadratic & cubic Beziers) into closed 2D polygons."""

    def __init__(self, glyph_set, steps: int = 8) -> None:
        super().__init__(glyph_set)
        self.steps = steps
        self.contours: List[List[Tuple[float, float]]] = []
        self._curr: List[Tuple[float, float]] = []
        self._last: Tuple[float, float] = (0.0, 0.0)

    def _moveTo(self, p0):
        if self._curr:
            self.contours.append(self._curr)
        self._curr = [(float(p0[0]), float(p0[1]))]
        self._last = (float(p0[0]), float(p0[1]))

    def _lineTo(self, p1):
        pt = (float(p1[0]), float(p1[1]))
        if abs(pt[0] - self._last[0]) > 1e-6 or abs(pt[1] - self._last[1]) > 1e-6:
            self._curr.append(pt)
            self._last = pt

    def _qCurveToOne(self, p1, p2):
        x0, y0 = self._last
        x1, y1 = float(p1[0]), float(p1[1])
        x2, y2 = float(p2[0]), float(p2[1])
        for i in range(1, self.steps + 1):
            t = i / self.steps
            mt = 1.0 - t
            x = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2
            y = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2
            self._curr.append((x, y))
        self._last = (x2, y2)

    def _curveToOne(self, p1, p2, p3):
        x0, y0 = self._last
        x1, y1 = float(p1[0]), float(p1[1])
        x2, y2 = float(p2[0]), float(p2[1])
        x3, y3 = float(p3[0]), float(p3[1])
        for i in range(1, self.steps + 1):
            t = i / self.steps
            mt = 1.0 - t
            x = (mt ** 3) * x0 + 3 * (mt ** 2) * t * x1 + 3 * mt * (t ** 2) * x2 + (t ** 3) * x3
            y = (mt ** 3) * y0 + 3 * (mt ** 2) * t * y1 + 3 * mt * (t ** 2) * y2 + (t ** 3) * y3
            self._curr.append((x, y))
        self._last = (x3, y3)

    def _closePath(self):
        if len(self._curr) >= 3:
            if math.hypot(self._curr[0][0] - self._curr[-1][0], self._curr[0][1] - self._curr[-1][1]) < 1e-4:
                self._curr.pop()
            if len(self._curr) >= 3:
                self.contours.append(self._curr)
        self._curr = []

    def _endPath(self):
        self._closePath()


def _signed_area(poly: List[Tuple[float, float]]) -> float:
    a = 0.0
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        a += x1 * y2 - x2 * y1
    return a * 0.5


def _point_in_poly(pt: Tuple[float, float], poly: List[Tuple[float, float]]) -> bool:
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if ((y1 > y) != (y2 > y)) and (x < (x2 - x1) * (y - y1) / ((y2 - y1) + 1e-18) + x1):
            inside = not inside
    return inside


def _segments_intersect(a1, a2, b1, b2) -> bool:
    def ccw(p1, p2, p3):
        return (p3[1] - p1[1]) * (p2[0] - p1[0]) > (p2[1] - p1[1]) * (p3[0] - p1[0])
    # Skip shared endpoint checks
    for p in (a1, a2):
        for q in (b1, b2):
            if abs(p[0] - q[0]) < 1e-7 and abs(p[1] - q[1]) < 1e-7:
                return False
    return ccw(a1, b1, b2) != ccw(a2, b1, b2) and ccw(a1, a2, b1) != ccw(a1, a2, b2)


def _merge_hole(outer: List[Tuple[float, float]], hole: List[Tuple[float, float]]) -> List[Tuple[float, float]]:
    """Merge a CW hole polygon into a CCW outer polygon via a mutually visible bridge edge."""
    # Pick rightmost vertex of hole
    h_idx = max(range(len(hole)), key=lambda i: (hole[i][0], hole[i][1]))
    hx, hy = hole[h_idx]

    # Try candidate outer vertices sorted by proximity to (hx, hy) (preferring x >= hx first)
    all_edges = [(outer[i], outer[(i + 1) % len(outer)]) for i in range(len(outer))] + [
        (hole[i], hole[(i + 1) % len(hole)]) for i in range(len(hole))
    ]
    cands = sorted(
        range(len(outer)),
        key=lambda i: (0 if outer[i][0] >= hx - 1e-5 else 1, (outer[i][0] - hx) ** 2 + (outer[i][1] - hy) ** 2),
    )
    o_idx = cands[0]
    for ci in cands:
        op = outer[ci]
        if not any(_segments_intersect((hx, hy), op, e1, e2) for e1, e2 in all_edges):
            o_idx = ci
            break

    return (
        outer[: o_idx + 1]
        + hole[h_idx:]
        + hole[: h_idx + 1]
        + [outer[o_idx]]
        + outer[o_idx + 1 :]
    )


def _same_pt(p1: Tuple[float, float], p2: Tuple[float, float], eps: float = 1e-6) -> bool:
    return abs(p1[0] - p2[0]) < eps and abs(p1[1] - p2[1]) < eps


def _point_in_tri(p, a, b, c) -> bool:
    if _same_pt(p, a) or _same_pt(p, b) or _same_pt(p, c):
        return False

    def sign(p1, p2, p3):
        return (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1])

    d1 = sign(p, a, b)
    d2 = sign(p, b, c)
    d3 = sign(p, c, a)
    has_neg = (d1 < -1e-7) or (d2 < -1e-7) or (d3 < -1e-7)
    has_pos = (d1 > 1e-7) or (d2 > 1e-7) or (d3 > 1e-7)
    return not (has_neg and has_pos)


def _ear_clip(poly: List[Tuple[float, float]]) -> List[Tuple[int, int, int]]:
    """Ear-clipping triangulation for a CCW simple polygon (returns index triples into `poly`)."""
    n = len(poly)
    if n < 3:
        return []
    cleaned_idx = []
    for i in range(n):
        p = poly[i]
        q = poly[(i + 1) % n]
        if abs(p[0] - q[0]) > 1e-7 or abs(p[1] - q[1]) > 1e-7:
            cleaned_idx.append(i)
    idxs = cleaned_idx
    tris: List[Tuple[int, int, int]] = []
    guard = len(idxs) * len(idxs) + 200
    pos = 0
    while len(idxs) > 3 and guard > 0:
        guard -= 1
        m = len(idxs)
        i_prev = idxs[(pos - 1) % m]
        i_curr = idxs[pos % m]
        i_next = idxs[(pos + 1) % m]
        a, b, c = poly[i_prev], poly[i_curr], poly[i_next]
        cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        if cross > 1e-9:
            ok = True
            for j in idxs:
                if j in (i_prev, i_curr, i_next):
                    continue
                if _point_in_tri(poly[j], a, b, c):
                    ok = False
                    break
            if ok:
                tris.append((i_prev, i_curr, i_next))
                idxs.pop(pos % m)
                pos = pos % len(idxs)
                continue
        pos = (pos + 1) % m
    if len(idxs) == 3:
        tris.append((idxs[0], idxs[1], idxs[2]))
    return tris


def _interior_sample(poly: List[Tuple[float, float]]) -> Tuple[float, float]:
    """Find a point safely inside `poly` (edge midpoint nudged inward by normal, else average)."""
    if len(poly) >= 3:
        area_pos = _signed_area(poly) > 0
        # Pick longest edge and step tiny distance inward
        best_i = 0
        best_l = -1.0
        for i in range(len(poly)):
            p1, p2 = poly[i], poly[(i + 1) % len(poly)]
            l2 = (p2[0] - p1[0]) ** 2 + (p2[1] - p1[1]) ** 2
            if l2 > best_l:
                best_l = l2
                best_i = i
        p1, p2 = poly[best_i], poly[(best_i + 1) % len(poly)]
        dx, dy = p2[0] - p1[0], p2[1] - p1[1]
        length = math.hypot(dx, dy)
        if length > 1e-6:
            nx, ny = (-dy / length, dx / length) if area_pos else (dy / length, -dx / length)
            cand = ((p1[0] + p2[0]) * 0.5 + nx * 1e-2, (p1[1] + p2[1]) * 0.5 + ny * 1e-2)
            if _point_in_poly(cand, poly):
                return cand
    return (sum(p[0] for p in poly) / len(poly), sum(p[1] for p in poly) / len(poly))


def _glyph_to_regions(contours: List[List[Tuple[float, float]]]) -> List[Tuple[List[Tuple[float, float]], List[List[Tuple[float, float]]]]]:
    """Classify contours into outer CCW rings and their nested CW holes."""
    if not contours:
        return []
    areas = [abs(_signed_area(c)) for c in contours]
    samples = [_interior_sample(c) for c in contours]
    depths = []
    for i, c in enumerate(contours):
        pt = samples[i]
        d = 0
        for j, other in enumerate(contours):
            if i != j and areas[j] > areas[i] and _point_in_poly(pt, other):
                d += 1
        depths.append(d)

    outers = [i for i, d in enumerate(depths) if d % 2 == 0]
    holes = [i for i, d in enumerate(depths) if d % 2 == 1]

    regions: Dict[int, Tuple[List[Tuple[float, float]], List[List[Tuple[float, float]]]]] = {}
    for oi in outers:
        p = list(contours[oi])
        if _signed_area(p) < 0:
            p.reverse()
        regions[oi] = (p, [])

    for hi in holes:
        hp = list(contours[hi])
        if _signed_area(hp) > 0:
            hp.reverse()
        pt = samples[hi]
        best_o = None
        best_area = float("inf")
        for oi in outers:
            if areas[oi] > areas[hi] and _point_in_poly(pt, contours[oi]):
                if areas[oi] < best_area:
                    best_area = areas[oi]
                    best_o = oi
        if best_o is not None:
            regions[best_o][1].append(hp)

    return list(regions.values())


def generate_label_text_mesh(
    text: str,
    is_sustainer: bool = False,
    font_key: str = "sans",
    raise_mm: float = 0.65,
    base_dims: Optional[Tuple[float, float, float]] = None,
    angle_deg: float = 0.0,
) -> Optional[Tuple[np.ndarray, np.ndarray]]:
    """Build watertight 3D raised text vertices & triangles placed directly atop Label.stl.

    Returns (vertices Nx3 float64, triangles Mx3 int32) in the rotated/zeroed label coordinate frame.
    """
    lines = [ln.strip() for ln in (text or "").splitlines() if ln.strip()]
    if not lines:
        return None

    with _FONT_LOCK:
        font = _load_font(font_key)
        cmap = font.getBestCmap()
        glyph_set = font.getGlyphSet()
        hmtx = font["hmtx"]
        upem = float(font["head"].unitsPerEm)

        # Label pad dimensions (verified from Label.stl: 47.86 x 20.63 x 2.00; Sustainer: 38.07 x 20.11 x 2.00)
        bw, bd, bz = base_dims if base_dims else ((38.07, 20.11, 2.00) if is_sustainer else (47.86, 20.63, 2.00))
        pad_w = (30.0 if is_sustainer else 39.5)
        pad_h = 13.0

        # Render each line in font units
        line_polys: List[Tuple[float, List[Tuple[List[Tuple[float, float]], List[List[Tuple[float, float]]]]]]] = []
        max_line_w = 1.0
        line_pitch = upem * 1.15

        for line_idx, line in enumerate(lines):
            cursor_x = 0.0
            y_offset = -line_idx * line_pitch
            line_regions = []
            for ch in line:
                gname = cmap.get(ord(ch))
                if not gname or gname not in glyph_set:
                    cursor_x += upem * 0.35
                    continue
                adv = float(hmtx[gname][0])
                if ch != " ":
                    pen = _PolygonPen(glyph_set, steps=7)
                    glyph_set[gname].draw(pen)
                    shifted_contours = [
                        [(px + cursor_x, py + y_offset) for (px, py) in c]
                        for c in pen.contours
                    ]
                    line_regions.extend(_glyph_to_regions(shifted_contours))
                cursor_x += adv
            max_line_w = max(max_line_w, cursor_x)
            line_polys.append((cursor_x, line_regions))

    all_regions = [r for _, regs in line_polys for r in regs]
    if not all_regions:
        return None

    # Compute raw bounding box of all lines
    all_x = [p[0] for outer, _ in all_regions for p in outer]
    all_y = [p[1] for outer, _ in all_regions for p in outer]
    raw_w = max(all_x) - min(all_x)
    raw_h = max(all_y) - min(all_y)
    scale = min(pad_w / max(raw_w, 1.0), pad_h / max(raw_h, 1.0))

    # Center each line horizontally around x=0 and entire block around y=0
    cy_mid = (min(all_y) + max(all_y)) * 0.5
    z0 = max(0.5, bz - 0.12)
    z1 = bz + max(0.3, raise_mm)

    verts: List[Tuple[float, float, float]] = []
    tris: List[Tuple[int, int, int]] = []

    for line_w, regs in line_polys:
        if not regs:
            continue
        lx_vals = [p[0] for outer, _ in regs for p in outer]
        lx_mid = (min(lx_vals) + max(lx_vals)) * 0.5
        for outer, holes in regs:
            # Scale & center in local label frame (center of unrotated label = (bw/2, bd/2))
            s_outer = [((x - lx_mid) * scale + bw * 0.5, (y - cy_mid) * scale + bd * 0.5) for x, y in outer]
            s_holes = [
                [((x - lx_mid) * scale + bw * 0.5, (y - cy_mid) * scale + bd * 0.5) for x, y in h]
                for h in holes
            ]

            # Build extruded side walls for outer (CCW) and every hole (CW)
            for ring in [s_outer] + s_holes:
                base_idx = len(verts)
                rn = len(ring)
                for px, py in ring:
                    verts.append((px, py, z0))
                for px, py in ring:
                    verts.append((px, py, z1))
                for i in range(rn):
                    j = (i + 1) % rn
                    b0, b1 = base_idx + i, base_idx + j
                    t0, t1 = base_idx + rn + i, base_idx + rn + j
                    tris.append((b0, b1, t1))
                    tris.append((b0, t1, t0))

            # Merge holes into outer for top/bottom caps
            merged = list(s_outer)
            for h in sorted(s_holes, key=lambda hp: max(p[0] for p in hp), reverse=True):
                merged = _merge_hole(merged, h)

            cap_tris = _ear_clip(merged)
            if not cap_tris:
                continue
            cap_base = len(verts)
            mn = len(merged)
            for px, py in merged:
                verts.append((px, py, z0))
            for px, py in merged:
                verts.append((px, py, z1))
            for a, b, c in cap_tris:
                # Bottom cap (downward normal)
                tris.append((cap_base + a, cap_base + c, cap_base + b))
                # Top cap (upward normal)
                tris.append((cap_base + mn + a, cap_base + mn + b, cap_base + mn + c))

    if not verts or not tris:
        return None

    v_arr = np.array(verts, dtype=np.float64)
    # Apply same Z rotation around label center if label was rotated 90 deg on plate
    if abs(angle_deg % 360.0) > 0.05:
        rad = math.radians(angle_deg)
        c, s = math.cos(rad), math.sin(rad)
        # Rotate around (0,0) then shift so bbox of rotated base matches [0..rw, 0..rd]
        corners = np.array([[0.0, 0.0], [bw, 0.0], [bw, bd], [0.0, bd]])
        rc_x = corners[:, 0] * c - corners[:, 1] * s
        rc_y = corners[:, 0] * s + corners[:, 1] * c
        rx = v_arr[:, 0] * c - v_arr[:, 1] * s - rc_x.min()
        ry = v_arr[:, 0] * s + v_arr[:, 1] * c - rc_y.min()
        v_arr[:, 0] = rx
        v_arr[:, 1] = ry

    return v_arr, np.array(tris, dtype=np.int32)
