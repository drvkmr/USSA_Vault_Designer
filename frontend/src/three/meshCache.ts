import * as THREE from 'three';

export interface DecimatedMeshEntry {
  geometry: THREE.BufferGeometry;
  dims: [number, number, number];
  triCount: number;
}

const meshPromiseCache = new Map<string, Promise<DecimatedMeshEntry>>();

function parseBinaryMesh(buf: ArrayBuffer): DecimatedMeshEntry {
  const view = new DataView(buf);
  const triCount = view.getUint32(0, true);
  const dx = view.getFloat32(4, true);
  const dy = view.getFloat32(8, true);
  const dz = view.getFloat32(12, true);

  const geo = new THREE.BufferGeometry();
  if (triCount > 0) {
    const floatCount = triCount * 9;
    const byteOffsetPos = 16;
    const byteOffsetNrm = 16 + floatCount * 4;
    const pos = new Float32Array(buf, byteOffsetPos, floatCount);
    const nrm = new Float32Array(buf, byteOffsetNrm, floatCount);
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.computeBoundingBox();
  }
  return { geometry: geo, dims: [dx, dy, dz], triCount };
}

export function loadPreviewMesh(relPath: string, angleDeg = 0): Promise<DecimatedMeshEntry> {
  const key = `${relPath}|${angleDeg.toFixed(2)}`;
  const existing = meshPromiseCache.get(key);
  if (existing) return existing;

  const url = `/api/mesh/preview?path=${encodeURIComponent(relPath)}&angle=${encodeURIComponent(
    angleDeg.toFixed(2)
  )}`;
  const p = fetch(url)
    .then((r) => {
      if (!r.ok) throw new Error(`Mesh HTTP ${r.status}`);
      return r.arrayBuffer();
    })
    .then(parseBinaryMesh)
    .catch((err) => {
      meshPromiseCache.delete(key);
      throw err;
    });

  meshPromiseCache.set(key, p);
  return p;
}

export function loadLabelTextMesh(
  text: string,
  isSustainer: boolean,
  fontKey: string,
  raiseMm: number,
  angleDeg = 0
): Promise<DecimatedMeshEntry> {
  const key = `LBL|${text}|${isSustainer}|${fontKey}|${raiseMm.toFixed(2)}|${angleDeg.toFixed(2)}`;
  const existing = meshPromiseCache.get(key);
  if (existing) return existing;

  const url = `/api/mesh/label-text?text=${encodeURIComponent(text)}&sustainer=${
    isSustainer ? '1' : '0'
  }&font=${encodeURIComponent(fontKey)}&raise=${raiseMm.toFixed(2)}&angle=${angleDeg.toFixed(2)}`;
  const p = fetch(url)
    .then((r) => r.arrayBuffer())
    .then(parseBinaryMesh)
    .catch((err) => {
      meshPromiseCache.delete(key);
      throw err;
    });

  meshPromiseCache.set(key, p);
  return p;
}
