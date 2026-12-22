// Anatomy of the cat in the rest pose (standing, floor at y = 0, looking along +z, her left is +x):
// the skeleton, the volumes that make up the body, and the skin mesh generated from them.
// 1 unit is roughly 14 cm. No three.js here, only plain data and math.
import { ell, cap, primDist, Field, axis, polygonize } from './sdf.js';

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const step = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dist3 = (x, y, z, p) => Math.hypot(x - p[0], y - p[1], z - p[2]);
const norm = (v) => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

// ---------- Skeleton ----------
// name: [parent, rest position]. All rest rotations are identity.
export const HEAD_C = [0, 1.9, 1.45]; // centre of the head
export const HEAD_S = 1.13;             // head size; all head coordinates below are given for size 1
export const JAW_OPEN = 0.42;            // the mouth is modelled open by this angle and closed by the rig
const h = (x, y, z) => [HEAD_C[0] + x * HEAD_S, HEAD_C[1] + y * HEAD_S, HEAD_C[2] + z * HEAD_S];
const hr = (r, y, z) => (y === undefined ? r * HEAD_S : [r * HEAD_S, y * HEAD_S, z * HEAD_S]); // head-space radii
export const TMJ = h(0, -0.1, -0.02);    // jaw hinge
export const EYE = { x: 0.196, y: 0.045, z: 0.206, r: 0.1, yaw: 0.3 };

export const BONES = {
  torso: [null, [0, 1.34, 0]],
  lumbar: ['torso', [0, 1.38, -0.36]],
  pelvis: ['lumbar', [0, 1.38, -0.7]],
  thorax: ['torso', [0, 1.34, 0.3]],
  chest: ['thorax', [0, 1.36, 0.6]],
  neck1: ['chest', [0, 1.45, 0.88]],
  neck2: ['neck1', [0, 1.62, 1.06]],
  head: ['neck2', [0, 1.8, 1.23]],
  jaw: ['head', TMJ],
};
for (const [n, s] of [['L', 1], ['R', -1]]) {
  Object.assign(BONES, {
    ['ear' + n]: ['head', h(0.245 * s, 0.272, 0.0)],
    // front leg: shoulder blade, shoulder, elbow, wrist, toes; *h are helpers that take half of
    // a joint's rotation and keep the skin from collapsing when the joint is bent hard
    ['sc' + n]: ['chest', [0.13 * s, 1.58, 0.64]],
    ['sh' + n]: ['sc' + n, [0.2 * s, 1.14, 0.93]],
    ['el' + n]: ['sh' + n, [0.215 * s, 0.8, 0.6]],
    ['elh' + n]: ['sh' + n, [0.215 * s, 0.8, 0.6]],
    ['wr' + n]: ['el' + n, [0.205 * s, 0.2, 0.68]],
    ['paw' + n]: ['wr' + n, [0.205 * s, 0.1, 0.75]],
    // hind leg: hip, knee, hock, toes
    ['hp' + n]: ['pelvis', [0.18 * s, 1.27, -0.76]],
    ['hph' + n]: ['pelvis', [0.18 * s, 1.27, -0.76]],
    ['kn' + n]: ['hp' + n, [0.23 * s, 0.82, -0.4]],
    ['knh' + n]: ['hp' + n, [0.23 * s, 0.82, -0.4]],
    ['hk' + n]: ['kn' + n, [0.2 * s, 0.46, -0.98]],
    ['ft' + n]: ['hk' + n, [0.2 * s, 0.1, -0.88]],
  });
}
export const TAIL_N = 16, TAIL_SEG = 0.135;
for (let i = 0; i < TAIL_N; i++) BONES['tail' + i] = [i ? 'tail' + (i - 1) : 'pelvis', [0, 1.5, -1.0 - i * TAIL_SEG]];

export const BONE_NAMES = Object.keys(BONES);
const BI = Object.fromEntries(BONE_NAMES.map((n, i) => [n, i]));

