// The rig of the cat: skeleton, skinned coat, face details and the mapping from a flat vector of
// pose parameters to joint rotations. The shape itself comes from anatomy.js.
import * as THREE from 'three';
import {
  BONES, BONE_NAMES, HEAD_C, HEAD_S, EYE, NOSE, JAW_OPEN, PRIMS, FIELD, TAIL_N, TAIL_SEG, buildSkin,
} from './anatomy.js';
import { ell, cap, Field, axis, polygonize } from './sdf.js';
import { Coat } from './fur.js';
import { Eye } from './eyes.js';

const { lerp, clamp, smoothstep } = THREE.MathUtils;
export const GROUND = 0.12; // world height of the rug surface

// ---------- Pose parameters ----------
// All angles are offsets from the standing rest pose, in radians. Positive rotation around x
// lowers whatever is in front of a joint and swings a hanging leg back towards the tail.
export const BASE = {
  rootY: 0,
  torsoY: 1.34, torsoZ: 0, pitch: 0, roll: 0,
  pelvisBend: 0, pelvisYaw: 0, pelvisRoll: 0, chestBend: 0, chestYaw: 0, chestRoll: 0,
  neckPitch: 0, neckYaw: 0, neckRoll: 0,
  headPitch: 0, headYaw: 0, headRoll: 0,
  jaw: 0, tongue: 0, tongueUp: 0, lidUp: 0.2, lidLow: 0.12, pupil: 0.32,
  earBack: 0, whisk: 0, look: 1, breath: 1,
  // leg IK: weights (1 = paw planted on the floor), paw placement relative to the shoulder / hip
  // (z forward, x outwards), how far the hock and the wrist are laid down on the floor
  ikF_L: 1, ikF_R: 1, ikB_L: 1, ikB_R: 1,
  fzF_L: 0, fzF_R: 0, fzB_L: 0, fzB_R: 0, fxF_L: 0, fxF_R: 0, fxB_L: 0, fxB_R: 0, metaB: 0,
  // right front paw reaching for a point in head space (washing), and its wrist bend
  reachR: 0, reachX: 0, reachY: 0, reachZ: 0, reachW: 0,
  flS_L: 0, flE_L: 0, flW_L: 0, flZ_L: 0, flP_L: 0,
  flS_R: 0, flE_R: 0, flW_R: 0, flZ_R: 0, flP_R: 0,
  blH_L: 0, blK_L: 0, blA_L: 0, blZ_L: 0, blP_L: 0,
  blH_R: 0, blK_R: 0, blA_R: 0, blZ_R: 0, blP_R: 0,
  // tail: angle at the root, then the bend per segment of the first and second half
  tailPitch: -0.75, tailYaw: 0, tailBendX: 0.05, tailTipX: 0.05, tailBendY: 0, tailTipY: 0, tailWave: 0.1, tailWaveSpeed: 1,
  tailLay: 0, // 1 = the tail comes down and rests on the floor
  onFloor: 0, // 1 = the body rests on the floor (sitting, lying), 0 = it is carried by the legs
};

const V3 = (a) => new THREE.Vector3(...a);

export class Cat {
  constructor({ shells = 22 } = {}) {
    this.root = new THREE.Group();
    this.breath = 0; this.groundLift = 0;
    this.buildSkeleton();
    this.skin = buildSkin();
    this.coat = new Coat(this.skin, shells);
    const { base, fur } = this.coat.meshes(this.skeleton);
    this.base = base; this.fur = fur;
    this.root.add(base, fur);
    this.buildProxies();
    this.buildHead();
    this.buildPads();
    this.buildCollar();
  }

