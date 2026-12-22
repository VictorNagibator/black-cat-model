// Leg IK, foot placement and gait.
//
// While a leg's IK weight is above zero its paw is planted on the floor at a fixed world position
// and the joints are solved so the paw stays put while the body moves above it. Paws only move
// when they take a step: as part of the gait (a lateral-sequence walk that turns into a trot as
// she speeds up) or, when standing, once the body has drifted too far from where they stand.
import * as THREE from 'three';
import { GROUND } from './cat.js';
import { BONES } from './anatomy.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const WALK = { BL: 0, FL: 0.25, BR: 0.5, FR: 0.75 }, TROT = { BL: 0, FL: 0.5, BR: 0.5, FR: 1.0 };
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
// bone direction for angle a (0 = straight down, + = towards the tail) in the (y, z) plane
const angleOf = (dy, dz) => Math.atan2(-dz, -dy);
const v = Array.from({ length: 8 }, () => new THREE.Vector3());
const q = Array.from({ length: 6 }, () => new THREE.Quaternion());

export class Legs {
  constructor(cat) {
    this.cat = cat;
    this.phase = 0; this.trot = 0;
    this.feet = {};
    const rest = (n) => new THREE.Vector3(...BONES[n][1]);
    for (const id of ['FL', 'FR', 'BL', 'BR']) {
      const front = id[0] === 'F', s = id[1], names = front ? ['sh', 'el', 'wr', 'paw'] : ['hp', 'kn', 'hk', 'ft'];
      const J = names.map((n) => rest(n + s)), top = rest((front ? 'sc' : 'hp') + s);
      this.feet[id] = {
        id, front, side: s, m: s === 'L' ? 1 : -1, bones: cat.legs[id],
        u: J[1].clone().sub(J[0]), l: J[2].clone().sub(J[1]), f: J[3].clone().sub(J[2]), // bone vectors
        rest: J[3].clone(), top, hipZ: J[0].z, hipX: J[0].x,
        restLeg: angleOf(J[2].y - top.y, J[2].z - top.z),
        planted: null, yaw: 0, swing: null, home: new THREE.Vector3(), homeYaw: 0, lift: 0, load: 1,
      };
    }
  }

  // drop all planted positions (e.g. for a jump or a pose without IK)
  release() { for (const f of Object.values(this.feet)) { f.planted = null; f.swing = null; } }
  get swinging() { return Object.values(this.feet).filter((f) => f.swing).length; }

  // motion: { speed, dir (world, unit), yaw, turn (rad/s) } of the root
  update(dt, Q, motion) {
    const cat = this.cat;
    cat.root.updateMatrixWorld(true);
    this.maxTurn = 17 * Math.max(dt, 1 / 120); // fastest believable joint rotation per frame
    const speed = Math.max(motion.speed, Math.abs(motion.turn || 0) * 0.35);
    const walking = speed > 0.12;
    this.trot = lerp(this.trot, smoothstep(speed, 2.7, 3.6), 1 - Math.exp(-4 * dt));
    const period = clamp(1.12 - speed * 0.16, 0.46, 1.05), duty = lerp(0.64, 0.5, this.trot);
    this.period = period;
    if (walking) this.phase = (this.phase + dt / period) % 1;
    const lead = motion.speed * period * duty * 0.5;

    for (const f of Object.values(this.feet)) {
      const w = Q[(f.front ? 'ikF_' : 'ikB_') + f.side];
      if (w < 0.02) { f.planted = null; f.swing = null; f.lift = 0; continue; }
      this.computeHome(f, Q, motion, walking ? lead : 0);
      // a paw that just started using IK is planted where the FK pose put it
      if (!f.planted) {
        f.planted = (f.front ? f.bones.paw : f.bones.ft).getWorldPosition(new THREE.Vector3()).setY(GROUND + f.rest.y);
        f.yaw = motion.yaw; f.swing = null;
      }
      if (walking) {
        const local = (this.phase + lerp(WALK[f.id], TROT[f.id], this.trot)) % 1;
        if (local >= duty) {
          if (!f.swing) f.swing = { from: f.planted.clone(), yaw: f.yaw, t: 0, dur: 0 };
          f.swing.t = Math.max(f.swing.t, (local - duty) / (1 - duty)); f.swing.gait = true;
        } else if (f.swing) this.land(f);
      } else if (f.swing) {
        // finish the step that is in the air
        f.swing.t += dt / (f.swing.dur || period * (1 - duty));
        if (f.swing.t >= 1) this.land(f);
      } else {
        // standing: a paw steps again once it is too far from where it belongs
        const d = Math.hypot(f.planted.x - f.home.x, f.planted.z - f.home.z);
        f.err = w > 0.9 ? d + Math.abs(wrap(f.homeYaw - f.yaw)) * 0.12 : 0;
        // never let it trail far behind while the body settles into another pose
        if (d > 0.42) f.planted.lerp(f.home, (d - 0.42) / d);
      }
    }
    if (!walking) this.adjust(Q);

    for (const f of Object.values(this.feet)) {
      const w = Q[(f.front ? 'ikF_' : 'ikB_') + f.side];
      if (!f.planted || w < 0.02) continue;
      const target = v[0].copy(f.planted);
      let yaw = f.yaw, lift = 0, flex = 0;
      if (f.swing) {
        // the paw peels off, folds under the leg, reaches forward and is set down softly
        const t = f.swing.t, u = t * t * t * (t * (6 * t - 15) + 10), amp = f.swing.low || 1;
        target.lerpVectors(f.swing.from, f.home, u);
        yaw = f.yaw + wrap(f.homeYaw - f.swing.yaw) * u;
        lift = Math.sin(Math.PI * Math.pow(t, 0.8)) * amp;
        flex = Math.sin(Math.PI * Math.min(1, t * 1.25)) * amp;
        target.y += lift * lerp(f.front ? 0.17 : 0.13, 0.24, this.trot);
      }
      f.lift = lift;
      f.load += ((f.swing ? 0 : 1) - f.load) * (1 - Math.exp(-14 * dt));
      if (f.front) this.solveFront(f, target, yaw, Q, w, flex); else this.solveHind(f, target, yaw, Q, w, flex);
      cat.applyHelpers(f.side);
    }
    if ((Q.reachR || 0) > 0.01) this.reach(Q, Q.reachR);
    for (const f of Object.values(this.feet)) for (const n of f.front ? ['sh', 'el'] : ['hp', 'kn']) (f.bones[n].userData.last ||= new THREE.Quaternion()).copy(f.bones[n].quaternion);
  }

