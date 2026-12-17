"""Fast local STL archive indexer, normalized resolver, and lazy NumPy geometry cache."""

from __future__ import annotations
import json
import math
import os
import re
import struct
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

def _discover_default_archive_root() -> str:
    """Resolve the Vault STL archive root from VAULT_ARCHIVE_ROOT or ~/Downloads (depth <= 4)."""
    env_root = os.environ.get("VAULT_ARCHIVE_ROOT", "").strip()
    if env_root:
        return env_root
    downloads = Path.home() / "Downloads"
    if downloads.is_dir():
        base_depth = len(downloads.parts)
        for dp, dirnames, _ in os.walk(downloads):
            depth = len(Path(dp).parts) - base_depth
            if "01. DRAWERS" in dirnames:
                return dp
            if depth >= 4:
                dirnames[:] = []
                continue
            dirnames[:] = sorted(d for d in dirnames if "vault" in d.lower() or "ussa" in d.lower() or depth < 2)
    return ""

STL_DTYPE = np.dtype(
    [("normal", "<3f4"), ("v0", "<3f4"), ("v1", "<3f4"), ("v2", "<3f4"), ("attr", "<u2")]
)


def normalize_rel_path(path: str) -> str:
    """Normalize Vault archive paths to absorb USSA filename typos and casing quirks."""
    s = path.replace("\\", "/").strip().lower()
    s = s.replace("heawyweight", "heavyweight")
    s = s.replace("coverfor", "cover for")
    s = s.replace("'", "")
    s = s.replace("²", "2")
    s = re.sub(r"/roof/", "/roofs/", s)
    s = re.sub(r"\s+", " ", s)
    s = re.sub(r"\s+\.stl$", ".stl", s)
    return s


def _cross_2d(o: Tuple[float, float], a: Tuple[float, float], b: Tuple[float, float]) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])