  // ---------- Skeleton ----------
  buildSkeleton() {
    const B = this.bones = {};
    for (const n of BONE_NAMES) {
      const [parent, p] = BONES[n], b = B[n] = new THREE.Bone();
      b.name = n; b.position.set(...p);
      if (parent) { b.position.sub(V3(BONES[parent][1])); B[parent].add(b); } else this.root.add(b);
      b.userData.rest = b.position.clone();
    }
    this.root.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton(BONE_NAMES.map((n) => B[n]));
    // convenient aliases
    this.torso = B.torso; this.pelvis = B.pelvis; this.chest = B.chest; this.jaw = B.jaw;
    this.tail = Array.from({ length: TAIL_N }, (_, i) => B['tail' + i]);
    this.head = new THREE.Group(); // origin in the middle of the head
    this.head.position.copy(V3(HEAD_C).sub(V3(BONES.head[1]))); this.head.scale.setScalar(HEAD_S);
    B.head.add(this.head);
    this.leg = (id) => { // the joints of one leg, from the body down
      const s = id[1];
      return id[0] === 'F' ? { sc: B['sc' + s], sh: B['sh' + s], el: B['el' + s], elh: B['elh' + s], wr: B['wr' + s], paw: B['paw' + s] }
        : { hp: B['hp' + s], hph: B['hph' + s], kn: B['kn' + s], knh: B['knh' + s], hk: B['hk' + s], ft: B['ft' + s] };
    };
    this.legs = { FL: this.leg('FL'), FR: this.leg('FR'), BL: this.leg('BL'), BR: this.leg('BR') };
  }

  // Invisible primitives that follow the bones: used for picking and for resting on the floor
  buildProxies() {
    this.parts = []; this.proxies = [];
    const mat = new THREE.MeshBasicMaterial();
    const sphere = new THREE.SphereGeometry(1, 10, 8);
    for (const p of PRIMS) {
      const mid = p.t ? [0, 1, 2].map((i) => (p.a[i] + p.b[i]) / 2) : p.c;
      const name = typeof p.skin === 'string' ? p.skin : BONE_NAMES[p.skin(...mid).sort((a, b) => b[1] - a[1])[0][0]];
      if (name.startsWith('tail')) continue;
      const bone = this.bones[name], origin = V3(BONES[name][1]);
      const m = p.t ? new THREE.Mesh(new THREE.CapsuleGeometry(1, 1, 3, 8), mat) : new THREE.Mesh(sphere, mat);
      if (p.t) {
        const a = V3(p.a), b = V3(p.b), r = (p.ra + p.rb) / 2, len = a.distanceTo(b);
        m.scale.set(r, Math.max(r, len / 2 + r) / 1.5, r);
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
      } else { m.scale.set(...p.r); m.rotation.x = p.rx || 0; }
      m.position.copy(V3(mid)).sub(origin);
      m.visible = false; m.userData.part = p.part; m.userData.limb = p.limb;
      bone.add(m); this.parts.push(m);
      this.proxies.push({ p, bone, part: p.part, limb: p.limb, a: p.t && V3(p.a).sub(origin), b: p.t && V3(p.b).sub(origin), m });
    }
    // the tail is picked with a few spheres
    this.tail.forEach((t) => {
      const m = new THREE.Mesh(sphere, mat); m.scale.set(0.1, 0.1, TAIL_SEG * 0.8); m.position.z = -TAIL_SEG / 2;
      m.visible = false; m.userData.part = 'tail'; t.add(m); this.parts.push(m);
    });
  }

  // lowest world-space point of the body volumes accepted by `filter` (needs up-to-date matrices).
  // `held(q)` tells how much of a volume is held at height `floor` by the leg IK (0..1).
  lowestPoint(filter, held, floor = 0) {
    let min = Infinity;
    for (const q of this.proxies) {
      if (!filter(q)) continue;
      const e = q.bone.matrixWorld.elements, { p } = q;
      const y = (v) => e[1] * v.x + e[5] * v.y + e[9] * v.z + e[13];
      let low;
      if (p.t) low = Math.min(y(q.a) - p.ra, y(q.b) - p.rb);
      else {
        const w = q.m.matrixWorld.elements; // scale is included, so the columns are the half-axes
        low = w[13] - Math.hypot(w[1], w[5], w[9]);
      }
      if (held) { const k = held(q); if (k > 0.98) continue; low = lerp(low, floor, k); }
      min = Math.min(min, low);
    }
    return min;
  }

