import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';
import { runMeshJob, SimplifiedMesh } from './meshWorker';

export type { SimplifiedMesh };

export interface PlacementPartExtra {
  piece?: [number, number, number];
  joint?: string;
  guide?: number;
  drawer?: number;
  side?: string;
}

export type PlacementPartTuple = [string, string, string, number[], PlacementPartExtra?];
export type PlacementHardwareTuple = [string, string, number[], { part: number; drawer?: number; side?: string }];

export interface MotionJoint {
  turn?: { origin: [number, number, number]; axis: [number, number, number]; deg: number };
  slide?: [number, number, number];
  latch?: {
    axis: [number, number, number];
    A: [number, number, number];
    B: [number, number, number];
    C: [number, number, number];
    slide: [number, number, number];
    out: number;
    phi: number;
    theta: number;
    split?: number;
  };
}

export interface MotionStep {
  joints: string[];
  from: number;
  to: number;
  s?: number;
}

export interface UnitMotion {
  joints: Record<string, MotionJoint>;
  open: MotionStep[];
  release?: MotionStep[];
  runners?: { slide: number; guide: number };
  travel?: number;
  slide?: number;
  hinge?: { origin: [number, number, number]; axis: [number, number, number]; open_deg: number };
}

export interface UnitLayoutDef {
  parts: PlacementPartTuple[];
  hardware?: PlacementHardwareTuple[];
  motion?: UnitMotion;
}

export interface PlacementUnit {
  name?: string;
  bbox?: [[number, number, number], [number, number, number]];
  parts: PlacementPartTuple[];
  hardware?: PlacementHardwareTuple[];
  layouts?: Record<string, UnitLayoutDef>;
  motion?: UnitMotion;
  floor?: { base: number; wheels?: number; foot?: number };
  casters?: ([number, number, number] | { at: [number, number, number]; axis?: [number, number, number] })[];
  files?: Record<string, [string, number[]]>;
  h?: Record<string, number>;
  bottom?: number;
  t?: number;
  w?: number;
  front_back?: number;
  back_face?: number;
  top?: number;
  holes?: number[];
  cols?: number[];
  rows?: number[];
  cells?: [number, number][];
}

export interface PlacementsData {
  stack: {
    first: number;
    per_level: number;
    case?: { rise: Record<string, number> };
  };
  units: Record<string, PlacementUnit>;
  hardware_sizes?: Record<string, Record<string, { d: number; dk?: number; k?: number; s?: number; t?: number }>>;
  divider_files?: Record<string, number[]>;
  connectors?: {
    high: number;
    pair: number;
    units: Record<string, {
      back?: number;
      at?: { i: number; f: number; x: number }[];
    }>;
  };
}

let placementsPromise: Promise<PlacementsData> | null = null;
export function loadPlacementsData(): Promise<PlacementsData> {
  if (!placementsPromise) {
    placementsPromise = fetch('/api/placements/data').then((r) => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    });
  }
  return placementsPromise;
}

// ---------- IndexedDB cache for simplified meshes ----------
const IDB_NAME = 'vault-studio-meshopt-v1';
const IDB_STORE = 'meshes';
let idbPromise: Promise<IDBDatabase | null> | null = null;

function openIdb(): Promise<IDBDatabase | null> {
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGet(key: string): Promise<SimplifiedMesh | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as SimplifiedMesh) || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPut(key: string, val: SimplifiedMesh): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(val, key);
  } catch {
    // Ignore storage quota / private mode issues
  }
}

// ---------- Worker Pool (up to 2 workers, 300 MB budget) ----------
const MESH_BUDGET = 300e6;
const MESH_WORKERS = 2;
const MESH_TIMEOUT = 180000;

interface PendingJob {
  buf: ArrayBuffer;
  tol: number;
  most: number;
  resolve: (m: SimplifiedMesh) => void;
  reject: (err: Error) => void;
}