// smooth partition of unity along a chain of bones: [[parameter, bone], ...]
const chain = (list, t) => {
  if (t <= list[0][0]) return [[list[0][1], 1]];
  for (let i = 1; i < list.length; i++) if (t < list[i][0]) {
    const w = step(t, list[i - 1][0], list[i][0]);
    return [[list[i - 1][1], 1 - w], [list[i][1], w]];
  }
  return [[list[list.length - 1][1], 1]];
};
// spine: each bone owns the stretch behind / in front of its joint
const SPINE = [[-0.86, BI.pelvis], [-0.52, BI.lumbar], [-0.03, BI.torso], [0.42, BI.thorax], [0.78, BI.chest]];
const spine = (x, y, z) => chain(SPINE, z);
const NECK_A = BONES.chest[1], NECK_D = norm([0, 0.5, 0.68]);
const NECK = [[0.22, BI.chest], [0.44, BI.neck1], [0.64, BI.neck2], [0.84, BI.head]];
const neck = (x, y, z) => chain(NECK, (y - NECK_A[1]) * NECK_D[1] + (z - NECK_A[2]) * NECK_D[2]);
const tailSkin = (x, y, z) => {
  const t = (-1.0 - z) / TAIL_SEG - 0.5;
  if (t < 0) return [[BI.pelvis, step(-t, 0, 1.2)], [BI.tail0, 1 - step(-t, 0, 1.2)]];
  const i = Math.min(TAIL_N - 1, Math.floor(t)), f = clamp(t - i, 0, 1);
  return [[BI['tail' + i], 1 - f], [BI['tail' + Math.min(TAIL_N - 1, i + 1)], f]];
};

