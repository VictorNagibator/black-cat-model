// Implicit surface modelling: the cat is described as a set of overlapping ellipsoids and
// tapered capsules that melt into each other (smooth union), and the result is turned into a
// single seamless mesh with the "surface nets" algorithm.
//
// Everything here is plain math on arrays (no three.js), so it can also be run in Node.

// ---------- Primitives ----------
// ellipsoid: centre c, radii r, optional rotation `rx` around the x axis
export const ell = (c, r, opts = {}) => ({ t: 0, c, r, cos: Math.cos(opts.rx || 0), sin: Math.sin(opts.rx || 0), ...opts });
// tapered capsule from a (radius ra) to b (radius rb)
export const cap = (a, ra, b, rb, opts = {}) => {
  const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  return { t: 1, a, b, ra, rb, d, l2: d[0] * d[0] + d[1] * d[1] + d[2] * d[2], ...opts };
};

export function primDist(p, x, y, z) {
  if (p.t === 0) {
    x -= p.c[0]; y -= p.c[1]; z -= p.c[2];
    if (p.sin) { const yy = y * p.cos + z * p.sin; z = z * p.cos - y * p.sin; y = yy; }
    const [a, b, c] = p.r;
    const u = x / a, v = y / b, w = z / c;
    const k0 = Math.sqrt(u * u + v * v + w * w);
    const k1 = Math.sqrt((u * u) / (a * a) + (v * v) / (b * b) + (w * w) / (c * c));
    return k1 < 1e-9 ? -Math.min(a, b, c) : (k0 * (k0 - 1)) / k1;
  }
  x -= p.a[0]; y -= p.a[1]; z -= p.a[2];
  const d = p.d;
  const t = Math.min(1, Math.max(0, (x * d[0] + y * d[1] + z * d[2]) / p.l2));
  x -= d[0] * t; y -= d[1] * t; z -= d[2] * t;
  return Math.sqrt(x * x + y * y + z * z) - (p.ra + (p.rb - p.ra) * t);
}

export const smin = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
export const smax = (a, b, k) => -smin(-a, -b, k);

// ---------- Field ----------
// `prims` are joined within their group `g` using each primitive's blend radius `k`; groups are
// then joined with `groupK(x, y, z)`. `carves` are subtracted at the end.
export class Field {
  constructor(prims, carves = [], groupK = () => 0.05) {
    this.prims = prims; this.carves = carves; this.groupK = groupK;
  }

  // primitives that can matter within `rad` of a point; null if the surface is out of reach
  near(x, y, z, rad) {
    const ds = this.prims.map((p) => primDist(p, x, y, z));
    // a volume can only take part in a blend if it is within its own blend radius of the surface
    const dMin = Math.min(...ds), reach = rad * 1.5;
    const list = this.prims.filter((p, i) => ds[i] < dMin + 2.3 * rad + Math.max(p.k, 0.06));
    const carves = this.carves.filter((p) => primDist(p, x, y, z) < reach + 0.1);
    const d = this.dist({ list, carves }, x, y, z);
    if (Math.abs(d) > reach + (carves.length ? 0.1 : 0)) return null;
    return { list, carves };
  }

  dist(set, x, y, z) {
    let d0 = 1e3, d1 = 1e3;
    for (const p of set.list) {
      const d = primDist(p, x, y, z);
      if (p.g) d1 = d1 > 999 ? d : smin(d1, d, p.k); else d0 = d0 > 999 ? d : smin(d0, d, p.k);
    }
    let d = d1 > 999 ? d0 : d0 > 999 ? d1 : smin(d0, d1, this.groupK(x, y, z));
    for (const p of set.carves) d = smax(d, -primDist(p, x, y, z), p.k);
    return d;
  }
}

// ---------- Meshing ----------
// grid axis made of pieces [end, step]; the piece count is padded to a multiple of `block`
export function axis(start, pieces, block) {
  const a = [start];
  for (const [end, step] of pieces) {
    const from = a[a.length - 1], n = Math.max(1, Math.round((end - from) / step));
    for (let i = 1; i <= n; i++) a.push(from + ((end - from) * i) / n);
  }
  const last = a[a.length - 1] - a[a.length - 2];
  while ((a.length - 1) % block) a.push(a[a.length - 1] + last);
  return a;
}