class MeshWorkerPool {
  private idle: Worker[] = [];
  private waiting: PendingJob[] = [];
  private inFlight = 0;
  private running = 0;
  private broken = false;
  private nextId = 1;
  private timer: number | null = null;
  private callbacks = new Map<number, { resolve: (m: SimplifiedMesh) => void; reject: (err: Error) => void; worker: Worker; bytes: number; to: number }>();

  run(buf: ArrayBuffer, tol: number, most: number): Promise<SimplifiedMesh> {
    return new Promise((resolve, reject) => {
      this.waiting.push({ buf, tol, most, resolve, reject });
      this.pump();
    });
  }

  private pump() {
    while (this.waiting.length > 0) {
      const next = this.waiting[0];
      if (this.running > 0 && this.inFlight + next.buf.byteLength > MESH_BUDGET) return;
      if (!this.broken && this.running >= MESH_WORKERS) return;

      this.waiting.shift();
      this.inFlight += next.buf.byteLength;
      this.running++;
      if (this.timer !== null) {
        clearTimeout(this.timer);
        this.timer = null;
      }

      if (this.broken) {
        this.runFallback(next);
        continue;
      }

      try {
        const w = this.idle.pop() || this.spawnWorker();
        const id = this.nextId++;
        const bytes = next.buf.byteLength;
        const to = window.setTimeout(() => {
          const cb = this.callbacks.get(id);
          if (!cb) return;
          this.callbacks.delete(id);
          w.terminate();
          this.inFlight -= bytes;
          this.running--;
          this.pump();
          cb.reject(new Error('STL simplification timed out'));
        }, MESH_TIMEOUT);

        this.callbacks.set(id, { resolve: next.resolve, reject: next.reject, worker: w, bytes, to });
        w.postMessage({ id, buf: next.buf, tol: next.tol, most: next.most }, [next.buf]);
      } catch {
        this.broken = true;
        this.inFlight -= next.buf.byteLength;
        this.running--;
        this.inFlight += next.buf.byteLength;
        this.running++;
        this.runFallback(next);
      }
    }
  }

  private spawnWorker(): Worker {
    const w = new Worker(new URL('./meshWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; out?: SimplifiedMesh; err?: string }>) => {
      const { id, out, err } = e.data;
      const cb = this.callbacks.get(id);
      if (!cb) return;
      this.callbacks.delete(id);
      clearTimeout(cb.to);
      this.inFlight -= cb.bytes;
      this.running--;
      this.idle.push(cb.worker);
      if (err || !out) cb.reject(new Error(err || 'worker error'));
      else cb.resolve(out);
      if (!this.running && this.waiting.length === 0) {
        this.timer = window.setTimeout(() => {
          while (this.idle.length) this.idle.pop()!.terminate();
          this.timer = null;
        }, 5000);
      }
      this.pump();
    };
    w.onerror = () => {
      this.broken = true;
      for (const [id, cb] of [...this.callbacks.entries()]) {
        if (cb.worker === w) {
          this.callbacks.delete(id);
          clearTimeout(cb.to);
          this.inFlight -= cb.bytes;
          this.running--;
          cb.reject(new Error('worker failed'));
        }
      }
      w.terminate();
      this.pump();
    };
    return w;
  }

  private async runFallback(job: PendingJob) {
    try {
      await MeshoptSimplifier.ready;
      const out = runMeshJob(job.buf, MeshoptSimplifier, job.tol, job.most);
      job.resolve(out);
    } catch (err) {
      job.reject(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.inFlight -= job.buf.byteLength;
      this.running--;
      this.pump();
    }
  }
}

const workerPool = new MeshWorkerPool();
const meshMemo = new Map<string, Promise<SimplifiedMesh>>();

const FETCH_CONCURRENCY = 2;
let activeFetches = 0;
const fetchQueue: (() => void)[] = [];

async function withFetchSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeFetches >= FETCH_CONCURRENCY) {
    await new Promise<void>((resolve) => fetchQueue.push(resolve));
  }
  activeFetches += 1;
  try {
    return await fn();
  } finally {
    activeFetches -= 1;
    const next = fetchQueue.shift();
    if (next) next();
  }
}

