// Eyes: an iris seen through a refracting cornea, a slit pupil and soft eyelids that slide over
// the eyeball.
import * as THREE from 'three';

const { lerp, clamp, smoothstep } = THREE.MathUtils;

function eyeMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uPupil: { value: 0.4 }, uLid: { value: 0 }, uSide: { value: 1 },
      uLight: { value: new THREE.Vector3(0.45, 0.65, 0.6).normalize() }, // direction to the window, view-independent
    },
    vertexShader: /* glsl */`
      varying vec3 vP, vE, vNw, vVw;
      void main(){
        vP = position;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vE = (inverse(modelMatrix) * vec4(cameraPosition, 1.0)).xyz;
        vNw = normalize(mat3(modelMatrix) * normal); vVw = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */`
      uniform float uPupil, uLid, uSide; uniform vec3 uLight;
      varying vec3 vP, vE, vNw, vVw;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 n = normalize(vP), v = normalize(vE - vP);
        // refract the view ray at the cornea and follow it down to the flat iris
        vec3 r = refract(-v, n, 1.0 / 1.34);
        float depth = 0.70;
        vec3 p = n + r * max(0.0, (n.z - depth) / max(0.15, -r.z));
        float R = 0.70, d = length(p.xy) / R, ang = atan(p.y, p.x);
        // pupil: intersection of two circles, a pointed slit that opens up to a full circle
        float w = clamp(uPupil, 0.03, 1.0) * 0.60, H = mix(0.50, 0.60, uPupil);
        float c = (H * H - w * w) / (2.0 * w), rad = c + w;
        float pupil = length(vec2(abs(p.x) + c, p.y)) - rad;
        float fib = noise(vec2(ang * 26.0, d * 3.0)) * 0.6 + noise(vec2(ang * 60.0, d * 5.0)) * 0.4;
        float cloud = noise(p.xy * 7.0 + 3.0);
        vec3 inner = vec3(0.47, 0.52, 0.15), mid = vec3(0.70, 0.64, 0.21), outer = vec3(0.56, 0.42, 0.10);
        vec3 col = mix(inner, mid, smoothstep(0.0, 0.42, pupil + 0.08 * cloud));
        col = mix(col, outer, smoothstep(0.66, 1.0, d) * 0.75);
        col *= 0.70 + 0.42 * fib + 0.16 * cloud;
        col *= 1.0 - 0.94 * smoothstep(0.90, 1.0, d);
        col = mix(vec3(0.0035, 0.004, 0.005), col, smoothstep(-0.012, 0.018, pupil));
        // caustic: the side of the iris opposite to the light is brighter
        vec3 N = normalize(vNw), V = normalize(vVw);
        float lit = 0.5 + 0.5 * max(0.0, dot(N, uLight));
        col *= lit * (0.92 + 0.35 * dot(p.xy, vec2(-0.5 * uSide, -0.5)));
        // shadow of the upper lid and of the brow
        col *= mix(1.0, 0.42, smoothstep(0.05, 0.72, n.y + uLid * 0.9));
        col = mix(col, vec3(0.012, 0.007, 0.006), smoothstep(1.0, 1.08, d));
        // reflections: a window with a cross bar, a soft sky and a dark floor
        vec3 rf = reflect(-V, N);
        vec3 X = normalize(cross(vec3(0,1,0), uLight)), Y = cross(uLight, X);
        vec2 q = vec2(dot(rf, X), dot(rf, Y)) / max(0.05, dot(rf, uLight));
        float win = step(0.0, dot(rf, uLight)) * smoothstep(0.24, 0.20, abs(q.x)) * smoothstep(0.32, 0.28, abs(q.y))
          * (1.0 - 0.85 * smoothstep(0.03, 0.015, abs(q.x))) * (1.0 - 0.85 * smoothstep(0.03, 0.015, abs(q.y - 0.05)));
        float fres = 0.03 + 0.97 * pow(1.0 - max(0.0, dot(N, V)), 5.0);
        col += vec3(0.95, 1.0, 1.05) * win * 1.1;
        col += mix(vec3(0.10, 0.07, 0.05), vec3(0.75, 0.78, 0.82), smoothstep(-0.2, 0.6, rf.y)) * fres * 0.6;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// An eyelid is a patch of a sphere between the lid edge and the eye socket. Its shape is