// ---------- Volumes ----------
// k: blend radius, s: softness of the skin weights, skin: bone name or weight function,
// dir: hair growth direction, len: coat thickness, part: what a click on it means
const BACK = [0, -0.1, -1];
const prims = [
  // trunk
  ell([0, 1.245, 0.43], [0.335, 0.425, 0.56], { k: 0.16, s: 0.12, skin: spine, dir: BACK, len: 0.056, part: 'body', rx: 0.06 }),
  ell([0, 1.17, 0.76], [0.285, 0.355, 0.33], { k: 0.16, s: 0.1, skin: spine, dir: [0, -0.85, -0.4], len: 0.085, part: 'body' }),
  ell([0, 1.165, -0.08], [0.365, 0.415, 0.57], { k: 0.16, s: 0.12, skin: spine, dir: BACK, len: 0.062, part: 'body' }),
  ell([0, 1.275, -0.46], [0.345, 0.355, 0.42], { k: 0.15, s: 0.12, skin: spine, dir: BACK, len: 0.064, part: 'body' }),
  ell([0, 1.33, -0.76], [0.3, 0.295, 0.33], { k: 0.13, s: 0.1, skin: spine, dir: [0, -0.25, -1], len: 0.07, part: 'body' }),
  // neck
  cap([0, 1.43, 0.76], 0.315, [0, 1.8, 1.23], 0.3, { k: 0.17, s: 0.09, skin: neck, dir: [0, -0.62, -0.75], len: 0.075, part: 'body' }),
  cap([0, 1.36, 0.93], 0.25, [0, 1.68, 1.27], 0.2, { k: 0.16, s: 0.09, skin: neck, dir: [0, -0.85, -0.4], len: 0.075, part: 'body' }),
  // head
  ell(h(0, 0.03, -0.05), hr(0.37, 0.252, 0.36), { k: 0.1, s: 0.05, skin: 'head', len: 0.034, part: 'head' }),
  ell(h(0, 0.105, 0.12), hr(0.318, 0.168, 0.215), { k: 0.1, s: 0.05, skin: 'head', len: 0.026, part: 'head' }),
  cap(h(0, 0.055, 0.255), hr(0.1), h(0, -0.055, 0.392), hr(0.064), { k: 0.075, s: 0.05, skin: 'head', len: 0.012, part: 'head' }),
  ell(h(0, -0.11, 0.265), hr(0.145, 0.1, 0.15), { k: 0.07, s: 0.04, skin: 'head', len: 0.016, part: 'nose' }),
  // tail
  cap([0, 1.46, -0.92], 0.14, [0, 1.5, -1.3], 0.088, { k: 0.12, s: 0.06, skin: tailSkin, dir: [0, 0, -1], len: 0.06, part: 'tail' }),
  cap([0, 1.5, -1.3], 0.088, [0, 1.5, -1.0 - TAIL_N * TAIL_SEG + 0.06], 0.062, { k: 0.03, s: 0.06, skin: tailSkin, dir: [0, 0, -1], len: 0.075, part: 'tail' }),
];
for (const [n, s] of [['L', 1], ['R', -1]]) {
  const X = (x, y, z) => [x * s, y, z];
  prims.push(
    // cheeks, cheekbones, whisker pads
    ell(h(0.195 * s, -0.085, 0.04), hr(0.182, 0.185, 0.24), { k: 0.11, s: 0.05, skin: 'head', len: 0.04, part: 'head' }),
    ell(h(0.205 * s, 0.165, -0.03), hr(0.14, 0.105, 0.17), { k: 0.09, s: 0.05, skin: 'head', len: 0.03, part: 'head' }), // corner of the skull under the ear
    ell(h(0.25 * s, 0.01, 0.1), hr(0.118, 0.115, 0.16), { k: 0.09, s: 0.05, skin: 'head', len: 0.026, part: 'head' }),
    ell(h(0.082 * s, -0.147, 0.33), hr(0.107, 0.082, 0.112), { k: 0.03, s: 0.04, skin: 'head', len: 0.015, part: 'nose' }),
    // lower jaw (modelled open, see JAW_OPEN)
    cap(jawOpen(h(0.17 * s, -0.17, -0.02)), hr(0.09), jawOpen(h(0.042 * s, -0.246, 0.2)), hr(0.046), { k: 0.08, s: 0.035, skin: 'jaw', len: 0.026, part: 'head', g: 1 }),
    // shoulder blade with its muscles, upper arm, forearm, paw
    ell(X(0.215, 1.33, 0.7), [0.112, 0.33, 0.2], { k: 0.14, s: 0.07, skin: 'sc' + n, dir: [0, -0.8, -0.5], len: 0.046, part: 'body', rx: -0.35 }),
    cap(X(0.215, 1.13, 0.86), 0.145, X(0.22, 0.83, 0.64), 0.112, { k: 0.12, s: 0.05, skin: 'sh' + n, dir: [0, -1, -0.35], len: 0.042, part: 'body', limb: 'F' + n }),
    ell(X(0.215, 0.8, 0.61), [0.102, 0.11, 0.112], { k: 0.09, s: 0.045, skin: 'elh' + n, dir: [0, -1, -0.4], len: 0.036, part: 'paw', limb: 'F' + n }),
    cap(X(0.215, 0.76, 0.63), 0.122, X(0.205, 0.24, 0.68), 0.1, { k: 0.07, s: 0.05, skin: 'el' + n, dir: [0, -1, -0.12], len: 0.03, part: 'paw', limb: 'F' + n }),
    ell(X(0.205, 0.165, 0.705), [0.105, 0.09, 0.105], { k: 0.06, s: 0.035, skin: 'wr' + n, dir: [0, -1, 0.3], len: 0.024, part: 'paw', limb: 'F' + n }),
    ell(X(0.205, 0.095, 0.765), [0.132, 0.088, 0.14], { k: 0.06, s: 0.03, skin: 'paw' + n, dir: [0, -0.35, 1], len: 0.02, part: 'paw', limb: 'F' + n }),
    // haunch, thigh, knee, shin with the calf, hock, foot
    ell(X(0.18, 1.2, -0.74), [0.175, 0.31, 0.31], { k: 0.15, s: 0.08, skin: 'hph' + n, dir: [0, -0.7, -0.8], len: 0.056, part: 'body', rx: -0.25 }),
    cap(X(0.2, 1.15, -0.7), 0.235, X(0.225, 0.9, -0.48), 0.165, { k: 0.18, s: 0.07, skin: 'hp' + n, dir: [0, -1, -0.5], len: 0.052, part: 'body', limb: 'B' + n }),
    ell(X(0.205, 0.99, -0.76), [0.145, 0.28, 0.21], { k: 0.12, s: 0.07, skin: 'hp' + n, dir: [0, -1, -0.4], len: 0.052, part: 'body', limb: 'B' + n, rx: 0.45 }),
    ell(X(0.228, 0.84, -0.45), [0.115, 0.13, 0.13], { k: 0.14, s: 0.05, skin: 'knh' + n, dir: [0, -1, -0.4], len: 0.042, part: 'body', limb: 'B' + n }),
    cap(X(0.225, 0.79, -0.47), 0.122, X(0.2, 0.48, -0.945), 0.08, { k: 0.09, s: 0.05, skin: 'kn' + n, dir: [0, -0.8, -0.6], len: 0.034, part: 'paw', limb: 'B' + n }),
    ell(X(0.215, 0.7, -0.68), [0.086, 0.125, 0.2], { k: 0.09, s: 0.05, skin: 'kn' + n, dir: [0, -0.8, -0.6], len: 0.036, part: 'paw', limb: 'B' + n, rx: -0.72 }),
    cap(X(0.2, 0.47, -0.98), 0.082, X(0.2, 0.15, -0.895), 0.086, { k: 0.05, s: 0.04, skin: 'hk' + n, dir: [0, -1, 0.15], len: 0.026, part: 'paw', limb: 'B' + n }),
    ell(X(0.2, 0.09, -0.82), [0.12, 0.082, 0.15], { k: 0.06, s: 0.03, skin: 'ft' + n, dir: [0, -0.3, 1], len: 0.02, part: 'paw', limb: 'B' + n }),
  );
  // four toes per paw, the middle two reach further forward
  for (let i = 0; i < 4; i++) {
    const o = (i - 1.5), a = Math.abs(o);
    prims.push(
      ell(X(0.205 + o * 0.066, 0.068, 0.876 - (a - 0.5) * 0.042), [0.043, 0.057, 0.066], { k: 0.022, s: 0.03, skin: 'paw' + n, dir: [0, -0.4, 1], len: 0.016, part: 'paw', limb: 'F' + n }),
      ell(X(0.2 + o * 0.06, 0.064, -0.703 - (a - 0.5) * 0.04), [0.04, 0.054, 0.064], { k: 0.022, s: 0.03, skin: 'ft' + n, dir: [0, -0.4, 1], len: 0.016, part: 'paw', limb: 'B' + n }),
    );
  }
}
// chin and the floor of the mouth
prims.push(
  ell(jawOpen(h(0, -0.248, 0.272)), hr(0.074, 0.056, 0.08), { k: 0.05, s: 0.035, skin: 'jaw', len: 0.024, part: 'head', g: 1, chin: 1, rx: JAW_OPEN }),
  ell(jawOpen(h(0, -0.225, 0.08)), hr(0.14, 0.07, 0.2), { k: 0.08, s: 0.04, skin: 'jaw', len: 0.03, part: 'head', g: 1, rx: JAW_OPEN }),
);

