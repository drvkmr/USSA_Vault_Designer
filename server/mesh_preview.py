"""Fast voxel-decimated binary mesh preview service for WebGL 3D rendering."""

from __future__ import annotations
import hashlib
import math
import struct
from pathlib import Path
from typing import Tuple

import numpy as np

from archive_index import ArchiveIndex, STL_DTYPE
from label_mesh import generate_label_text_mesh


def _pack_mesh_binary(v0: np.ndarray, v1: np.ndarray, v2: np.ndarray, dims: Tuple[float, float, float]) -> bytes:
    """Pack triangles + per-triangle unit normals into compact binary buffer for Three.js."""
    n = len(v0)
    if n == 0:
        return struct.pack("<I3f", 0, float(dims[0]), float(dims[1]), float(dims[2]))

    e1 = v1 - v0
    e2 = v2 - v0
    fn = np.cross(e1, e2)
    norms = np.linalg.norm(fn, axis=1, keepdims=True)
    norms = np.where(norms < 1e-8, 1.0, norms)
    fn = (fn / norms).astype(np.float32)

    # Interleave per-triangle vertices [v0, v1, v2] -> (n, 3, 3) float32
    pos = np.stack([v0, v1, v2], axis=1).astype(np.float32)
    nrm = np.repeat(fn[:, np.newaxis, :], 3, axis=1).astype(np.float32)

    header = struct.pack("<I3f", int(n), float(dims[0]), float(dims[1]), float(dims[2]))
    return header + pos.tobytes() + nrm.tobytes()


def _rotate_z(arr: np.ndarray, angle_deg: float) -> np.ndarray:
    if abs(angle_deg % 360.0) <= 0.05:
        return arr
    rad = math.radians(angle_deg)
    c, s = math.cos(rad), math.sin(rad)
    out = arr.copy()
    x = arr[:, 0] * c - arr[:, 1] * s
    y = arr[:, 0] * s + arr[:, 1] * c
    out[:, 0] = x
    out[:, 1] = y
    return out


def get_decimated_mesh_binary(
    archive: ArchiveIndex,
    rel_path: str,
    angle_deg: float = 0.0,
    target_tris: int = 12000,
) -> bytes:
    """Return cached voxel-decimated binary mesh (min_xyz=(0,0,0)) for a Vault STL."""
    info = archive.files_by_rel.get(rel_path)
    if not info:
        raise FileNotFoundError(f"STL not found in archive: {rel_path}")

    preview_dir = archive.cache_dir / "preview_meshes"
    preview_dir.mkdir(parents=True, exist_ok=True)
    key_raw = f"{rel_path}|{info.size}|{info.mtime}|{round(angle_deg % 360.0, 2)}|{target_tris}"
    cache_file = preview_dir / f"{hashlib.sha1(key_raw.encode('utf-8')).hexdigest()}.bin"
    if cache_file.exists():
        return cache_file.read_bytes()

    with open(info.abs_path, "rb") as fp:
        fp.seek(80)
        n = struct.unpack("<I", fp.read(4))[0]
        arr = np.fromfile(fp, dtype=STL_DTYPE, count=n)

    v0 = _rotate_z(arr["v0"].astype(np.float32), angle_deg)
    v1 = _rotate_z(arr["v1"].astype(np.float32), angle_deg)
    v2 = _rotate_z(arr["v2"].astype(np.float32), angle_deg)

    mn = np.minimum(np.minimum(v0.min(axis=0), v1.min(axis=0)), v2.min(axis=0))
    v0 -= mn
    v1 -= mn
    v2 -= mn
    mx = np.maximum(np.maximum(v0.max(axis=0), v1.max(axis=0)), v2.max(axis=0))
    dims = (float(mx[0]), float(mx[1]), float(mx[2]))

    if n > target_tris:
        span = max(dims)
        voxel = max(0.55, span / 85.0)
        best_v0, best_v1, best_v2 = v0, v1, v2
        for _ in range(3):
            q0 = np.round(v0 / voxel).astype(np.int32)
            q1 = np.round(v1 / voxel).astype(np.int32)
            q2 = np.round(v2 / voxel).astype(np.int32)
            keep = np.any(q0 != q1, axis=1) & np.any(q1 != q2, axis=1) & np.any(q0 != q2, axis=1)
            q0k, q1k, q2k = q0[keep], q1[keep], q2[keep]
            if len(q0k) > 0:
                # Deduplicate identical quantized triangles (preserving winding via min-rotation key)
                packed = np.concatenate([q0k, q1k, q2k], axis=1)
                row_view = np.ascontiguousarray(packed).view(np.dtype((np.void, packed.dtype.itemsize * 9))).ravel()
                _, uniq_idx = np.unique(row_view, return_index=True)
                uniq_idx.sort()
                q0k, q1k, q2k = q0k[uniq_idx], q1k[uniq_idx], q2k[uniq_idx]
            best_v0 = q0k.astype(np.float32) * voxel
            best_v1 = q1k.astype(np.float32) * voxel
            best_v2 = q2k.astype(np.float32) * voxel
            if len(best_v0) <= max(26000, target_tris * 2):
                break
            voxel *= 1.45
        v0, v1, v2 = best_v0, best_v1, best_v2

    payload = _pack_mesh_binary(v0, v1, v2, dims)
    tmp = cache_file.with_suffix(".tmp")
    tmp.write_bytes(payload)
    tmp.replace(cache_file)
    return payload


def get_label_text_preview_binary(
    text: str,
    is_sustainer: bool = False,
    font_key: str = "sans",
    raise_mm: float = 0.65,
    angle_deg: float = 0.0,
) -> bytes:
    """Return binary mesh for raised 3D label text placed in label-local coordinates."""
    res = generate_label_text_mesh(
        text,
        is_sustainer=is_sustainer,
        font_key=font_key,
        raise_mm=raise_mm,
        angle_deg=angle_deg,
    )
    if res is None:
        return struct.pack("<I3f", 0, 0.0, 0.0, 0.0)
    verts, tris = res
    v0 = verts[tris[:, 0]].astype(np.float32)
    v1 = verts[tris[:, 1]].astype(np.float32)
    v2 = verts[tris[:, 2]].astype(np.float32)
    mx = verts.max(axis=0)
    return _pack_mesh_binary(v0, v1, v2, (float(mx[0]), float(mx[1]), float(mx[2])))
