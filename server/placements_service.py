"""Serves MIT-licensed doooools placement tables and revision-transformed raw binary STLs."""

from __future__ import annotations
import gzip
import json
import os
import struct
import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np

from archive_index import STL_DTYPE, ArchiveIndex, StlHeaderInfo

DATA_DIR = Path(__file__).resolve().parent / "data"
PLACEMENTS_PATH = DATA_DIR / "stl-placements.json"
REVISIONS_PATH = DATA_DIR / "stl-revisions.json"


class PlacementsService:
    """Loads placement/revision metadata and serves revision-corrected raw STLs."""

    def __init__(self, archive: ArchiveIndex) -> None:
        self.archive = archive
        self._placements_raw: Optional[bytes] = None
        self._placements_gz: Optional[bytes] = None
        self._placements_json: Optional[dict] = None
        self._revisions: Dict[str, List[dict]] = {}
        self._loaded = False

        # Archive caches (rebuilt if archive.stl_count / root changes)
        self._cached_sig: Optional[Tuple[str, int]] = None
        self._lower_map: Dict[str, StlHeaderInfo] = {}
        self._base_map: Dict[str, List[StlHeaderInfo]] = {}
        self._rev_sem = threading.Semaphore(2)

    def _ensure_loaded(self) -> None:
        if self._loaded:
            return
        if PLACEMENTS_PATH.exists():
            raw = PLACEMENTS_PATH.read_bytes()
            self._placements_raw = raw
            self._placements_gz = gzip.compress(raw, compresslevel=6)
            self._placements_json = json.loads(raw.decode("utf-8"))
        if REVISIONS_PATH.exists():
            rv = json.loads(REVISIONS_PATH.read_text(encoding="utf-8"))
            self._revisions = rv.get("files") or {}
        self._loaded = True

    def _ensure_archive_maps(self) -> None:
        sig = (self.archive.root, len(self.archive.files_by_rel))
        if self._cached_sig == sig and self._lower_map:
            return
        lower_map: Dict[str, StlHeaderInfo] = {}
        base_map: Dict[str, List[StlHeaderInfo]] = {}
        for rel, info in self.archive.files_by_rel.items():
            lower_map[rel.lower()] = info
            bn = os.path.basename(rel).lower()
            base_map.setdefault(bn, []).append(info)
        self._lower_map = lower_map
        self._base_map = base_map
        self._cached_sig = sig

    def get_placements_bytes(self, accept_gzip: bool = False) -> Tuple[bytes, bool]:
        self._ensure_loaded()
        if not self._placements_raw:
            return b"{}", False
        if accept_gzip and self._placements_gz is not None:
            return self._placements_gz, True
        return self._placements_raw, False

    def get_placements_json(self) -> dict:
        self._ensure_loaded()
        return self._placements_json or {"units": {}, "stack": {"first": 52, "per_level": 48}}

    def _find_info(self, rel_path: str) -> Optional[StlHeaderInfo]:
        self._ensure_archive_maps()
        clean = rel_path.replace("\\", "/").strip()
        hit = self._lower_map.get(clean.lower())
        if hit:
            return hit

        # Try archive.resolve normalized matching
        resolved = self.archive.resolve(clean)
        if resolved:
            info = self.archive.files_by_rel.get(resolved)
            if info:
                return info

        # Basename fallback preferring official standard subfolders (e.g. S-M-L Runners / Archive)
        bn = os.path.basename(clean).lower()
        cands = self._base_map.get(bn, [])
        if not cands:
            return None
        if len(cands) == 1:
            return cands[0]

        parts = [p for p in clean.lower().split("/")[:-1] if p]

        def _score(c: StlHeaderInfo) -> Tuple[int, int]:
            rl = c.rel_path.lower()
            ctx = sum(1 for p in parts if p in rl)
            pref = 1 if ("s-m-l runners/" in rl or "/archive/" in rl) else 0
            return (ctx, pref)

        return max(cands, key=_score)

    def resolve_stl_target(
        self, req_path: str, apply_revision: bool = True
    ) -> Optional[Tuple[str, str, Optional[List[float]]]]:
        """
        Resolve a placement path to (abs_path, resolved_rel_path, fix_vals_or_None).
        Allows unmodified binary STLs to be streamed directly from disk without buffering in RAM.
        """
        self._ensure_loaded()
        clean = req_path.replace("\\", "/").strip()
        revs = self._revisions.get(clean, [])

        info: Optional[StlHeaderInfo] = None
        rev: Optional[dict] = None

        # 1. Exact/renamed entry with matching size and fix transform
        for r in revs:
            if r.get("file") and r.get("fix"):
                cand = self._find_info(r["file"])
                if cand and (not r.get("size") or cand.size == r["size"]):
                    info = cand
                    rev = r
                    break

        # 2. Entry without fix (just renamed path, e.g. Heawyweight cut)
        if not info:
            for r in revs:
                if r.get("file") and not r.get("fix"):
                    cand = self._find_info(r["file"])
                    if cand:
                        info = cand
                        rev = r
                        break

        # 3. Direct path lookup + size-matched in-place revision transform
        if not info:
            info = self._find_info(clean)
            if info:
                for r in revs:
                    if r.get("fix") and not r.get("file") and (
                        not r.get("size") or r["size"] == info.size
                    ):
                        rev = r
                        break

        if not info or not os.path.exists(info.abs_path):
            return None

        if not apply_revision or not rev or not rev.get("fix"):
            return info.abs_path, info.rel_path, None

        fix = rev["fix"]
        if isinstance(fix, str):
            fix_vals = [float(x) for x in fix.strip().split()]
        else:
            fix_vals = [float(x) for x in fix]
        if len(fix_vals) != 12:
            return info.abs_path, info.rel_path, None
        return info.abs_path, info.rel_path, fix_vals

    def resolve_raw_stl(
        self, req_path: str, apply_revision: bool = True
    ) -> Optional[Tuple[bytes, str, int]]:
        """
        Resolve a placement path to raw binary STL bytes (applying stl-revisions transform
        in bounded chunks under a semaphore when fix_vals is present).
        """
        hit = self.resolve_stl_target(req_path, apply_revision=apply_revision)
        if not hit:
            return None
        abs_path, resolved_rel, fix_vals = hit
        if not fix_vals:
            return Path(abs_path).read_bytes(), resolved_rel, 0

        with self._rev_sem:
            with open(abs_path, "rb") as fp:
                header = fp.read(84)
                if len(header) < 84:
                    return header, resolved_rel, 0
                tri_count = struct.unpack("<I", header[80:84])[0]
                file_size = os.fstat(fp.fileno()).st_size
                if 84 + tri_count * 50 != file_size:
                    fp.seek(0)
                    return fp.read(), resolved_rel, 0

                arr = np.fromfile(fp, dtype=STL_DTYPE, count=tri_count)

            mat = np.array(fix_vals, dtype=np.float64).reshape(3, 4)
            rot = mat[:, :3].T
            trans = mat[:, 3]

            chunk = 250_000
            for start in range(0, tri_count, chunk):
                sl = slice(start, min(start + chunk, tri_count))
                for field in ("v0", "v1", "v2"):
                    arr[field][sl] = (arr[field][sl].astype(np.float64) @ rot + trans).astype(np.float32)
                arr["normal"][sl] = (arr["normal"][sl].astype(np.float64) @ rot).astype(np.float32)

            out_bytes = header + arr.tobytes()
            return out_bytes, resolved_rel, 1

    def check_coverage(self) -> dict:
        """Diagnostic check of how many unique placement STL paths resolve in archive."""
        pl = self.get_placements_json()
        paths = set()
        for u in (pl.get("units") or {}).values():
            for p in u.get("parts") or []:
                paths.add(p[0])
            for lay in (u.get("layouts") or {}).values():
                for p in lay.get("parts") or []:
                    paths.add(p[0])
        resolved = 0
        rev_count = 0
        missing: List[str] = []
        for p in sorted(paths):
            self._ensure_loaded()
            revs = self._revisions.get(p, [])
            info = None
            has_fix = False
            for r in revs:
                if r.get("file"):
                    cand = self._find_info(r["file"])
                    if cand and (not r.get("size") or cand.size == r["size"]):
                        info = cand
                        has_fix = bool(r.get("fix"))
                        break
            if not info:
                info = self._find_info(p)
                if info:
                    has_fix = any(
                        r.get("fix") and not r.get("file") and (not r.get("size") or r["size"] == info.size)
                        for r in revs
                    )
            if info:
                resolved += 1
                if has_fix:
                    rev_count += 1
            else:
                missing.append(p)
        return {
            "total": len(paths),
            "resolved": resolved,
            "withRevisionFix": rev_count,
            "missing": missing,
        }