// rotate a point given for the closed mouth into the modelled open position
export function jawOpen(p, a = JAW_OPEN) {
  const y = p[1] - TMJ[1], z = p[2] - TMJ[2], c = Math.cos(a), s = Math.sin(a);
  return [p[0], TMJ[1] + y * c - z * s, TMJ[2] + y * s + z * c];
}

const MOUTH = ell(h(0, -0.222, 0.13), hr(0.085, 0.05, 0.17), { k: 0.02, rx: 0.24 });
const WET = [MOUTH, ell(h(0, -0.205, 0.19), hr(0.058, 0.035, 0.145), {}), ell(jawOpen(h(0, -0.192, 0.17)), hr(0.046, 0.03, 0.125), { rx: JAW_OPEN })];
const carves = [MOUTH];
for (const s of [1, -1]) carves.push(ell(h(EYE.x * s, EYE.y, EYE.z + 0.012), hr(0.094, 0.092, 0.092), { k: 0.03 }));

export const PRIMS = prims;
export const FIELD = new Field(prims, carves,
  // the lower jaw melts into the cheeks at the back but stays separate at the lips
  (x, y, z) => lerp(0.12, 0.012, step((z - HEAD_C[2]) / HEAD_S, 0.02, 0.16)));

// ---------- Coat ----------
const BLACK = [0.0088, 0.0078, 0.0076], CHIN = [0.0175, 0.0108, 0.0084], MUZZLE = [0.013, 0.0112, 0.0108];
const PINK = [0.42, 0.1, 0.105], LIP = [0.012, 0.008, 0.008];
const NOSE_P = h(0, -0.06, 0.38);
export const NOSE = h(0, -0.074, 0.45);
const headDir = (x, y, z) => {
  // hair on the head grows away from the nose
  const d = norm([x - NOSE_P[0], y - NOSE_P[1], z - NOSE_P[2]]);
  return norm([d[0], d[1] - 0.12, d[2] - 0.35]);
};