// Surface nets on a non-uniform grid that is mirror-symmetric in x. `half` holds the
// coordinates for x >= 0. Only blocks of cells close to the surface are evaluated.
export function polygonize(field, half, ys, zs, B = 8) {
  const m = half.length - 1;
  const xs = [...half.slice(1).reverse().map((v) => -v), ...half];
  const nx = xs.length, ny = ys.length, nz = zs.length;
  const N = (i, j, k) => (k * ny + j) * nx + i;
  const val = new Float32Array(nx * ny * nz).fill(NaN);
  const blocks = [];
  for (let bz = 0; bz < nz - 1; bz += B) for (let by = 0; by < ny - 1; by += B) for (let bx = m; bx < nx - 1; bx += B) {
    const x0 = xs[bx], x1 = xs[bx + B], y0 = ys[by], y1 = ys[by + B], z0 = zs[bz], z1 = zs[bz + B];
    const rad = 0.5 * Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const set = field.near((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, rad);
    if (!set) continue;
    for (let k = bz; k <= bz + B; k++) for (let j = by; j <= by + B; j++) for (let i = bx; i <= bx + B; i++) {
      const id = N(i, j, k);
      if (val[id] === val[id]) continue;
      val[id] = val[N(nx - 1 - i, j, k)] = field.dist(set, xs[i], ys[j], zs[k]);
    }
    blocks.push([bx, by, bz], [2 * m - bx - B, by, bz]);
  }

  // one vertex per cell crossed by the surface: the average of its edge crossings
  const cell = new Int32Array(nx * ny * nz).fill(-1);
  const pos = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  const twin = []; // index of the mirrored vertex, or -1 for the ones on the left half
  for (const [bx, by, bz] of blocks) for (let k = bz; bx >= m && k < bz + B; k++) for (let j = by; j < by + B; j++) for (let i = bx; i < bx + B; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { v[c] = val[N(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))]; if (v[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let x = 0, y = 0, z = 0, n = 0;
    for (const [a, b] of EDGES) {
      if (v[a] < 0 === v[b] < 0) continue;
      const t = v[a] / (v[a] - v[b]);
      x += (a & 1) + ((b & 1) - (a & 1)) * t;
      y += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      z += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      n++;
    }
    cell[N(i, j, k)] = pos.length / 3;
    const px = xs[i] + (xs[i + 1] - xs[i]) * (x / n), py = ys[j] + (ys[j + 1] - ys[j]) * (y / n), pz = zs[k] + (zs[k + 1] - zs[k]) * (z / n);
    pos.push(px, py, pz); twin.push(-1);
    cell[N(nx - 2 - i, j, k)] = pos.length / 3;
    pos.push(-px, py, pz); twin.push(pos.length / 3 - 2);
  }

  // one quad per grid edge crossed by the surface
  const index = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) index.push(a, c, b, a, d, c); else index.push(a, b, c, a, c, d);
  };
  for (const [bx, by, bz] of blocks) for (let k = bz; k < bz + B; k++) for (let j = by; j < by + B; j++) for (let i = bx; i < bx + B; i++) {
    const s = val[N(i, j, k)] < 0;
    if (j && k && s !== val[N(i + 1, j, k)] < 0) quad(cell[N(i, j - 1, k - 1)], cell[N(i, j, k - 1)], cell[N(i, j, k)], cell[N(i, j - 1, k)], !s);
    if (i && k && s !== val[N(i, j + 1, k)] < 0) quad(cell[N(i - 1, j, k - 1)], cell[N(i - 1, j, k)], cell[N(i, j, k)], cell[N(i, j, k - 1)], !s);
    if (i && j && s !== val[N(i, j, k + 1)] < 0) quad(cell[N(i - 1, j - 1, k)], cell[N(i, j - 1, k)], cell[N(i, j, k)], cell[N(i - 1, j, k)], !s);
  }

  // slide the vertices onto the exact surface and take the normals from the field gradient
  const count = pos.length / 3;
  const position = new Float32Array(pos), normal = new Float32Array(count * 3);
  const sets = new Array(count), cache = new Map(), Q = 0.1, E = 0.004;
  for (let i = 0; i < count; i++) {
    if (twin[i] >= 0) {
      const t = twin[i] * 3;
      position.set([-position[t], position[t + 1], position[t + 2]], i * 3); normal.set([-normal[t], normal[t + 1], normal[t + 2]], i * 3);
      continue;
    }
    let x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
    const key = Math.round(x / Q) + ',' + Math.round(y / Q) + ',' + Math.round(z / Q);
    let set = cache.get(key);
    if (set === undefined) { set = field.near(Math.round(x / Q) * Q, Math.round(y / Q) * Q, Math.round(z / Q) * Q, Q * 0.87); cache.set(key, set); }
    if (!set) set = { list: field.prims, carves: field.carves };
    sets[i] = set;
    let gx, gy, gz;
    for (let it = 0; it < 2; it++) {
      gx = field.dist(set, x + E, y, z) - field.dist(set, x - E, y, z);
      gy = field.dist(set, x, y + E, z) - field.dist(set, x, y - E, z);
      gz = field.dist(set, x, y, z + E) - field.dist(set, x, y, z - E);
      const l = Math.hypot(gx, gy, gz) || 1;
      gx /= l; gy /= l; gz /= l;
      if (it === 1) break;
      for (let s = 0; s < 2; s++) {
        const d = Math.max(-0.012, Math.min(0.012, field.dist(set, x, y, z)));
        x -= gx * d; y -= gy * d; z -= gz * d;
      }
    }
    position.set([x, y, z], i * 3); normal.set([gx, gy, gz], i * 3);
  }
  return { position, normal, index, sets, count, twin };
}