  // The paw that is furthest from its place steps first, one paw at a time. Sitting down or getting
  // up, the hind paws shuffle almost together.
  adjust(Q) {
    const all = Object.values(this.feet), up = all.filter((f) => f.swing);
    const need = all.filter((f) => f.planted && !f.swing && f.err > (f.front ? 0.13 : 0.15)).sort((a, b) => b.err - a.err);
    for (const f of need) {
      const pair = up.length === 1 && !f.front && !up[0].front && f.err > 0.22 && up[0].swing.t > 0.25;
      if (up.length && !pair) continue;
      f.swing = { from: f.planted.clone(), yaw: f.yaw, t: 0, dur: 0.24 + Math.min(f.err, 0.8) * 0.18, low: clamp(f.err / 0.5, 0.3, 1) };
      up.push(f);
    }
  }

  land(f) { f.planted.copy(f.home); f.yaw = f.homeYaw; f.swing = null; f.err = 0; }

  // where the paw would stand for the current body position
  computeHome(f, Q, motion, lead) {
    const cat = this.cat, k = '_' + f.side;
    const p = (f.front ? f.bones.sh : f.bones.hp).getWorldPosition(v[1]);
    cat.root.worldToLocal(p);
    p.x = lerp(p.x, f.rest.x, 0.6) + (f.front ? Q['fxF' + k] : Q['fxB' + k]) * f.m;
    p.z += f.rest.z - f.hipZ + (f.front ? Q['fzF' + k] : Q['fzB' + k]);
    p.y = 0;
    cat.root.localToWorld(p);
    p.y = GROUND + f.rest.y;
    if (lead) p.addScaledVector(motion.dir, lead);
    f.home.copy(p); f.homeYaw = motion.yaw + (motion.turn || 0) * 0.12;
  }