export function loadPartMesh(
  path: string,
  applyRevision = true,
  tol = 0.15,
  most = 150000
): Promise<SimplifiedMesh> {
  const key = `${applyRevision ? 'P' : 'B'}:${path}|${tol}`;
  const hit = meshMemo.get(key);
  if (hit) return hit;

  const p = (async () => {
    const cached = await idbGet(key);
    if (cached && cached.pos && cached.idx) {
      return cached;
    }
    return withFetchSlot(async () => {
      const url = `/api/stl/raw?path=${encodeURIComponent(path)}&rev=${applyRevision ? '1' : '0'}`;
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${path}`);
      const buf = await resp.arrayBuffer();
      const out = await workerPool.run(buf, tol, most);
      await idbPut(key, out);
      return out;
    });
  })().catch((err) => {
    meshMemo.delete(key);
    throw err;
  });

  meshMemo.set(key, p);
  return p;
}

// ---------- Creased geometry & Piece splitting (ported from doooools) ----------
export function creased(pos: Float32Array, idx: Uint32Array): { P: Float32Array; N: Float32Array } {
  const nt = idx.length / 3;
  const nv = pos.length / 3;
  const fn = new Float32Array(nt * 3);
  const un = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3] * 3,
      b = idx[t * 3 + 1] * 3,
      c = idx[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a],
      uy = pos[b + 1] - pos[a + 1],
      uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a],
      vy = pos[c + 1] - pos[a + 1],
      vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    const l = Math.hypot(x, y, z) || 1;
    fn[t * 3] = x;
    fn[t * 3 + 1] = y;
    fn[t * 3 + 2] = z;
    un[t * 3] = x / l;
    un[t * 3 + 1] = y / l;
    un[t * 3 + 2] = z / l;
  }
  const start = new Uint32Array(nv + 1);
  const list = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) start[idx[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv);
  for (let i = 0; i < idx.length; i++) list[fill[idx[i]]++] = (i / 3) | 0;

  const P = new Float32Array(nt * 9);
  const N = new Float32Array(nt * 9);
  const cos = Math.cos((30 * Math.PI) / 180);
  for (let t = 0; t < nt; t++) {
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k],
        o = t * 9 + k * 3;
      let x = 0,
        y = 0,
        z = 0;
      for (let j = start[v]; j < start[v + 1]; j++) {
        const f = list[j];
        if (un[f * 3] * un[t * 3] + un[f * 3 + 1] * un[t * 3 + 1] + un[f * 3 + 2] * un[t * 3 + 2] >= cos) {
          x += fn[f * 3];
          y += fn[f * 3 + 1];
          z += fn[f * 3 + 2];
        }
      }
      const l = Math.hypot(x, y, z);
      if (l) {
        N[o] = x / l;
        N[o + 1] = y / l;
        N[o + 2] = z / l;
      } else {
        N[o] = un[t * 3];
        N[o + 1] = un[t * 3 + 1];
        N[o + 2] = un[t * 3 + 2];
      }
      P[o] = pos[v * 3];
      P[o + 1] = pos[v * 3 + 1];
      P[o + 2] = pos[v * 3 + 2];
    }
  }
  return { P, N };
}

export interface SplitPieces {
  pos: Float32Array;
  nrm: Int8Array;
  pieces: { tris: number[]; at: number[]; ink: Float32Array; c: number[] }[];
}

export function meshPieces(data: Pick<SimplifiedMesh, 'pos' | 'idx' | 'nrm' | 'ink'>): SplitPieces {
  const { pos, idx, nrm, ink } = data;
  const nv = pos.length / 3;
  const at = new Int32Array(nv);
  const seen = new Map<string, number>();
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(pos[i * 3] * 1000)},${Math.round(pos[i * 3 + 1] * 1000)},${Math.round(pos[i * 3 + 2] * 1000)}`;
    let j = seen.get(k);
    if (j === undefined) {
      j = i;
      seen.set(k, j);
    }
    at[i] = j;
  }
  const up = new Int32Array(nv);
  for (let i = 0; i < nv; i++) up[i] = i;
  const root = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  for (let t = 0; t < idx.length; t += 3) {
    const a = root(at[idx[t]]);
    const b = root(at[idx[t + 1]]);
    up[b] = a;
    const c = root(at[idx[t + 2]]);
    up[c] = a;
  }

  const byRoot = new Map<
    number,
    { tris: number[]; at: number[]; ink: number[]; lo: number[]; hi: number[] }
  >();
  for (let t = 0; t < idx.length; t += 3) {
    const r = root(at[idx[t]]);
    let p = byRoot.get(r);
    if (!p) {
      p = { tris: [], at: [], ink: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] };
      byRoot.set(r, p);
    }
    for (let k = 0; k < 3; k++) {
      const v = idx[t + k];
      p.tris.push(v);
      p.at.push(t + k);
      for (let d = 0; d < 3; d++) {
        const x = pos[v * 3 + d];
        if (x < p.lo[d]) p.lo[d] = x;
        if (x > p.hi[d]) p.hi[d] = x;
      }
    }
  }
  const pieces = [...byRoot.values()];
  if (ink && pieces.length > 0) {
    for (let i = 0; i < ink.length; i += 6) {
      const m = [0, 1, 2].map((d) => (ink[i + d] + ink[i + 3 + d]) / 2);
      const out = (p: { lo: number[]; hi: number[] }) =>
        Math.max(...[0, 1, 2].map((d) => Math.max(p.lo[d] - m[d], m[d] - p.hi[d])));
      pieces.reduce((a, p) => (out(p) < out(a) ? p : a)).ink.push(...ink.subarray(i, i + 6));
    }
  }
  return {
    pos,
    nrm,
    pieces: pieces.map((p) => ({
      tris: p.tris,
      at: p.at,
      ink: new Float32Array(p.ink),
      c: p.lo.map((x, d) => (x + p.hi[d]) / 2),
    })),
  };
}

export function meshPiece(
  split: SplitPieces,
  at: [number, number, number]
): { pos: Float32Array; idx: Uint32Array; nrm: Int8Array; ink: Float32Array } {
  const { pos, nrm, pieces } = split;
  const d2 = (p: { c: number[] }) =>
    (p.c[0] - at[0]) ** 2 + (p.c[1] - at[1]) ** 2 + (p.c[2] - at[2]) ** 2;
  const best = pieces.reduce((a, p) => (d2(p) < d2(a) ? p : a));
  const remap = new Map<number, number>();
  const opos: number[] = [];
  const oidx = new Uint32Array(best.tris.length);
  const onrm = new Int8Array(best.tris.length * 3);
  best.tris.forEach((v, i) => {
    let j = remap.get(v);
    if (j === undefined) {
      j = remap.size;
      remap.set(v, j);
      opos.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]);
    }
    oidx[i] = j;
    if (nrm) onrm.set(nrm.subarray(best.at[i] * 3, best.at[i] * 3 + 3), i * 3);
  });
  return { pos: new Float32Array(opos), idx: oidx, nrm: onrm, ink: best.ink };
}