// fur direction, length, sheen and colour around the face
function face(p, out) {
  const [x, y, z] = p;
  const near = (...q) => Math.min(dist3(x, y, z, h(...q)), dist3(x, y, z, h(-q[0], q[1], q[2]))) / HEAD_S;
  const eye = near(EYE.x, EYE.y, EYE.z), nose = dist3(x, y, z, NOSE) / HEAD_S;
  out.len *= lerp(0.12, 1, step(eye, 0.1, 0.22)) * lerp(0.08, 1, step(nose, 0.06, 0.17));
  // the groove under the nose
  const [nx, ny, nz] = [Math.abs(x - HEAD_C[0]) / HEAD_S, (y - HEAD_C[1]) / HEAD_S, (z - HEAD_C[2]) / HEAD_S];
  out.len *= 1 - 0.85 * (1 - step(nx, 0.004, 0.02)) * step(nz, 0.34, 0.38) * step(-ny, 0.08, 0.1);
  // sparse, matt patches between the eyes and the ears
  const t = near(0.15, 0.2, 0.2);
  out.sheen *= 0.8 * lerp(0.35, 1, step(t, 0.02, 0.15)) * lerp(0.5, 1, step(eye, 0.09, 0.27));
}

// ---------- Ears ----------
// A folded ear: the flap rises from the head, then curls forward and down over the opening.
function buildEar(side) {
  const NU = 22, NV = 20, s = side;
  const H = 0.33 * HEAD_S, foldAt = 0.17, R = 0.036, curl = 2.35;
  const cy = Math.cos(0.72), sy = Math.sin(0.72), cr = Math.cos(-0.06), sr = Math.sin(-0.06);
  const base = BONES[s > 0 ? 'earL' : 'earR'][1];
  // centre line of the flap in the (forward, up) plane
  const mid = (v) => {
    const l = v * H, l0 = foldAt * H, arc = R * curl;
    if (l < l0) return { f: 0, u: l, a: 0 };
    if (l < l0 + arc) { const a = (l - l0) / R; return { f: R * (1 - Math.cos(a)), u: l0 + R * Math.sin(a), a }; }
    const r = l - l0 - arc;
    return { f: R * (1 - Math.cos(curl)) + r * Math.sin(curl), u: l0 + R * Math.sin(curl) + r * Math.cos(curl), a: curl };
  };
  const P = { pos: [], nor: [], dir: [], inner: [], v: [] };
  const point = (u, v, off) => {
    const m = mid(v);
    const width = 0.178 * HEAD_S * Math.pow(Math.max(0, 1 - Math.pow(v, 1.8)), 0.7) * lerp(u > 0 ? 0.58 : 0.8, 1, step(v, 0, 0.3));
    const cup = lerp(1.25, 0.55, step(v, 0.05, 0.6)); // how strongly the cross-section is curved
    const a = u * cup, rad = width / Math.sin(cup);
    const side = rad * Math.sin(a), depth = rad * (1 - Math.cos(a));
    // frame of the flap: n points to the furry back side, t towards the tip
    const n = [-Math.cos(m.a), Math.sin(m.a)], tt = [Math.sin(m.a), Math.cos(m.a)];
    const thick = 0.016 * (1 - 0.6 * Math.abs(u) ** 3) * (1 - 0.5 * v ** 4);
    const k = -depth + off * thick;
    const root = Math.max(0, u) ** 1.6 * (1 - step(v, foldAt * 0.2, foldAt * 1.7)); // the outer end of the base runs into the skull
    return { x: side - 0.1 * root, f: m.f + n[0] * k - 0.03 * root, y: m.u + n[1] * k - 0.035 - (u > 0 ? 0.12 : 0.1) * Math.abs(u) ** 1.6 * (1 - step(v, foldAt * 0.2, foldAt * 1.7)), n, tt, a };
  };
  // ear space -> rest pose: turn outwards, tilt to the side, move onto the head
  const place = (x, y, f, isDir) => {
    let X = x * cy + f * sy, Z = f * cy - x * sy, Y = y;
    const X2 = X * cr - Y * sr; Y = X * sr + Y * cr; X = X2;
    return isDir ? [X * s, Y, Z] : [base[0] + X * s, base[1] + Y, base[2] + Z];
  };
  const index = [];
  for (const off of [1, -1]) for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) {
    const u = (i / NU) * 2 - 1, v = (j / NV) * 0.995, q = point(u, v, off);
    P.pos.push(...place(q.x, q.y, q.f));
    P.dir.push(...norm(place(u * 0.35, q.tt[1], q.tt[0], true)));
    P.inner.push(off < 0 ? 1 : 0); P.v.push(v);
  }
  const W = NU + 1, S = W * (NV + 1);
  const flip = s < 0;
  const tri = (a, b, c) => index.push(...(flip ? [a, c, b] : [a, b, c]));
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
    tri(a, c, b); tri(b, c, d);
    tri(S + a, S + b, S + c); tri(S + b, S + d, S + c);
  }
  // close the rim between the two sides
  const rim = [];
  for (let j = 0; j <= NV; j++) rim.push(j * W);
  for (let i = 1; i <= NU; i++) rim.push(NV * W + i);
  for (let j = NV - 1; j >= 0; j--) rim.push(j * W + NU);
  for (let i = 1; i < rim.length; i++) { const a = rim[i - 1], b = rim[i]; tri(a, S + a, b); tri(b, S + a, S + b); }
  // smooth normals
  const n = new Float32Array(P.pos.length);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3], p = P.pos;
    const e = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], g = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const nn = [e[1] * g[2] - e[2] * g[1], e[2] * g[0] - e[0] * g[2], e[0] * g[1] - e[1] * g[0]];
    for (const q of [a, b, c]) for (let k = 0; k < 3; k++) n[q + k] += nn[k];
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; for (let k = 0; k < 3; k++) n[i + k] /= l; }
  return { ...P, nor: n, index, bone: BI[s > 0 ? 'earL' : 'earR'] };
}