  // ---------- Head ----------
  buildHead() {
    const H = this.head;
    // nose leather: a small implicit surface of its own with comma-shaped nostrils
    const w = [], wing = (s) => [
      ell([0.037 * s, -0.006, -0.01], [0.022, 0.0225, 0.022], { k: 0.014 }),
      cap([0.01 * s, -0.014, -0.002], 0.0165, [0.003 * s, -0.044, -0.014], 0.009, { k: 0.014 }),
    ];
    w.push(ell([0, 0.012, -0.006], [0.052, 0.024, 0.026], { k: 0.016 }), ...wing(1), ...wing(-1));
    const cut = [1, -1].map((s) => cap([0.025 * s, -0.016, 0.013], 0.0085, [0.054 * s, -0.004, 0.0], 0.0042, { k: 0.006 }));
    cut.push(cap([0, -0.002, 0.0215], 0.0018, [0, -0.052, 0.0], 0.0026, { k: 0.005 }));
    const ng = polygonize(new Field(w, cut), axis(0, [[0.064, 0.0034]], 4), axis(-0.058, [[0.04, 0.0034]], 4), axis(-0.034, [[0.034, 0.0034]], 4), 4);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(ng.position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(ng.normal, 3));
    geo.setIndex(ng.index);
    this.nose = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ color: 0x1b1615, roughness: 0.82, clearcoat: 0.18, clearcoatRoughness: 0.6 }));
    this.nose.position.copy(V3(NOSE).sub(V3(HEAD_C)).divideScalar(HEAD_S)); this.nose.rotation.x = 0.16; this.nose.scale.set(1.14, 1.12, 1.06);
    this.nose.userData.part = 'nose'; H.add(this.nose); this.parts.push(this.nose);

    // eyes
    const lid = new THREE.MeshStandardMaterial({ color: 0x070505, roughness: 1, side: THREE.DoubleSide });
    const rim = new THREE.MeshPhysicalMaterial({ color: 0x050303, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.3, side: THREE.DoubleSide });
    this.eyeRigs = [1, -1].map((s) => { const e = new Eye(EYE, s, lid, rim); H.add(e.group); return e; });
    this.eyes = this.eyeRigs.map((e) => e.ball);

    this.ears = [{ g: this.bones.earL, s: 1 }, { g: this.bones.earR, s: -1 }];
    this.buildMouth(H);
    this.buildWhiskers(H);
  }

  buildMouth(H) {
    const tooth = new THREE.MeshPhysicalMaterial({ color: 0xf1ead9, roughness: 0.28, clearcoat: 0.4 });
    const gum = new THREE.MeshStandardMaterial({ color: 0x8a3c48, roughness: 0.45 });
    // children of `low` use head coordinates of the closed mouth
    const low = this.jawIn = new THREE.Group(); low.rotation.x = JAW_OPEN; low.scale.setScalar(HEAD_S); this.jaw.add(low);
    const L = (x, y, z) => [x, y + 0.1, z + 0.02]; // head space -> relative to the jaw hinge
    const fang = (len, r) => { const g = new THREE.ConeGeometry(r, len, 12, 5); g.rotateX(Math.PI).translate(0, -len / 2, 0); // tip down
      const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setZ(i, p.getZ(i) - 9 * y * y * 0.25); }
      g.computeVertexNormals(); return g; };
    const put = (parent, geo, mat, pos, rot = [0, 0, 0]) => { const m = new THREE.Mesh(geo, mat); m.position.set(...pos); m.rotation.set(...rot); parent.add(m); this.mouthParts.push(m); return m; };
    this.mouthParts = []; this.fangs = [];
    for (const s of [1, -1]) {
      this.fangs.push(put(H, fang(0.074, 0.0115), tooth, [0.044 * s, -0.188, 0.314], [0.05, 0, 0.05 * s]),
        put(low, fang(0.05, 0.0105), tooth, L(0.034 * s, -0.212, 0.292), [0, 0, Math.PI]));
      for (let i = 0; i < 3; i++) {
        put(H, fang(0.026, 0.011), tooth, [(0.054 + i * 0.006) * s, -0.19, 0.275 - i * 0.04]);
        put(low, fang(0.026, 0.01), tooth, L((0.042 + i * 0.007) * s, -0.212, 0.25 - i * 0.04), [0, 0, Math.PI]);
      }
    }
    for (let i = 0; i < 6; i++) {
      const a = (i - 2.5) * 0.3, g = new THREE.CapsuleGeometry(0.0042, 0.008, 3, 6);
      put(H, g, tooth, [Math.sin(a) * 0.034, -0.208, 0.306 + Math.cos(a) * 0.028]);
      put(low, g, tooth, L(Math.sin(a) * 0.027, -0.193, 0.278 + Math.cos(a) * 0.024));
    }
    // gums
    const arch = (r) => new THREE.TorusGeometry(r, 0.0095, 8, 24, Math.PI);
    const gu = put(H, arch(0.05), gum, [0, -0.206, 0.272], [Math.PI / 2, 0, 0]); gu.scale.set(1, 1.15, 1);
    const gl = put(low, arch(0.043), gum, L(0, -0.205, 0.245), [Math.PI / 2, 0, 0]); gl.scale.set(1, 1.25, 1);
    // tongue: thin, broad, with a groove; its tip curls with `tongueUp`
    const tg = new THREE.SphereGeometry(1, 28, 20), p = tg.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), front = smoothstep(z, -0.2, 0.8);
      const groove = y > 0 ? 0.35 * Math.exp(-(x * x) / 0.03) : 0;
      p.setXYZ(i, x * 0.043 * (1 + 0.12 * front), (y * (0.013 - 0.004 * front)) - groove * 0.008 + 0.006 * x * x, z * 0.13 + 0.1);
    }
    tg.computeVertexNormals();
    this.tongueRest = p.array.slice();
    this.tongueMesh = new THREE.Mesh(tg, new THREE.MeshPhysicalMaterial({ color: 0xd5707f, roughness: 0.6, clearcoat: 0.3, clearcoatRoughness: 0.5 }));
    this.tongueMesh.frustumCulled = false;
    this.tongue = new THREE.Group(); this.tongue.position.set(...L(0, -0.196, 0.11)); this.tongue.add(this.tongueMesh);
    low.add(this.tongue); this.mouthParts.push(this.tongue);
  }

  // whiskers grow in rows from the whisker pads, long brow hairs from above the eyes
  buildWhiskers(H) {
    let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const mat = new THREE.MeshStandardMaterial({ color: 0xe9e6e0, roughness: 0.4, transparent: true, opacity: 0.72 });
    const hair = (from, dir, len, sag, r) => {
      const pts = [], d = V3(dir).normalize();
      for (let k = 0; k <= 8; k++) { const t = k / 8; pts.push(V3(from).addScaledVector(d, len * t).add(new THREE.Vector3(0, -sag * t * t, -0.05 * len * t * t))); }
      const curve = new THREE.CatmullRomCurve3(pts), g = new THREE.TubeGeometry(curve, 14, r, 4, false), q = g.attributes.position, c = new THREE.Vector3(), v = new THREE.Vector3();
      for (let i = 0; i <= 14; i++) { curve.getPointAt(i / 14, c); const k = Math.pow(1 - i / 14, 0.7) * 0.92 + 0.08;
        for (let j = 0; j <= 4; j++) { const id = i * 5 + j; v.fromBufferAttribute(q, id).sub(c).multiplyScalar(k).add(c); q.setXYZ(id, v.x, v.y, v.z); } }
      return new THREE.Mesh(g, mat);
    };
    this.whiskers = [];
    for (const s of [1, -1]) {
      const g = new THREE.Group(); g.position.set(0.09 * s, -0.135, 0.36); g.userData.s = s; H.add(g);
      const rows = [[3, 0.034, 0.16], [4, 0.008, 0.0], [4, -0.018, -0.17], [2, -0.042, -0.36]];
      rows.forEach(([n, y, up], r) => {
        for (let i = 0; i < n; i++) {
          const back = i / 3, len = lerp(0.34, 0.74, Math.min(1, back * 1.3)) * (0.85 + 0.3 * rnd()) * (r === 3 ? 0.6 : 1);
          g.add(hair([(0.03 + 0.042 * back) * s, y, 0.07 - 0.075 * back], [s, up + (rnd() - 0.5) * 0.16, lerp(0.32, -0.42, back) + (rnd() - 0.5) * 0.12], len, 0.14 * len + 0.06 * rnd(), 0.002));
        }
      });
      this.whiskers.push(g);
      for (let i = 0; i < 4; i++) H.add(hair([(0.17 + i * 0.014) * s, 0.2 + i * 0.004, 0.225 - i * 0.02], [s * (0.18 + i * 0.2), 0.85, 0.36 - i * 0.12], 0.3 + 0.16 * rnd(), 0.02 - 0.08 * i * 0.3, 0.0026));
    }
  }

  // ---------- Paw pads ----------
  buildPads() {
    const mat = new THREE.MeshStandardMaterial({ color: 0x4b3f42, roughness: 0.75 });
    const add = (bone, dz, k) => {
      const g = new THREE.Group(); g.position.set(0, -bone.userData.floor, dz); bone.add(g);
      const pad = (x, z, a, b) => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mat); m.scale.set(a * k, 0.014, b * k); m.position.set(x * k, 0.013, z * k); g.add(m); };
      pad(0, -0.012, 0.036, 0.026); pad(0.022, -0.024, 0.02, 0.022); pad(-0.022, -0.024, 0.02, 0.022);
      for (let i = 0; i < 4; i++) { const o = i - 1.5, a = Math.abs(o); pad(o * 0.046, 0.082 - (a - 0.5) * 0.034, 0.0165, 0.024); }
    };
    for (const n of ['L', 'R']) {
      const p = this.bones['paw' + n], f = this.bones['ft' + n];
      p.userData.floor = BONES['paw' + n][1][1]; f.userData.floor = BONES['ft' + n][1][1];
      add(p, 0.03, 1.14); add(f, 0.09, 1.04);
    }
  }

  // ---------- Collar ----------
  // The strap is traced around the neck on the implicit surface and skinned with the same
  // weights as the coat under it, so it follows the neck in every pose.
  buildCollar() {
    const n = new THREE.Vector3(0, 0.62, 0.785).normalize(), c = new THREE.Vector3(0, 1.56, 0.93);
    const up = new THREE.Vector3(0, n.z, -n.y), set = { list: PRIMS, carves: [] };
    this.collarPlane = new THREE.Vector4(n.x, n.y, n.z, n.dot(c));
    const ring = [], NA = 72, d = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < NA; i++) {
      const a = (i / NA) * Math.PI * 2;
      d.set(Math.sin(a), 0, 0).addScaledVector(up, Math.cos(a));
      let r = 0.7;
      for (let k = 0; k < 40; k++) { p.copy(c).addScaledVector(d, r); r -= FIELD.dist(set, p.x, p.y, p.z) * 0.7; }
      ring.push(r);
    }
    const smooth = ring.map((r, i) => (ring[(i + NA - 1) % NA] + 2 * r + ring[(i + 1) % NA]) / 4);
    const band = (a0, a1, half, inner, outer) => {
      const pos = [], si = [], sw = [], idx = [], S = 12, N = Math.round((NA * (a1 - a0)) / (Math.PI * 2));
      const full = a1 - a0 > 6.2;
      for (let i = 0; i <= N; i++) {
        const a = a0 + ((a1 - a0) * i) / N, f = ((a / (Math.PI * 2)) * NA + NA) % NA, i0 = Math.floor(f) % NA;
        const r = lerp(smooth[i0], smooth[(i0 + 1) % NA], f - Math.floor(f));
        d.set(Math.sin(a), 0, 0).addScaledVector(up, Math.cos(a));
        const end = full ? 1 : Math.min(1, 2.2 * Math.sqrt(Math.max(0, Math.min(i, N - i) / N)));
        p.copy(c).addScaledVector(d, r);
        const w = this.skin.weightsAt(p.x, p.y, p.z);
        for (let j = 0; j <= S; j++) { // rounded rectangle
          const q = (j / S) * Math.PI * 2, cx = Math.cos(q), sx = Math.sin(q);
          const e = (v) => Math.sign(v) * Math.pow(Math.abs(v), 0.45);
          p.copy(c).addScaledVector(d, r + lerp(inner, outer, 0.5 + 0.5 * e(cx))).addScaledVector(n, half * end * e(sx));
          pos.push(p.x, p.y, p.z);
          for (let k = 0; k < 4; k++) { si.push(w[k] ? w[k][0] : 0); sw.push(w[k] ? w[k][1] : 0); }
        }
      }
      for (let i = 0; i < N; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + S + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      g.setIndex(idx); g.computeVertexNormals();
      return g;
    };
    this.collar = new THREE.Group(); this.root.add(this.collar);
    const mesh = (g, m) => {
      const s = new THREE.SkinnedMesh(g, m); s.bind(this.skeleton, new THREE.Matrix4());
      s.frustumCulled = false; s.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.5, 1), 2); s.raycast = () => {}; s.castShadow = true; s.receiveShadow = true;
      this.collar.add(s); return s;
    };
    this.collarMat = new THREE.MeshPhysicalMaterial({ color: 0xe8679f, roughness: 0.5, sheen: 0.4, side: THREE.DoubleSide });
    mesh(band(0, Math.PI * 2, 0.036, 0.004, 0.036), this.collarMat);
    // translucent plastic buckle on the side
    const buckle = new THREE.MeshPhysicalMaterial({ color: 0xf6dfe8, roughness: 0.3, transparent: true, opacity: 0.62, clearcoat: 0.5, side: THREE.DoubleSide });
    mesh(band(2.05, 2.65, 0.056, 0.0, 0.05), buckle).castShadow = false;
    this.setCollar('#e8679f');
  }
  setCollar(c) {
    this.collar.visible = !!c;
    this.coat.uniforms.uCollar.value.copy(this.collarPlane);
    if (!c) this.coat.uniforms.uCollar.value.w = -99;
    else this.collarMat.color.set(c);
  }

  setFur(on) { this.fur.visible = on; }

  // ---------- Applying a pose ----------
  apply(P, dt) {
    const B = this.bones;
    this.root.position.y = GROUND + P.rootY + this.groundLift;
    B.torso.position.set(0, P.torsoY, P.torsoZ);
    B.torso.rotation.set(P.pitch, 0, P.roll);
    // bends are spread over two joints each, so the back curves instead of folding
    B.lumbar.rotation.set(P.pelvisBend * 0.5, P.pelvisYaw * 0.5, P.pelvisRoll * 0.5);
    B.pelvis.rotation.set(P.pelvisBend * 0.5, P.pelvisYaw * 0.5, P.pelvisRoll * 0.5);
    B.thorax.rotation.set(P.chestBend * 0.5, P.chestYaw * 0.5, P.chestRoll * 0.5);
    B.chest.rotation.set(P.chestBend * 0.5, P.chestYaw * 0.5, P.chestRoll * 0.5);
    B.neck1.rotation.set(P.neckPitch * 0.5, P.neckYaw * 0.5, P.neckRoll * 0.5, 'YXZ');
    B.neck2.rotation.set(P.neckPitch * 0.5, P.neckYaw * 0.5, P.neckRoll * 0.5, 'YXZ');
    B.head.rotation.set(P.headPitch, P.headYaw, P.headRoll, 'YXZ');
    if (P.lookYaw) this.turnHead(P.lookYaw);
    this.coat.uniforms.uBreath.value = this.breath * P.breath;
    this.applyFace(P);
    this.applyLegs(P);
    this.applyTail(P, dt);
  }

  applyFace(P) {
    const B = this.bones;
    B.jaw.rotation.x = -JAW_OPEN - 0.09 + P.jaw * 1.07 + Math.max(0, P.tongue) * 0.12;
    const open = P.jaw > 0.03 || P.tongue > 0.01;
    for (const m of this.mouthParts) m.visible = open;
    // the lips cover the canines until the mouth is properly open
    const bare = smoothstep(P.jaw, 0.08, 0.3);
    for (const f of this.fangs) { f.scale.y = 0.25 + 0.75 * bare; f.visible = bare > 0.1; }
    // the tongue slides out over the lower lip and hangs down a little, or curls up to the nose
    this.tongue.position.z = 0.11 + P.tongue * 0.3;
    if (open) {
      const p = this.tongueMesh.geometry.attributes.position, r = this.tongueRest;
      const k = P.tongueUp * 9 - Math.max(0, P.tongue) * 5;
      for (let i = 0; i < p.count; i++) {
        const z = r[i * 3 + 2], t = Math.max(0, z - 0.1);
        p.setY(i, r[i * 3 + 1] + k * t * t + P.jaw * 0.03 * smoothstep(z, 0, 0.12)); p.setZ(i, z - Math.abs(k) * t * t * 0.35);
      }
      p.needsUpdate = true; this.tongueMesh.geometry.computeVertexNormals();
    }
    for (const e of this.eyeRigs) e.update(P.lidUp, P.lidLow, P.pupil);
    for (const { g, s } of this.ears) {
      const back = P.earBack + (s > 0 ? P.earL || 0 : P.earR || 0);
      g.rotation.set(-back * 0.16, back * 0.42 * s, -back * 0.24 * s);
    }
    for (const w of this.whiskers) w.rotation.y = -P.whisk * 0.55 * w.userData.s;
  }

  // Turn the head to look sideways around the *world* vertical axis (split between the neck and
  // the head), so looking around never tilts the head even when the body is pitched, e.g. sitting.
  turnHead(yaw) {
    const T = this._turn ||= { q: new THREE.Quaternion(), r: new THREE.Quaternion(), a: new THREE.Vector3() }, B = this.bones;
    T.q.copy(this.root.quaternion);
    for (const n of ['torso', 'thorax', 'chest']) T.q.multiply(B[n].quaternion);
    for (const [joint, share] of [[B.neck1, 0.22], [B.neck2, 0.28], [B.head, 0.5]]) {
      T.a.set(0, 1, 0).applyQuaternion(T.r.copy(T.q).invert());
      joint.quaternion.premultiply(T.r.setFromAxisAngle(T.a, yaw * share));
      T.q.multiply(joint.quaternion);
    }
  }

  // leg joint angles (FK); legs.js then blends in the IK solution
  applyLegs(P) {
    const B = this.bones;
    for (const s of ['L', 'R']) {
      const m = s === 'L' ? 1 : -1, k = '_' + s;
      const sw = P['flS' + k];
      B['sc' + s].position.copy(B['sc' + s].userData.rest);
      B['sc' + s].rotation.set(sw * 0.25, 0, 0);
      B['sh' + s].rotation.set(sw * 0.75, 0, P['flZ' + k] * m, 'ZXY');
      B['el' + s].rotation.set(P['flE' + k], 0, 0);
      B['wr' + s].rotation.set(P['flW' + k], 0, 0);
      B['paw' + s].rotation.set(P['flP' + k], 0, 0);
      B['hp' + s].rotation.set(P['blH' + k], 0, P['blZ' + k] * m, 'ZXY');
      B['kn' + s].rotation.set(P['blK' + k], 0, 0);
      B['hk' + s].rotation.set(P['blA' + k], 0, 0);
      B['ft' + s].rotation.set(P['blP' + k], 0, 0);
      this.applyHelpers(s);
    }
  }
  applyHelpers(s) {
    const B = this.bones, I = this._id ||= new THREE.Quaternion();
    for (const [h, j] of [['elh', 'el'], ['hph', 'hp'], ['knh', 'kn']]) B[h + s].quaternion.slerpQuaternions(I, B[j + s].quaternion, 0.5);
  }

  applyTail(P, dt) {
    // integrate the wave phase so speed changes never make the tail jump
    this.tailPhase = (this.tailPhase || 0) + dt * 1.6 * P.tailWaveSpeed;
    this.tailRate = 0.75 + P.tailWave * P.tailWaveSpeed * 0.7; // how fast a segment may turn, see settleTail()
    const N = this.tail.length, drag = P.tailDrag || 0;
    for (let i = 0; i < N; i++) {
      const k = i / (N - 1), half = smoothstep(k, 0.3, 0.7);
      const wave = Math.sin(this.tailPhase - i * 0.42) * P.tailWave * (0.15 + 0.85 * k * k);
      const bx = lerp(P.tailBendX, P.tailTipX, half), by = lerp(P.tailBendY, P.tailTipY, half) + drag * (0.4 + k);
      if (i === 0) this.tail[i].rotation.set(P.tailPitch * 0.55, P.tailYaw * 0.6 + wave * 0.4, 0, 'YXZ');
      else if (i === 1) this.tail[i].rotation.set(P.tailPitch * 0.45 + bx, P.tailYaw * 0.4 + by + wave * 0.35, 0, 'YXZ');
      else this.tail[i].rotation.set(bx, by + wave * 0.35, 0, 'YXZ');
    }
  }

  // Keep the tail above the floor and, with `lay`, let it come down and rest there. Works on the
  // bent tail from the root to the tip, so the shape set by the pose is kept in plan view.
  settleTail(lay, dt) {
    const W = this._tw ||= { h: new THREE.Vector3(), p: new THREE.Vector3(), d: new THREE.Vector3(), e: new THREE.Vector3(), pq: new THREE.Quaternion(), q: new THREE.Quaternion(), r: new THREE.Quaternion() };
    this.pelvis.updateWorldMatrix(true, false);
    this.pelvis.getWorldQuaternion(W.pq);
    W.p.copy(this.tail[0].position).applyMatrix4(this.pelvis.matrixWorld);
    let prev = null;
    for (let i = 0; i < this.tail.length; i++) {
      const t = this.tail[i], k = i / this.tail.length, floor = GROUND + lerp(0.1, 0.045, k);
      W.q.copy(W.pq).multiply(t.quaternion);
      W.d.set(0, 0, -1).applyQuaternion(W.q);
      let flat = Math.hypot(W.d.x, W.d.z);
      const pitch = Math.atan2(W.d.y, flat);
      let want = pitch;
      if (lay > 0) want = lerp(pitch, clamp((floor - W.p.y) * 2.2, -0.9, 0.9), lay);
      // never dip below the floor
      want = Math.max(want, Math.asin(clamp((floor - W.p.y) / TAIL_SEG, -1, 0.7)));
      if (prev !== null) want = clamp(want, prev - 0.42, prev + 0.42);
      if (Math.abs(want - pitch) > 1e-4) {
        // a segment that points straight up or down has no heading of its own: take it from the previous one
        const k2 = i ? Math.max(0, 0.7 - flat) : 0, hx = W.d.x + W.h.x * k2, hz = W.d.z + W.h.z * k2;
        flat = Math.max(1e-3, Math.hypot(hx, hz));
        W.e.set((hx / flat) * Math.cos(want), Math.sin(want), (hz / flat) * Math.cos(want));
        W.q.premultiply(W.r.setFromUnitVectors(W.d, W.e));
        t.quaternion.copy(W.pq).invert().multiply(W.q); W.d.copy(W.e);
      }
      // a tail has some inertia: no segment snaps to a new direction
      const last = t.userData.last ||= t.quaternion.clone(), turn = last.angleTo(t.quaternion), max = (i ? this.tailRate : 4) * dt;
      if (turn > max) {
        t.quaternion.copy(last.slerp(t.quaternion, max / turn));
        W.q.copy(W.pq).multiply(t.quaternion); W.d.set(0, 0, -1).applyQuaternion(W.q); want = Math.asin(clamp(W.d.y, -1, 1));
      }
      last.copy(t.quaternion);
      prev = want; W.h.set(W.d.x, 0, W.d.z).normalize(); W.p.addScaledVector(W.d, TAIL_SEG); W.pq.copy(W.q);
    }
  }
}