export function buildBufferGeometry(data: {
  pos: Float32Array;
  idx: Uint32Array;
  nrm?: Int8Array;
  ink?: Float32Array;
}): THREE.BufferGeometry {
  let P: Float32Array, N: Float32Array;
  const { pos, idx, nrm, ink } = data;
  if (nrm && nrm.length === idx.length * 3) {
    P = new Float32Array(idx.length * 3);
    N = new Float32Array(idx.length * 3);
    for (let i = 0; i < idx.length; i++) {
      for (let d = 0; d < 3; d++) {
        P[i * 3 + d] = pos[idx[i] * 3 + d];
        N[i * 3 + d] = nrm[i * 3 + d] / 127;
      }
    }
  } else {
    const res = creased(pos, idx);
    P = res.P;
    N = res.N;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  if (ink) g.userData.ink = ink;
  return g;
}

// ---------- Procedural ISO Hardware Bolt & Rod Geometry (from doooools) ----------
interface HwSpec {
  d: number;
  dk: number;
  k: number;
  s: number;
  t: number;
  L: number;
  kind: string;
}

export function buildHardwareGeometry(
  spec: string,
  hardwareSizes: PlacementsData['hardware_sizes']
): THREE.BufferGeometry | null {
  const m = /^(M(\d+))(?:x([\d.]+))? (\w+)$/.exec(spec);
  if (!m) return null;
  const kind = m[4];
  const sz = kind === 'rod' ? { d: +m[2] } : hardwareSizes?.[kind]?.[m[1]];
  if (!sz) return null;
  const s: HwSpec = {
    d: sz.d,
    dk: sz.dk || sz.d,
    k: sz.k || 0,
    s: sz.s || 2,
    t: sz.t || 1,
    L: +(m[3] || 0),
    kind,
  };

  const rs = s.d / 2,
    L = s.L,
    R = s.dk / 2,
    c = Math.min(0.4, rs * 0.2);
  const tip: [number, number, boolean?][] = [
    [0, -L],
    [rs - c, -L],
    [rs, -L + c],
  ];
  const key = (y: number): [number, number, boolean?][] => [
    [s.s * 0.6, y],
    [s.s / 2, y, true],
    [s.s / 2, y - s.t, true],
    [0, y - s.t - s.s * 0.25],
  ];

  let prof: [number, number, boolean?][] | null = null;
  if (kind === 'button') {
    const dome: [number, number, boolean?][] = [];
    for (let j = 0; j < 6; j++) {
      const a = ((j / 6) * Math.PI) / 2;
      dome.push([
        s.s * 0.6 + (R - s.s * 0.6) * Math.cos(a),
        s.k * (0.18 + 0.82 * Math.sin(a)),
      ]);
    }
    prof = [...tip, [rs, 0], [R, 0], ...dome, ...key(s.k)];
  } else if (kind === 'countersunk') {
    prof = [...tip, [rs, -(R - rs)], [R, 0], ...key(0)];
  } else if (kind === 'socket') {
    prof = [
      ...tip,
      [rs, 0],
      [R, 0],
      [R, s.k - 0.08 * s.dk],
      [R - 0.08 * s.dk, s.k],
      ...key(s.k),
    ];
  } else if (kind === 'hex') {
    prof = [...tip, [rs, 0], [R, 0, true], [R, s.k, true], [0, s.k]];
  } else if (kind === 'nut') {
    prof = [
      [rs, 0],
      [R, 0, true],
      [R, s.k, true],
      [rs, s.k],
      [rs, 0],
    ];
  } else if (kind === 'rod') {
    prof = [
      [0, -L],
      [rs, -L],
      [rs, 0],
      [0, 0],
    ];
  }
  if (!prof) return null;

  const n = 24;
  const pos = new Float32Array(prof.length * n * 3);
  const idx: number[] = [];
  prof.forEach(([r, y, hex], k) => {
    for (let i = 0; i < n; i++) {
      const a = (2 * Math.PI * i) / n;
      const rr = hex ? r / Math.cos(((a + Math.PI / 6) % (Math.PI / 3)) - Math.PI / 6) : r;
      pos.set([rr * Math.cos(a), y, -rr * Math.sin(a)], (k * n + i) * 3);
    }
  });
  for (let k = 0; k + 1 < prof.length; k++) {
    for (let i = 0; i < n; i++) {
      const a = k * n + i,
        b = k * n + ((i + 1) % n);
      idx.push(a, b, b + n, a, b + n, a + n);
    }
  }
  const { P, N } = creased(pos, new Uint32Array(idx));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g;
}