// ---------- Skin mesh ----------
// `detail` scales the grid step (1 = full quality, larger = coarser)
export function buildSkin(detail = 1) {
  const f = 0.0175 * detail, c = 0.034 * detail;
  const mesh = polygonize(FIELD,
    axis(0, [[0.5, f]], 8),
    axis(-0.02, [[0.2, f * 1.05], [1.5, c], [2.36, f]], 8),
    axis(-3.24, [[-1.15, c * 1.3], [0.9, c], [2.06, f]], 8));
  const n = mesh.count, nb = BONE_NAMES.length;
  let W = new Float32Array(n * nb);
  const dir = new Float32Array(n * 3), fur = new Float32Array(n * 4), color = new Float32Array(n * 3);

  const swap = BONE_NAMES.map((b) => { const o = { L: 'R', R: 'L' }[b.slice(-1)]; return (o && BI[b.slice(0, -1) + o]) ?? BI[b]; });
  for (let i = 0; i < n; i++) {
    const tw = mesh.twin[i];
    if (tw >= 0) { // mirrored half: copy with left and right bones swapped
      for (let b = 0; b < nb; b++) W[i * nb + swap[b]] = W[tw * nb + b];
      dir.set([-dir[tw * 3], dir[tw * 3 + 1], dir[tw * 3 + 2]], i * 3);
      color.set(color.subarray(tw * 3, tw * 3 + 3), i * 3); fur.set(fur.subarray(tw * 4, tw * 4 + 4), i * 4);
      continue;
    }
    const p = [mesh.position[i * 3], mesh.position[i * 3 + 1], mesh.position[i * 3 + 2]];
    const nr = [mesh.normal[i * 3], mesh.normal[i * 3 + 1], mesh.normal[i * 3 + 2]];
    const list = mesh.sets[i].list, ds = list.map((q) => primDist(q, ...p)), dMin = Math.min(...ds);
    // blend the attributes of nearby volumes
    let sum = 0, headW = 0, chinW = 0; const out = { len: 0, sheen: 1 }; const D = [0, 0, 0];
    list.forEach((q, k) => {
      const e = Math.exp(-(ds[k] - dMin) / q.s);
      if (e < 0.004) return;
      sum += e; out.len += q.len * e;
      const isHead = q.skin === 'head' || q.skin === 'jaw';
      if (isHead) headW += e;
      if (q.chin) chinW += e;
      const d = isHead ? headDir(...p) : q.dir;
      for (let a = 0; a < 3; a++) D[a] += d[a] * e;
      if (typeof q.skin === 'string') W[i * nb + BI[q.skin]] += e;
      else for (const [b, w] of q.skin(...p)) W[i * nb + b] += e * w;
    });
    for (let b = 0; b < nb; b++) W[i * nb + b] /= sum;
    // the lips belong either to the skull or to the jaw; further back the skin stretches between them
    const wj = W[i * nb + BI.jaw];
    if (wj > 0.001) {
      let dU = 9, dJ = 9;
      list.forEach((q, k) => { if (q.g) dJ = Math.min(dJ, ds[k]); else dU = Math.min(dU, ds[k]); });
      const soft = lerp(0.05, 0.005, step((p[2] - HEAD_C[2]) / HEAD_S, 0.04, 0.2));
      const f = 1 / (1 + Math.exp((dJ - dU) / soft)), rest = 1 - wj;
      for (let b = 0; b < nb; b++) if (b !== BI.jaw) W[i * nb + b] *= rest > 1e-3 ? (1 - f) / rest : 0;
      W[i * nb + BI.jaw] = f; if (rest <= 1e-3) W[i * nb + BI.head] += 1 - f;
    }
    out.len /= sum; headW /= sum; chinW /= sum;
    const [x, y, z] = p.map((v, a) => (v - HEAD_C[a]) / HEAD_S);
    let col = BLACK;
    if (headW > 0.02) {
      face(p, out);
      const muzzle = step(z, 0.27, 0.36) * step(-y, 0.06, 0.12), inMouth = Math.min(...WET.map((q) => primDist(q, ...p)));
      // the brown of the chin fades to black towards the lip, so a closed mouth reads as a line
      const chin = step(chinW, 0.25, 0.8) * step(z, 0.05, 0.2) * step(inMouth, 0.015, 0.055);
      col = BLACK.map((v, a) => lerp(lerp(v, MUZZLE[a], muzzle), CHIN[a], chin));
      out.sheen *= lerp(1, lerp(0.12, 0.45, step(inMouth, 0.015, 0.055)), step(chinW, 0.25, 0.8));
      // inside of the mouth and the lips
      const wet = 1 - step(inMouth, 0.002, 0.012), lip = 1 - step(inMouth, 0.012, 0.026);
      col = col.map((v, a) => lerp(lerp(v, LIP[a], lip), PINK[a], wet));
      out.len *= 1 - lip; if (lip > 0.85) out.len = 0;
      if (wet > 0.5) out.sheen = 0.5;
    }
    // soles of the paws are bare
    if (p[1] < 0.06 && nr[1] < -0.5) out.len *= 0.35;
    // hair direction follows the surface
    const dn = D[0] * nr[0] + D[1] * nr[1] + D[2] * nr[2];
    const t = norm([D[0] - nr[0] * dn, D[1] - nr[1] * dn, D[2] - nr[2] * dn]);
    dir.set(t, i * 3); color.set(col, i * 3);
    // breathing moves the rib cage and, a little, the belly
    const br = Math.exp(-(((p[2] - 0.15) / 0.42) ** 2)) * step(p[1], 0.85, 1.05) * (1 - 0.65 * step(p[1], 1.3, 1.6));
    // ambient occlusion from the field itself
    let ao = 1;
    for (const r of [0.05, 0.12]) ao -= Math.max(0, r - FIELD.dist(mesh.sets[i], p[0] + nr[0] * r, p[1] + nr[1] * r, p[2] + nr[2] * r)) * 2.4;
    fur.set([out.len, out.sheen, br, clamp(ao, 0.15, 1)], i * 4);
  }

  // smooth the skin weights over the surface, then keep the four strongest bones
  const deg = new Float32Array(n), idx = mesh.index;
  for (let i = 0; i < idx.length; i++) deg[idx[i]] += 2;
  for (let it = 0; it < 3; it++) {
    const S = new Float32Array(n * nb);
    const active = Array.from({ length: n }, (_, i) => { const a = []; for (let b = 0; b < nb; b++) if (W[i * nb + b] > 1e-4) a.push(b); return a; });
    for (let t = 0; t < idx.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = idx[t + e] * nb, b1 = idx[t + (e + 1) % 3], b2 = idx[t + (e + 2) % 3];
      for (const b of active[b1]) S[a + b] += W[b1 * nb + b];
      for (const b of active[b2]) S[a + b] += W[b2 * nb + b];
    }
    for (let i = 0; i < n; i++) if (deg[i]) for (let b = 0; b < nb; b++) W[i * nb + b] = 0.4 * W[i * nb + b] + (0.6 * S[i * nb + b]) / deg[i];
  }

  const ears = [buildEar(1), buildEar(-1)];
  const total = n + ears.reduce((a, e) => a + e.pos.length / 3, 0);
  const R = {
    position: new Float32Array(total * 3), normal: new Float32Array(total * 3), dir: new Float32Array(total * 3),
    fur: new Float32Array(total * 4), color: new Float32Array(total * 3),
    skinIndex: new Uint16Array(total * 4), skinWeight: new Float32Array(total * 4), index: idx.slice(),
  };
  R.position.set(mesh.position); R.normal.set(mesh.normal); R.dir.set(dir); R.fur.set(fur); R.color.set(color);
  for (let i = 0; i < n; i++) {
    const top = [];
    for (let b = 0; b < nb; b++) { const w = W[i * nb + b]; if (w > 0.004) top.push([w, b]); }
    top.sort((a, b) => b[0] - a[0]); top.length = Math.min(4, top.length);
    const sum = top.reduce((a, t) => a + t[0], 0);
    top.forEach(([w, b], k) => { R.skinIndex[i * 4 + k] = b; R.skinWeight[i * 4 + k] = w / sum; });
  }
  let o = n;
  for (const e of ears) {
    R.position.set(e.pos, o * 3); R.normal.set(e.nor, o * 3); R.dir.set(e.dir, o * 3);
    const m = e.pos.length / 3;
    for (let i = 0; i < m; i++) {
      const inner = e.inner[i];
      R.fur.set([(inner ? 0.008 : 0.028) * (1 - 0.85 * e.v[i] ** 4), inner ? 0.3 : 0.85, 0, inner ? 0.45 : 1], (o + i) * 4);
      R.color.set(inner ? [0.022, 0.015, 0.0145] : BLACK, (o + i) * 3);
      R.skinIndex[(o + i) * 4] = e.bone; R.skinWeight[(o + i) * 4] = 1;
    }
    for (const t of e.index) R.index.push(t + o);
    o += m;
  }
  R.weightsAt = (x, y, z) => { // skin weights of an arbitrary point (used by the collar)
    const acc = new Map(); let sum = 0;
    const ds = prims.map((q) => primDist(q, x, y, z)), dMin = Math.min(...ds);
    prims.forEach((q, k) => {
      const e = Math.exp(-(ds[k] - dMin) / q.s); if (e < 0.02) return; sum += e;
      for (const [b, w] of typeof q.skin === 'string' ? [[BI[q.skin], 1]] : q.skin(x, y, z)) acc.set(b, (acc.get(b) || 0) + e * w);
    });
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), s = top.reduce((a, t) => a + t[1], 0);
    return top.map(([b, w]) => [b, w / s]);
  };
  return R;
}