// recomputed whenever the lid moves, so the opening keeps a natural almond outline.
class Lid {
  constructor(R, up, material, rimMaterial) {
    this.R = R; this.up = up; this.NU = 26; this.NV = 9; this.last = null;
    const n = (this.NU + 1) * (this.NV + 1), idx = [];
    for (let j = 0; j < this.NV; j++) for (let i = 0; i < this.NU; i++) {
      const a = j * (this.NU + 1) + i, b = a + 1, c = a + this.NU + 1, d = c + 1;
      if (up) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    this.geo.setIndex(idx);
    this.mesh = new THREE.Mesh(this.geo, material);
    // wet dark margin along the edge
    this.NR = 6;
    const rn = (this.NU + 1) * (this.NR + 1), ri = [];
    for (let i = 0; i < this.NU; i++) for (let j = 0; j < this.NR; j++) {
      const a = i * (this.NR + 1) + j, b = a + this.NR + 1;
      ri.push(a, b, a + 1, a + 1, b, b + 1);
    }
    this.rimGeo = new THREE.BufferGeometry();
    this.rimGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rn * 3), 3));
    this.rimGeo.setIndex(ri);
    this.rim = new THREE.Mesh(this.rimGeo, rimMaterial);
    this.mesh.add(this.rim);
    this.mesh.frustumCulled = this.rim.frustumCulled = false;
  }

  // close: 0 = wide open, 1 = shut. `s` mirrors the shape for the other eye
  set(close, other, s) {
    const key = close * 1000 + other;
    if (this.last !== null && Math.abs(this.last - key) < 1e-4) return;
    this.last = key;
    const { NU, NV, NR, R, up } = this;
    const pos = this.geo.attributes.position.array, rim = this.rimGeo.attributes.position.array;
    const on = (a, b, r, out) => { // azimuthal map from angles around the eye axis to the sphere
      const q = Math.hypot(a, b) || 1e-6, k = Math.sin(q) / q;
      return out.set(a * k * r * s, b * k * r, Math.cos(q) * r);
    };
    const edge = (u) => {
      // corners: the inner one sits lower and is drawn out towards the nose
      const x = lerp(-1.0, 0.93, u), line = lerp(-0.3, 0.12, u) - 0.05 * Math.sin(Math.PI * u);
      const arch = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.92))), 0.62);
      const shut = -0.2 * arch;
      const open = up ? 0.84 * arch : -0.7 * arch;
      return [x, line + lerp(open, shut + (up ? -0.03 : 0.0), close)];
    };
    const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), n = new THREE.Vector3(), o = new THREE.Vector3();
    for (let i = 0; i <= NU; i++) {
      const u = i / NU, [ex, ey] = edge(u);
      const ang = Math.PI * (1 - u), rx = 1.5 * Math.cos(ang), ry = 1.5 * Math.sin(ang) * (up ? 1 : -1);
      for (let j = 0; j <= NV; j++) {
        const v = j / NV;
        on(lerp(ex, rx, v), lerp(ey, ry, v), R * (1 + 0.035 * Math.sin(Math.PI * Math.min(1, v * 1.6)) * (0.4 + 0.6 * close)), p);
        p.toArray(pos, (j * (NU + 1) + i) * 3);
      }
      const e0 = edge(Math.max(0, u - 0.01)), e1 = edge(Math.min(1, u + 0.01));
      on(ex, ey, R, p); on(e0[0], e0[1], R, a); on(e1[0], e1[1], R, b);
      t.subVectors(b, a).normalize(); n.copy(p).normalize(); o.crossVectors(t, n);
      const thick = R * 0.05 * (0.45 + 0.55 * Math.sin(Math.PI * u));
      for (let j = 0; j <= NR; j++) {
        const w = (j / NR) * Math.PI * 2;
        const q = a.copy(p).addScaledVector(n, Math.cos(w) * thick * 0.8).addScaledVector(o, Math.sin(w) * thick);
        q.toArray(rim, (i * (NR + 1) + j) * 3);
      }
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.computeVertexNormals();
    this.rimGeo.attributes.position.needsUpdate = true; this.rimGeo.computeVertexNormals();
  }
}

export class Eye {
  // cfg: { x, y, z, r, yaw } in head space; s = 1 for the left eye, -1 for the right one
  constructor(cfg, s, lidMaterial, rimMaterial) {
    this.s = s;
    this.group = new THREE.Group();
    this.group.position.set(cfg.x * s, cfg.y, cfg.z);
    this.group.rotation.set(-0.06, cfg.yaw * s, 0);
    this.material = eyeMaterial(); this.material.uniforms.uSide.value = s;
    this.ball = new THREE.Group();
    const g = new THREE.SphereGeometry(1, 40, 28);
    const eye = new THREE.Mesh(g, this.material); eye.scale.setScalar(cfg.r);
    this.ball.add(eye); this.group.add(this.ball);
    this.upper = new Lid(cfg.r * 1.035, true, lidMaterial, rimMaterial);
    this.lower = new Lid(cfg.r * 1.03, false, lidMaterial, rimMaterial);
    // the inner surface of a mirrored lid must still face outwards
    this.group.add(this.upper.mesh, this.lower.mesh);
  }

  update(up, low, pupil) {
    up = clamp(up, 0, 1); low = clamp(low, 0, 1);
    // when one lid is nearly shut the other one meets it
    this.upper.set(up, 0, this.s); this.lower.set(Math.max(low, smoothstep(up, 0.8, 1) * 0.98), 0, this.s);
    this.material.uniforms.uPupil.value = pupil; this.material.uniforms.uLid.value = up;
  }
}
