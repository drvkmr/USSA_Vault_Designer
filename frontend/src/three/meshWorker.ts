import { MeshoptSimplifier } from 'meshoptimizer';

export interface SimplifiedMesh {
  pos: Float32Array;
  idx: Uint32Array;
  nrm: Int8Array;
  ink: Float32Array;
  src: number;
  kept: number;
  tris: number;
  err: number;
}

/**
 * Exact MIT-licensed manifold-preserving STL simplifier & creased normal extractor
 * ported from doooools/vault-print-planner (meshJob).
 */
export function runMeshJob(
  buf: ArrayBuffer,
  MS: typeof MeshoptSimplifier,
  tol = 0.15,
  most = 150000
): SimplifiedMesh {
  const dv = new DataView(buf);
  const n = buf.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const bin = 84 + n * 50 === buf.byteLength;
  let raw: Float32Array | null = null;
  if (!bin) {
    const nums = new TextDecoder().decode(buf).match(/vertex\s+\S+\s+\S+\s+\S+/g) || [];
    raw = new Float32Array(nums.length * 3);
    nums.forEach((v, i) => {
      v.split(/\s+/)
        .slice(1)
        .forEach((x, k) => {
          raw![i * 3 + k] = +x;
        });
    });
  }
  const rawBits = raw ? new Uint32Array(raw.buffer) : null;
  const nv = bin ? n * 3 : raw!.length / 3;

  const hash = (a: number, b: number, c: number) =>
    Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791);
  let cap = 1 << 16;
  let keys = new Int32Array(cap).fill(-1);
  let pb = new Uint32Array(3 * (cap >> 1));
  let count = 0;
  const idx = new Uint32Array(nv);

  for (let v = 0; v < nv; v++) {
    if (count >= cap >> 1) {
      const nc = cap * 2;
      const nk = new Int32Array(nc).fill(-1);
      const np = new Uint32Array(3 * (nc >> 1));
      np.set(pb.subarray(0, count * 3));
      for (let j = 0; j < count; j++) {
        let h = hash(np[j * 3], np[j * 3 + 1], np[j * 3 + 2]) & (nc - 1);
        while (nk[h] >= 0) h = (h + 1) & (nc - 1);
        nk[h] = j;
      }
      cap = nc;
      keys = nk;
      pb = np;
    }
    let a: number, b: number, c: number;
    if (bin) {
      const o = 96 + ((v / 3) | 0) * 50 + (v % 3) * 12;
      a = dv.getUint32(o, true);
      b = dv.getUint32(o + 4, true);
      c = dv.getUint32(o + 8, true);
    } else {
      a = rawBits![v * 3];
      b = rawBits![v * 3 + 1];
      c = rawBits![v * 3 + 2];
    }
    let h = hash(a, b, c) & (cap - 1);
    for (;;) {
      const j = keys[h];
      if (j < 0) {
        keys[h] = count;
        pb[count * 3] = a;
        pb[count * 3 + 1] = b;
        pb[count * 3 + 2] = c;
        idx[v] = count++;
        break;
      }
      if (pb[j * 3] === a && pb[j * 3 + 1] === b && pb[j * 3 + 2] === c) {
        idx[v] = j;
        break;
      }
      h = (h + 1) & (cap - 1);
    }
  }
  // Free hash table
  keys = new Int32Array(0);
  if (!count) throw new Error('no shape in STL');
  const pts = new Float32Array(pb.buffer, 0, count * 3);

  const tidy = (ix: Uint32Array, len: number) => {
    const size = 1 << Math.ceil(Math.log2((len / 3) * 2 + 2));
    const tab = new Int32Array(size).fill(-1);
    const gone = new Uint8Array(len / 3);
    let n3 = 0;
    for (let t = 0; t < len; t += 3) {
      let p = ix[t],
        q = ix[t + 1],
        r = ix[t + 2];
      if (p === q || q === r || p === r) continue;
      if (q < p && q < r) {
        const s = p;
        p = q;
        q = r;
        r = s;
      } else if (r < p && r < q) {
        const s = r;
        r = q;
        q = p;
        p = s;
      }
      const lo = q < r ? q : r;
      const hi = q < r ? r : q;
      let h = (Math.imul(p, 73856093) ^ Math.imul(lo, 19349663) ^ Math.imul(hi, 83492791)) & (size - 1);
      let dup = -1;
      for (;;) {
        const f = tab[h];
        if (f < 0) break;
        if (ix[f] === p && (ix[f + 1] === q || ix[f + 1] === r) && (ix[f + 2] === q || ix[f + 2] === r)) {
          dup = f;
          break;
        }
        h = (h + 1) & (size - 1);
      }
      if (dup >= 0) {
        if (ix[dup + 1] !== q) gone[dup / 3] = 1;
        continue;
      }
      tab[h] = n3;
      ix[n3] = p;
      ix[n3 + 1] = q;
      ix[n3 + 2] = r;
      n3 += 3;
    }
    let m = 0;
    for (let f = 0; f < n3; f += 3) {
      if (!gone[f / 3]) {
        ix[m] = ix[f];
        ix[m + 1] = ix[f + 1];
        ix[m + 2] = ix[f + 2];
        m += 3;
      }
    }
    return m;
  };

  const nt = tidy(idx, nv) / 3;
  const kept = idx.subarray(0, nt * 3);

  const start = new Uint32Array(count + 1);
  const list = new Uint32Array(nt * 3);
  for (let i = 0; i < nt * 3; i++) start[kept[i] + 1]++;
  for (let v = 0; v < count; v++) start[v + 1] += start[v];
  const fill = start.slice(0, count);
  for (let i = 0; i < nt * 3; i++) list[fill[kept[i]]++] = (i / 3) | 0;

  const fn = new Float64Array(3);
  const face = (f: number) => {
    const p = kept[f * 3] * 3,
      q = kept[f * 3 + 1] * 3,
      r = kept[f * 3 + 2] * 3;
    const ux = pts[q] - pts[p],
      uy = pts[q + 1] - pts[p + 1],
      uz = pts[q + 2] - pts[p + 2];
    const vx = pts[r] - pts[p],
      vy = pts[r + 1] - pts[p + 1],
      vz = pts[r + 2] - pts[p + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z);
    const wx = vx - ux,
      wy = vy - uy,
      wz = vz - uz;
    const longest = Math.max(
      ux * ux + uy * uy + uz * uz,
      vx * vx + vy * vy + vz * vz,
      wx * wx + wy * wy + wz * wz
    );
    fn[0] = x / l;
    fn[1] = y / l;
    fn[2] = z / l;
    return l / Math.sqrt(longest) < 0.002 ? 0 : l / 2;
  };

  const cos = Math.cos((30 * Math.PI) / 180);
  let ink = new Float32Array(1 << 12);
  let ni = 0;
  for (let f = 0; f < nt; f++) {
    for (let k = 0; k < 3; k++) {
      const p = kept[f * 3 + k],
        q = kept[f * 3 + ((k + 1) % 3)];
      let g = -1,
        two = false;
      for (let j = start[p]; j < start[p + 1]; j++) {
        const h = list[j];
        if (h === f) continue;
        if (kept[h * 3] === q || kept[h * 3 + 1] === q || kept[h * 3 + 2] === q) {
          if (g >= 0) two = true;
          g = h;
        }
      }
      if (g < f || two) continue;
      if (!face(f)) continue;
      const ax = fn[0],
        ay = fn[1],
        az = fn[2];
      if (!face(g) || ax * fn[0] + ay * fn[1] + az * fn[2] >= cos) continue;
      if (ni + 6 > ink.length) {
        const b = new Float32Array(ink.length * 2);
        b.set(ink);
        ink = b;
      }
      ink[ni++] = pts[p * 3];
      ink[ni++] = pts[p * 3 + 1];
      ink[ni++] = pts[p * 3 + 2];
      ink[ni++] = pts[q * 3];
      ink[ni++] = pts[q * 3 + 1];
      ink[ni++] = pts[q * 3 + 2];
    }
  }

  let e = tol;
  let out: Uint32Array = kept;
  if (tol > 0) {
    for (let pass = 0; pass < 4; pass++, e *= 3) {
      out = MS.simplify(kept, pts, 3, Math.min(kept.length, 3 * 500), e, ['ErrorAbsolute', 'Prune'])[0];
      if (!most || out.length <= 3 * most) break;
    }
    out = out.subarray(0, tidy(out, out.length));
  }

  const nc = out.length;
  const nxt = (c: number) => c - (c % 3) + ((c + 1) % 3);
  const byEdge = (at: (c: number) => number) => {
    const size = 1 << Math.ceil(Math.log2(nc + 2));
    const tab = new Int32Array(size).fill(-1);
    const nx = new Int32Array(nc).fill(-1);
    const last = new Int32Array(nc);
    const first: number[] = [];
    for (let c = 0; c < nc; c++) {
      const p = at(c),
        q = at(nxt(c)),
        lo = p < q ? p : q,
        hi = p < q ? q : p;
      let h = (Math.imul(lo, 73856093) ^ Math.imul(hi, 19349663)) & (size - 1);
      for (;;) {
        const g = tab[h];
        if (g < 0) {
          tab[h] = c;
          last[c] = c;
          first.push(c);
          break;
        }
        const a = at(g),
          b = at(nxt(g));
        if ((a === lo && b === hi) || (a === hi && b === lo)) {
          nx[last[g]] = c;
          last[g] = c;
          break;
        }
        h = (h + 1) & (size - 1);
      }
    }
    return { nx, first };
  };

  const up = new Int32Array(nc);
  const mate = new Int32Array(nc).fill(-1);
  for (let i = 0; i < nc; i++) up[i] = i;
  const root = (i: number) => {
    while (up[i] !== i) i = up[i] = up[up[i]];
    return i;
  };
  const join = (a: number, b: number) => {
    a = root(a);
    b = root(b);
    if (a !== b) {
      if (a < b) up[b] = a;
      else up[a] = b;
    }
  };
  const pair = (c: number, d: number) => {
    mate[c] = d;
    mate[d] = c;
    if (out[c] === out[nxt(d)]) {
      join(c, nxt(d));
      join(nxt(c), d);
    } else {
      join(c, d);
      join(nxt(c), nxt(d));
    }
  };

  if (tol > 0) {
    const { nx, first } = byEdge((c) => out[c]);
    for (const f0 of first) {
      const d = nx[f0];
      if (d < 0) continue;
      if (nx[d] < 0) {
        pair(f0, d);
        continue;
      }
      const a = out[f0] * 3,
        b = out[nxt(f0)] * 3;
      const dx = pts[b] - pts[a],
        dy = pts[b + 1] - pts[a + 1],
        dz = pts[b + 2] - pts[a + 2];
      const d2 = dx * dx + dy * dy + dz * dz || 1;
      let ux = 0,
        uy = 0,
        uz = 0,
        vx = 0,
        vy = 0,
        vz = 0;
      const ang: { c: number; t: number; fwd: boolean }[] = [];
      for (let c = f0; c >= 0; c = nx[c]) {
        const o = out[c - (c % 3) + ((c + 2) % 3)] * 3;
        let wx = pts[o] - pts[a],
          wy = pts[o + 1] - pts[a + 1],
          wz = pts[o + 2] - pts[a + 2];
        const s = (wx * dx + wy * dy + wz * dz) / d2;
        wx -= s * dx;
        wy -= s * dy;
        wz -= s * dz;
        if (c === f0) {
          const l = Math.hypot(wx, wy, wz) || 1,
            dl = Math.sqrt(d2);
          ux = wx / l;
          uy = wy / l;
          uz = wz / l;
          vx = (dy * uz - dz * uy) / dl;
          vy = (dz * ux - dx * uz) / dl;
          vz = (dx * uy - dy * ux) / dl;
        }
        ang.push({
          c,
          t: Math.atan2(wx * vx + wy * vy + wz * vz, wx * ux + wy * uy + wz * uz),
          fwd: out[c] * 3 === a,
        });
      }
      ang.sort((p, q) => p.t - q.t);
      const num = ang.length,
        used = new Uint8Array(num);
      for (let i = 0; i < num; i++) {
        const j = (i + 1) % num;
        if (!ang[i].fwd && ang[j].fwd && !used[i] && !used[j]) {
          used[i] = used[j] = 1;
          pair(ang[i].c, ang[j].c);
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < num; i++) {
          if (!used[i]) {
            for (let j = 1; j < num; j++) {
              const q = (i + j) % num;
              if (!used[q] && (pass || ang[q].fwd !== ang[i].fwd)) {
                used[i] = used[q] = 1;
                pair(ang[i].c, ang[q].c);
                break;
              }
            }
          }
        }
      }
    }
  }

  const vid = new Int32Array(nc).fill(-1);
  const ov: number[] = [];
  const xp: number[] = [];
  if (tol > 0) {
    for (let c = 0; c < nc; c++) {
      const r = root(c);
      if (vid[r] < 0) {
        vid[r] = ov.length;
        ov.push(out[r]);
      }
      vid[c] = vid[r];
    }
  } else {
    const seen = new Int32Array(count).fill(-1);
    for (let c = 0; c < nc; c++) {
      const v = out[c];
      if (seen[v] < 0) {
        seen[v] = ov.length;
        ov.push(v);
      }
      vid[c] = seen[v];
    }
  }

  const cut = new Int32Array(nc).fill(-1);
  if (tol > 0) {
    const { nx, first } = byEdge((c) => vid[c]);
    for (const f0 of first) {
      if (nx[f0] >= 0 && nx[nx[f0]] >= 0) {
        for (let c = f0; c >= 0; c = nx[c]) {
          if (c === f0 || c === mate[f0] || cut[c] >= 0) continue;
          const a = out[c] * 3,
            b = out[nxt(c)] * 3,
            mid = ov.length;
          ov.push(-1);
          xp.push((pts[a] + pts[b]) / 2, (pts[a + 1] + pts[b + 1]) / 2, (pts[a + 2] + pts[b + 2]) / 2);
          cut[c] = mid;
          if (mate[c] >= 0) cut[mate[c]] = mid;
        }
      }
    }
  }

  const tri: number[] = [];
  for (let f = 0; f < nc; f += 3) {
    if (cut[f] < 0 && cut[f + 1] < 0 && cut[f + 2] < 0) {
      tri.push(vid[f], vid[f + 1], vid[f + 2]);
      continue;
    }
    const ring: number[] = [];
    for (let k = 0; k < 3; k++) {
      ring.push(vid[f + k]);
      if (cut[f + k] >= 0) ring.push(cut[f + k]);
    }
    if (ring.length === 4) {
      let i = 0;
      while (ov[ring[i]] >= 0) i++;
      tri.push(ring[(i + 3) % 4], ring[i], ring[(i + 2) % 4], ring[i], ring[(i + 1) % 4], ring[(i + 2) % 4]);
      continue;
    }
    const o = ov.length;
    ov.push(-1);
    for (let d = 0; d < 3; d++) {
      xp.push((pts[out[f] * 3 + d] + pts[out[f + 1] * 3 + d] + pts[out[f + 2] * 3 + d]) / 3);
    }
    for (let i = 0; i < ring.length; i++) tri.push(ring[i], ring[(i + 1) % ring.length], o);
  }

  const m = ov.length;
  const oidx = new Uint32Array(tri);
  const opos = new Float32Array(m * 3);
  for (let i = 0, x = 0; i < m; i++) {
    if (ov[i] >= 0) opos.set(pts.subarray(ov[i] * 3, ov[i] * 3 + 3), i * 3);
    else {
      opos[i * 3] = xp[x++];
      opos[i * 3 + 1] = xp[x++];
      opos[i * 3 + 2] = xp[x++];
    }
  }

  const T = oidx.length / 3;
  const fa = new Float32Array(T * 4);
  const thin = new Uint8Array(T);
  const wide = 2 * e;
  for (let t = 0; t < T; t++) {
    const p = oidx[t * 3] * 3,
      q = oidx[t * 3 + 1] * 3,
      r = oidx[t * 3 + 2] * 3;
    const ux = opos[q] - opos[p],
      uy = opos[q + 1] - opos[p + 1],
      uz = opos[q + 2] - opos[p + 2];
    const vx = opos[r] - opos[p],
      vy = opos[r + 1] - opos[p + 1],
      vz = opos[r + 2] - opos[p + 2];
    const x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx;
    const l = Math.sqrt(x * x + y * y + z * z);
    const wx = vx - ux,
      wy = vy - uy,
      wz = vz - uz;
    if (!l) {
      thin[t] = 2;
      continue;
    }
    fa[t * 4] = x / l;
    fa[t * 4 + 1] = y / l;
    fa[t * 4 + 2] = z / l;
    fa[t * 4 + 3] = l / 2;
    thin[t] =
      tol > 0 &&
      l * l <
        wide *
          wide *
          Math.max(
            ux * ux + uy * uy + uz * uz,
            vx * vx + vy * vy + vz * vz,
            wx * wx + wy * wy + wz * wz
          )
        ? 1
        : 0;
  }

  const ost = new Uint32Array(m + 1);
  const ols = new Uint32Array(T * 3);
  for (let i = 0; i < T * 3; i++) ost[oidx[i] + 1]++;
  for (let v = 0; v < m; v++) ost[v + 1] += ost[v];
  {
    const oFill = ost.slice(0, m);
    for (let i = 0; i < T * 3; i++) ols[oFill[oidx[i]]++] = (i / 3) | 0;
  }

  const nrm = new Int8Array(T * 9);
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < 3; k++) {
      const v = oidx[t * 3 + k];
      let x = fa[t * 4],
        y = fa[t * 4 + 1],
        z = fa[t * 4 + 2],
        sx = 0,
        sy = 0,
        sz = 0;
      if (thin[t]) {
        let best = -1,
          g0 = -1,
          sg = 1;
        for (let j = ost[v]; j < ost[v + 1]; j++) {
          const g = ols[j];
          if (thin[g]) continue;
          const d =
            thin[t] === 2 ? fa[g * 4 + 3] : fa[g * 4] * x + fa[g * 4 + 1] * y + fa[g * 4 + 2] * z;
          if (Math.abs(d) > best) {
            best = Math.abs(d);
            g0 = g;
            sg = d < 0 ? -1 : 1;
          }
        }
        if (g0 >= 0) {
          x = sg * fa[g0 * 4];
          y = sg * fa[g0 * 4 + 1];
          z = sg * fa[g0 * 4 + 2];
        }
      }
      for (let j = ost[v]; j < ost[v + 1]; j++) {
        const g = ols[j] * 4;
        if (fa[g] * x + fa[g + 1] * y + fa[g + 2] * z >= cos) {
          sx += fa[g] * fa[g + 3];
          sy += fa[g + 1] * fa[g + 3];
          sz += fa[g + 2] * fa[g + 3];
        }
      }
      let sl = Math.sqrt(sx * sx + sy * sy + sz * sz);
      if (!sl) {
        sx = x;
        sy = y;
        sz = z;
        sl = 1;
      }
      const o = (t * 3 + k) * 3;
      nrm[o] = Math.round((sx / sl) * 127);
      nrm[o + 1] = Math.round((sy / sl) * 127);
      nrm[o + 2] = Math.round((sz / sl) * 127);
    }
  }

  return {
    pos: opos,
    idx: oidx,
    nrm,
    ink: ink.slice(0, ni),
    src: nv / 3,
    kept: nt,
    tris: T,
    err: e,
  };
}

// Worker listener when spawned via `new Worker(...)`
const ctx = self as unknown as {
  postMessage?: (msg: unknown, transfer: Transferable[]) => void;
  onmessage?: (e: MessageEvent<{ id: number; buf: ArrayBuffer; tol: number; most: number }>) => void;
};

if (typeof document === 'undefined' && typeof self !== 'undefined' && typeof ctx.postMessage === 'function') {
  ctx.onmessage = async (e) => {
    const { id, buf, tol, most } = e.data;
    try {
      await MeshoptSimplifier.ready;
      const out = runMeshJob(buf, MeshoptSimplifier, tol, most);
      ctx.postMessage!(
        { id, out },
        [out.pos.buffer, out.idx.buffer, out.nrm.buffer, out.ink.buffer]
      );
    } catch (err) {
      ctx.postMessage!({ id, err: String(err instanceof Error ? err.message : err) }, []);
    }
  };
}