  // Two-bone IK. Rotates `upper` (parent space target t, relative to the joint) and `lower`.
  // The leg is first tilted sideways so the target lies in its plane, then flexed in the plane.
  twoBone(upper, lower, U, Lw, t, bendBack, w) {
    t.y = Math.min(t.y, -0.1); // the limb always hangs down from the body, which keeps the solution from flipping over
    const r = Math.hypot(t.x, t.y), xr = clamp(U.x + Lw.x, -r * 0.95, r * 0.95);
    const rz = clamp(wrap(Math.atan2(t.y, t.x) + Math.acos(xr / Math.max(r, 1e-4))), -1.1, 1.1);
    const ty = -t.x * Math.sin(rz) + t.y * Math.cos(rz), tz = t.z;
    const L1 = Math.hypot(U.y, U.z), L2 = Math.hypot(Lw.y, Lw.z);
    const D = clamp(Math.hypot(ty, tz), Math.abs(L1 - L2) + 0.01, (L1 + L2) * 0.997);
    const base = angleOf(ty, tz), alpha = Math.acos(clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1));
    const a1 = bendBack ? base + alpha : base - alpha;
    const ey = -L1 * Math.cos(a1), ez = -L1 * Math.sin(a1);
    const a2 = angleOf((-D * Math.cos(base)) - ey, (-D * Math.sin(base)) - ez);
    const s = a1 - angleOf(U.y, U.z);
    q[0].setFromAxisAngle(Z, rz).multiply(q[1].setFromAxisAngle(X, s));
    upper.quaternion.slerp(q[0], w);
    lower.quaternion.slerp(q[0].setFromAxisAngle(X, wrap(a2 - angleOf(Lw.y, Lw.z) - s)), w);
    this.limit(upper); this.limit(lower);
  }

  // keep a joint from turning further than it could since the last frame
  limit(bone) {
    const last = bone.userData.last;
    if (!last) return;
    const a = last.angleTo(bone.quaternion);
    if (a > this.maxTurn) bone.quaternion.copy(q[5].copy(last).slerp(bone.quaternion, this.maxTurn / a));
  }

  // give a joint a world orientation: heading `yaw`, then pitched by `pitch`
  orient(bone, yaw, pitch, w) {
    bone.parent.getWorldQuaternion(q[2]).invert();
    q[3].setFromAxisAngle(Y, yaw).multiply(q[4].setFromAxisAngle(X, pitch));
    bone.quaternion.slerp(q[2].multiply(q[3]), w);
  }

  solveFront(f, target, yaw, Q, w, flex) {
    const { sc, sh, el, wr, paw } = f.bones, parent = sc.parent;
    // wrist above the planted toes; it folds back while the paw is in the air
    const roll = flex * 1.15, off = v[2].copy(f.f).applyAxisAngle(X, roll * 0.8).applyAxisAngle(Y, yaw);
    const wrist = v[3].copy(target).sub(off);
    // the shoulder blade swings with the leg and slides up on the side that carries weight
    parent.updateWorldMatrix(true, false);
    const t = parent.worldToLocal(v[4].copy(wrist)).sub(sc.userData.rest);
    const swing = clamp(wrap(angleOf(t.y, t.z) - f.restLeg), -1.3, 1.3);
    sc.rotation.set(lerp(sc.rotation.x, swing * 0.36, w), 0, 0);
    const reach = Math.max(0, 0.95 - Math.hypot(t.y, t.z));
    sc.position.copy(sc.userData.rest); sc.position.y += (0.035 * (f.load - 0.5) + reach * 0.12) * w;
    sc.updateWorldMatrix(false, false);
    const s = sc.worldToLocal(v[5].copy(wrist)).sub(sh.position);
    this.twoBone(sh, el, f.u, f.l, s, true, w);
    sh.updateWorldMatrix(false, false); el.updateWorldMatrix(false, false);
    this.orient(wr, yaw, roll * 0.8, w); wr.updateWorldMatrix(false, false);
    this.orient(paw, yaw, roll * 1.15, w); paw.updateWorldMatrix(false, true);
  }

  solveHind(f, target, yaw, Q, w, flex) {
    const { hp, kn, hk, ft } = f.bones, parent = hp.parent;
    // metaB lays the metatarsus down on the floor (sitting, crouching)
    flex *= 1 - 0.8 * Q.metaB; // a folded leg only shuffles
    const pitch = -Q.metaB * 1.24 + flex * 0.75;
    const off = v[2].copy(f.f).applyAxisAngle(X, pitch).applyAxisAngle(Y, yaw);
    const hock = v[3].copy(target).sub(off); hock.y -= Q.metaB * 0.035;
    parent.updateWorldMatrix(true, false);
    const t = parent.worldToLocal(v[4].copy(hock)).sub(hp.position);
    // with the hips tipped back (sitting down) a paw that is too far behind slides forward under her
    const fwd = v[6].set(Math.sin(yaw), 0, Math.cos(yaw)), fl = v[7].copy(fwd).applyQuaternion(parent.getWorldQuaternion(q[2]).invert());
    if (t.y > -0.1 && fl.y < -0.25) {
      const s = Math.min(0.5, (-0.1 - t.y) / fl.y);
      t.addScaledVector(fl, s);
      if (!f.swing) f.planted.addScaledVector(fwd, s);
    }
    t.z = Math.min(t.z, lerp(0.7, -0.13, smoothstep(Q.metaB, 0, 0.5))); // folded up, the hock stays behind the hip
    this.twoBone(hp, kn, f.u, f.l, t, false, w);
    hp.updateWorldMatrix(false, false); kn.updateWorldMatrix(false, false);
    this.orient(hk, yaw, pitch, w); hk.updateWorldMatrix(false, false);
    this.orient(ft, yaw, flex * 1.0, w); ft.updateWorldMatrix(false, true);
  }

  // right front paw reaching for a point given in head space (washing the face)
  reach(Q, w) {
    const f = this.feet.FR, { sc, sh, el, wr } = f.bones;
    const p = this.cat.head.localToWorld(v[3].set(Q.reachX, Q.reachY, Q.reachZ));
    sc.rotation.x = lerp(sc.rotation.x, -0.35, w); sc.updateWorldMatrix(true, false);
    this.twoBone(sh, el, f.u, f.l, sc.worldToLocal(p).sub(sh.position), true, w);
    wr.quaternion.slerp(q[0].setFromAxisAngle(X, Q.reachW * 0.5), w);
    f.bones.paw.quaternion.slerp(q[0].setFromAxisAngle(X, Q.reachW * 0.5), w);
    this.cat.applyHelpers('R');
    sh.updateWorldMatrix(false, true);
  }
}

const TAU = Math.PI * 2;
function wrap(a) { return a - TAU * Math.round(a / TAU); }