def convex_hull_2d(points_xy: np.ndarray) -> List[Tuple[float, float]]:
    """Andrew's monotone chain 2D convex hull on an (N, 2) array."""
    if len(points_xy) == 0:
        return []
    # Quantize to 0.05 mm grid before sorting to keep hull fast & clean
    q = np.unique(np.round(points_xy * 20.0).astype(np.int64), axis=0) / 20.0
    pts = sorted((float(x), float(y)) for x, y in q)
    if len(pts) <= 2:
        return pts
    lower: List[Tuple[float, float]] = []
    for p in pts:
        while len(lower) >= 2 and _cross_2d(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    upper: List[Tuple[float, float]] = []
    for p in reversed(pts):
        while len(upper) >= 2 and _cross_2d(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return lower[:-1] + upper[:-1]


def min_area_rect_angle(hull: List[Tuple[float, float]]) -> Tuple[float, float, float]:
    """Return (theta_deg, width, depth) for minimum-area bounding rectangle of convex hull."""
    if len(hull) < 3:
        if not hull:
            return 0.0, 0.0, 0.0
        xs = [p[0] for p in hull]
        ys = [p[1] for p in hull]
        return 0.0, max(xs) - min(xs), max(ys) - min(ys)

    arr = np.array(hull, dtype=np.float64)
    best_area = float("inf")
    best_angle = 0.0
    best_w = 0.0
    best_d = 0.0

    # Test edge alignments plus 0 deg
    angles = {0.0}
    n = len(hull)
    for i in range(n):
        p1 = hull[i]
        p2 = hull[(i + 1) % n]
        ang = -math.degrees(math.atan2(p2[1] - p1[1], p2[0] - p1[0]))
        # Normalize into (-90, 90]
        while ang <= -90.0:
            ang += 180.0
        while ang > 90.0:
            ang -= 180.0
        angles.add(round(ang, 4))

    for deg in angles:
        rad = math.radians(deg)
        c, s = math.cos(rad), math.sin(rad)
        rx = arr[:, 0] * c - arr[:, 1] * s
        ry = arr[:, 0] * s + arr[:, 1] * c
        w = float(rx.max() - rx.min())
        d = float(ry.max() - ry.min())
        area = w * d
        # Slight preference for axis-aligned (0 deg) or clean 90 multiples when tied
        tie_bonus = 1e-3 if abs(deg) < 0.05 else 0.0
        if area - tie_bonus < best_area:
            best_area = area - tie_bonus
            best_angle = deg
            best_w = w
            best_d = d

    # Keep canonical orientation wider along X or smaller angle
    if abs(best_angle) < 0.05:
        best_angle = 0.0
    return round(best_angle, 3), round(best_w, 3), round(best_d, 3)


def rotated_hull_bbox(hull: List[Tuple[float, float]], angle_deg: float) -> Tuple[float, float]:
    """Compute (width, depth) of a 2D hull rotated by angle_deg around Z."""
    if not hull:
        return 0.0, 0.0
    rad = math.radians(angle_deg)
    c, s = math.cos(rad), math.sin(rad)
    min_x = float("inf")
    max_x = float("-inf")
    min_y = float("inf")
    max_y = float("-inf")
    for x, y in hull:
        rx = x * c - y * s
        ry = x * s + y * c
        if rx < min_x:
            min_x = rx
        if rx > max_x:
            max_x = rx
        if ry < min_y:
            min_y = ry
        if ry > max_y:
            max_y = ry
    return max_x - min_x, max_y - min_y


@dataclass
class StlHeaderInfo:
    rel_path: str
    abs_path: str
    triangles: int
    size: int
    mtime: float


class ArchiveIndex:
    """Indexes all binary STLs in the local USSA Vault archive and caches NumPy metrics."""

    def __init__(self, cache_dir: str | Path, config_path: str | Path) -> None:
        self.cache_dir = Path(cache_dir)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.metrics_path = self.cache_dir / "stl_metrics.json"
        self.config_path = Path(config_path)
        self._lock = threading.RLock()

        self.root: str = self._load_configured_root()
        self.files_by_rel: Dict[str, StlHeaderInfo] = {}
        self.norm_map: Dict[str, str] = {}
        self.basename_map: Dict[str, List[str]] = {}
        self.manual_pdf_path: Optional[str] = None
        self.metrics_cache: Dict[str, dict] = self._load_metrics_cache()

        self.reindex()

    def _load_configured_root(self) -> str:
        if self.config_path.exists():
            try:
                data = json.loads(self.config_path.read_text(encoding="utf-8"))
                p = data.get("archive_root")
                if p:
                    return str(p)
            except Exception:
                pass
        return _discover_default_archive_root()

    def set_root(self, new_root: str) -> dict:
        with self._lock:
            self.root = new_root.strip()
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            self.config_path.write_text(
                json.dumps({"archive_root": self.root}, indent=2), encoding="utf-8"
            )
            return self.reindex()

    def _load_metrics_cache(self) -> Dict[str, dict]:
        if self.metrics_path.exists():
            try:
                return json.loads(self.metrics_path.read_text(encoding="utf-8"))
            except Exception:
                return {}
        return {}

    def _save_metrics_cache(self) -> None:
        tmp = self.metrics_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.metrics_cache), encoding="utf-8")
        tmp.replace(self.metrics_path)

    def reindex(self) -> dict:
        """Scan archive headers only (<100ms for 792 STLs across 27 GB)."""
        with self._lock:
            self.files_by_rel.clear()
            self.norm_map.clear()
            self.basename_map.clear()
            self.manual_pdf_path = None

            root_path = Path(self.root)
            if not root_path.exists():
                return self.status()

            for dp, dirnames, filenames in os.walk(root_path):
                dirnames.sort()
                for fn in sorted(filenames):
                    lower = fn.lower()
                    full = os.path.join(dp, fn)
                    if lower.endswith(".pdf") and "manual" in lower:
                        self.manual_pdf_path = full
                    if not lower.endswith(".stl"):
                        continue
                    rel = os.path.relpath(full, root_path).replace("\\", "/")
                    st = os.stat(full)
                    tris = 0
                    try:
                        with open(full, "rb") as fp:
                            fp.seek(80)
                            tris = struct.unpack("<I", fp.read(4))[0]
                    except Exception:
                        tris = 0
                    info = StlHeaderInfo(
                        rel_path=rel,
                        abs_path=full,
                        triangles=tris,
                        size=st.st_size,
                        mtime=st.st_mtime,
                    )
                    self.files_by_rel[rel] = info
                    self.norm_map[normalize_rel_path(rel)] = rel
                    bn = normalize_rel_path(fn)
                    self.basename_map.setdefault(bn, []).append(rel)

            return self.status()

    def status(self) -> dict:
        total_bytes = sum(i.size for i in self.files_by_rel.values())
        return {
            "exists": Path(self.root).exists(),
            "archiveRoot": self.root,
            "stlCount": len(self.files_by_rel),
            "totalGb": round(total_bytes / 1e9, 2),
            "manualPdfAvailable": bool(self.manual_pdf_path and os.path.exists(self.manual_pdf_path)),
            "manualPdfPath": self.manual_pdf_path,
            "cachedMetricsCount": len(self.metrics_cache),
        }

    def resolve(self, expected_rel: str) -> Optional[str]:
        """Resolve an expected relative STL path to the exact file path on disk."""
        clean = expected_rel.replace("\\", "/")
        if clean in self.files_by_rel:
            return clean
        norm = normalize_rel_path(clean)
        if norm in self.norm_map:
            return self.norm_map[norm]
        # Fallback: match basename + parent context tokens
        bn = normalize_rel_path(os.path.basename(clean))
        cands = self.basename_map.get(bn, [])
        if len(cands) == 1:
            return cands[0]
        if len(cands) > 1:
            parts = [p for p in norm.split("/")[:-1] if p]
            best = None
            best_score = -1
            for c in cands:
                cn = normalize_rel_path(c)
                score = sum(1 for p in parts if p in cn)
                if score > best_score:
                    best_score = score
                    best = c
            if best_score > 0:
                return best
        return None

    def get_abs_path(self, rel_path: str) -> Optional[str]:
        info = self.files_by_rel.get(rel_path)
        return info.abs_path if info else None

    def search(self, query: str, limit: int = 60) -> List[dict]:
        q_tokens = [t for t in normalize_rel_path(query).split() if t]
        out: List[dict] = []
        for rel, info in self.files_by_rel.items():
            rn = normalize_rel_path(rel)
            if all(t in rn for t in q_tokens):
                cached = self.metrics_cache.get(rel)
                out.append(
                    {
                        "relPath": rel,
                        "name": os.path.basename(rel),
                        "triangles": info.triangles,
                        "sizeMb": round(info.size / 1e6, 2),
                        "dims": cached.get("canonDims") if cached else None,
                    }
                )
                if len(out) >= limit:
                    break
        return out

    def get_metrics(self, rel_path: str, persist: bool = True) -> dict:
        """Lazily measure exact STL bounds, volume, canonical angle, and 2D convex hull."""
        info = self.files_by_rel.get(rel_path)
        if not info:
            raise FileNotFoundError(f"STL not in archive index: {rel_path}")

        with self._lock:
            cached = self.metrics_cache.get(rel_path)
            if cached and cached.get("size") == info.size and cached.get("mtime") == info.mtime:
                return cached

        with open(info.abs_path, "rb") as fp:
            fp.seek(80)
            n = struct.unpack("<I", fp.read(4))[0]
            arr = np.fromfile(fp, dtype=STL_DTYPE, count=n)

        v0 = arr["v0"].astype(np.float64)
        v1 = arr["v1"].astype(np.float64)
        v2 = arr["v2"].astype(np.float64)

        mn = np.minimum(np.minimum(v0.min(axis=0), v1.min(axis=0)), v2.min(axis=0))
        mx = np.maximum(np.maximum(v0.max(axis=0), v1.max(axis=0)), v2.max(axis=0))
        raw_dims = [round(float(x), 3) for x in (mx - mn)]

        # Signed tetrahedron volume in cm^3
        cross = np.cross(v1 - v0, v2 - v0)
        vol_mm3 = abs(float(np.einsum("ij,ij->i", v0 - mn, cross).sum()) / 6.0)
        vol_cm3 = round(vol_mm3 / 1000.0, 2)

        # Shift XY near local origin before building 2D hull (strided if gigantic for speed)
        step = 1 if n <= 400_000 else max(1, n // 400_000)
        xy = np.concatenate(
            [v0[::step, :2], v1[::step, :2], v2[::step, :2]], axis=0
        ) - mn[:2]
        hull = convex_hull_2d(xy)
        theta_deg, canon_w, canon_d = min_area_rect_angle(hull)

        # Center hull around (0, 0) for fast rotation testing
        if hull:
            hx = [p[0] for p in hull]
            hy = [p[1] for p in hull]
            cx = (min(hx) + max(hx)) * 0.5
            cy = (min(hy) + max(hy)) * 0.5
            hull_centered = [[round(p[0] - cx, 2), round(p[1] - cy, 2)] for p in hull]
        else:
            hull_centered = []

        metrics = {
            "size": info.size,
            "mtime": info.mtime,
            "triangles": int(n),
            "rawDims": raw_dims,
            "thetaAlignDeg": theta_deg,
            "canonDims": [canon_w, canon_d, raw_dims[2]],
            "volumeCm3": vol_cm3,
            "hull2d": hull_centered,
        }
        with self._lock:
            self.metrics_cache[rel_path] = metrics
            if persist:
                self._save_metrics_cache()
        return metrics

    def warm_metrics(self, rel_paths: List[str]) -> None:
        """Batch-compute uncached STL metrics and persist once."""
        dirty = False
        for rp in dict.fromkeys(rel_paths):
            info = self.files_by_rel.get(rp)
            if not info:
                continue
            cached = self.metrics_cache.get(rp)
            if not (cached and cached.get("size") == info.size and cached.get("mtime") == info.mtime):
                self.get_metrics(rp, persist=False)
                dirty = True
        if dirty:
            with self._lock:
                self._save_metrics_cache()
