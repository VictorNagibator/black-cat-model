// Props the cat interacts with.
import * as THREE from 'three';

// knitted fabric texture: vertical stitch columns made of little "V" loops, a heather
// colour noise, ribbing on the cuff and darker heel / toe patches (u runs cuff -> toe)
function knitTexture() {
  const W = 512, H = 256;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  const zones = (u) => (u > 0.9 ? 'toe' : u > 0.4 && u < 0.56 ? 'heel' : u < 0.13 ? 'cuff' : 'body');
  const base = { body: [148, 150, 156], cuff: [128, 130, 137], heel: [92, 94, 100], toe: [92, 94, 100] };
  const cols = 64, rows = 160;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = r / rows, z = zones(u);
      const [br, bg2, bb] = base[z];
      const n = (Math.random() - 0.5) * 26 + (z === 'cuff' && c % 2 ? -18 : 0);
      g.fillStyle = `rgb(${br + n},${bg2 + n},${bb + n + 2})`;
      // u is along the canvas width, v (around the sock) along its height
      const x = (r / rows) * W, y = (c / cols) * H, w = W / rows + 0.6, h = H / cols;
      g.fillRect(x, y, w, h);
      // a "V" stitch: two slanted strokes
      g.strokeStyle = `rgba(0,0,0,${0.18 + Math.random() * 0.1})`;
      g.lineWidth = 0.8;
      g.beginPath(); g.moveTo(x, y + 0.5); g.lineTo(x + w * 0.9, y + h * 0.5); g.lineTo(x, y + h - 0.5); g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// The shag rug from the photos: a woven base covered with tens of thousands of soft curly strands
// `spots`: contact shadows, see updateContact() in main.js: (x, z, radius, strength) each
export function makeRug(radius, top, strands, spots) {
  const g = new THREE.Group(), n = spots.value.length;
  const material = (o) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 1, ...o });
    m.onBeforeCompile = (s) => {
      s.uniforms.uSpot = spots;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vSpot;')
        .replace('#include <project_vertex>', `#include <project_vertex>
          vec4 sp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          sp = instanceMatrix * sp;
          #endif
          vSpot = (modelMatrix * sp).xz;`);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vSpot; uniform vec4 uSpot[${n}];`)
        .replace('#include <opaque_fragment>', `float occ = 1.0;
          for (int i = 0; i < ${n}; i++) { vec2 d = (vSpot - uSpot[i].xy) / uSpot[i].z; occ *= 1.0 - uSpot[i].w * exp(-dot(d, d)); }
          outgoingLight *= mix(vec3(1.0), vec3(occ, occ * 0.97, occ * 0.95), step(occ, 0.9999));
          #include <opaque_fragment>`);
    };
    return m;
  };
  const base = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius + 0.05, top - 0.03, 96, 1), material({ color: 0x54483c }));
  base.position.y = (top - 0.03) / 2; base.receiveShadow = true; g.add(base);
  // one strand: a narrow strip that rises from the base, bends over and lies down
  const N = 5, pos = [], nor = [], idx = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, x = 0.4 * t, y = 0.075 * Math.sin(Math.PI * Math.pow(t, 0.6)) - 0.02 * t, z = 0.05 * Math.sin(t * 5), w = 0.0125 * (1 - 0.35 * t * t);
    for (const s of [-1, 1]) { pos.push(x, y, z + s * w); nor.push(-0.25 * Math.cos(Math.PI * t), 0.85, s * 0.55); }
    if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setIndex(idx);
  const mesh = new THREE.InstancedMesh(geo, material({ side: THREE.DoubleSide }), strands);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
  for (let i = 0; i < strands; i++) {
    const r = Math.sqrt(Math.random()) * (radius - 0.03), a = Math.random() * Math.PI * 2, k = Math.random();
    p.set(Math.cos(a) * r, top - 0.055 + k * 0.03, Math.sin(a) * r);
    q.setFromEuler(e.set((Math.random() - 0.5) * 0.5, Math.random() * Math.PI * 2, (Math.random() - 0.5) * 0.25));
    mesh.setMatrixAt(i, m.compose(p, q, s.set(0.65 + Math.random() * 0.6, 0.7 + Math.random() * 0.6, 0.8 + Math.random() * 0.5)));
    // deeper strands are darker, which gives the pile its depth
    mesh.setColorAt(i, c.setHSL(0.075 + Math.random() * 0.025, 0.2 + Math.random() * 0.08, (0.2 + 0.24 * k) * (0.9 + Math.random() * 0.2)));
  }
  mesh.receiveShadow = true; mesh.frustumCulled = false; g.add(mesh);
  g.userData.strands = mesh; // its `count` can be lowered on slow machines
  return g;
}

// A felt toy mouse: a drop-shaped body with a pointed nose, round ears and a string tail
export function makeMouse() {
  const g = new THREE.Group();
  const felt = (color) => new THREE.MeshPhysicalMaterial({ color, roughness: 1, sheen: 1, sheenRoughness: 0.7, sheenColor: new THREE.Color(0xffe3ea), side: THREE.DoubleSide });
  const body = felt(0xd98aa4), pts = [];
  for (let i = 0; i <= 20; i++) { const t = i / 20; pts.push(new THREE.Vector2(0.2 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.72)), 0.8) * (1 - 0.35 * t) + (i && i < 20 ? 0.002 : 0), -0.32 + 0.68 * t)); }
  const b = new THREE.Mesh(new THREE.LatheGeometry(pts, 28), body);
  b.rotation.x = Math.PI / 2; b.scale.set(1, 1, 0.88); b.position.y = 0.15; g.add(b);
  const bead = new THREE.MeshPhysicalMaterial({ color: 0x15100f, roughness: 0.2, clearcoat: 1 });
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.026, 12, 10), bead); nose.position.set(0, 0.15, 0.36); g.add(nose);
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), bead); eye.position.set(0.06 * s, 0.215, 0.24); g.add(eye);
    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.085, 16, 8, 0, Math.PI * 2, 0, 1.1), felt(0xf0c3cf));
    ear.position.set(0.105 * s, 0.26, 0.08); ear.rotation.set(-0.9, 0, -0.5 * s); g.add(ear);
  }
  const tail = new THREE.CatmullRomCurve3([[0, 0.15, -0.3], [0.03, 0.07, -0.45], [-0.08, 0.04, -0.62], [0.05, 0.04, -0.8], [0.16, 0.04, -0.92]].map((p) => new THREE.Vector3(...p)));
  g.add(new THREE.Mesh(new THREE.TubeGeometry(tail, 30, 0.014, 6), felt(0xb86a86)));
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return g;
}

// A grey ankle sock lying flat on the floor: an L-shaped flattened tube (leg, heel corner,
// foot, rounded toe) with an open ribbed cuff and some soft crumples.
export function makeSock() {
  const path = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.15, 0, -1.25), // cuff
    new THREE.Vector3(-0.05, 0, -0.5),
    new THREE.Vector3(0.0, 0, 0.0),      // heel corner
    new THREE.Vector3(0.35, 0, 0.35),
    new THREE.Vector3(1.25, 0, 0.55),
    new THREE.Vector3(2.05, 0, 0.6),    // toe
  ], false, 'centripetal');
  const NU = 90, NV = 32;
  const pos = [], uv = [], idx = [];
  const c = new THREE.Vector3(), t = new THREE.Vector3(), side = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const seed = Math.random() * 10;
  for (let i = 0; i <= NU; i++) {
    const u = i / NU;
    path.getPointAt(u, c);
    path.getTangentAt(u, t);
    side.crossVectors(t, up).normalize();
    // half-width along the sock: cuff, leg, wider heel, foot, rounded toe
    let w = 0.36 + 0.05 * Math.exp(-((u - 0.45) ** 2) / 0.006);
    if (u > 0.9) w *= Math.sqrt(Math.max(0, 1 - ((u - 0.9) / 0.1) ** 2)) * 0.85 + 0.15 * (1 - (u - 0.9) / 0.1);
    const crumple = 0.025 * Math.sin(u * 23 + seed) + 0.02 * Math.sin(u * 41 + seed * 2);
    for (let j = 0; j <= NV; j++) {
      const a = (j / NV) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // flattened cross-section: rounded top, flat bottom resting on the floor
      const h = sa > 0 ? 0.11 + crumple : 0.03;
      const r = w * (1 + 0.04 * Math.sin(a * 3 + u * 9 + seed));
      pos.push(c.x + side.x * r * ca, Math.max(0, 0.035 + sa * h), c.z + side.z * r * ca);
      uv.push(u, j / NV);
    }
  }
  for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
    const a = i * (NV + 1) + j, b = a + NV + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const tex = knitTexture();
  const mat = new THREE.MeshPhysicalMaterial({
    color: 0xb9bbc2, map: tex, bumpMap: tex, bumpScale: 2.5, roughness: 1, sheen: 1,
    sheenColor: new THREE.Color(0xd8dce4), sheenRoughness: 0.8, side: THREE.DoubleSide,
  });
  const g = new THREE.Group();
  const sock = new THREE.Mesh(geo, mat);
  sock.castShadow = true; sock.receiveShadow = true;
  g.add(sock);
  // the open cuff: a slightly raised ribbed rim with a dark opening
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 8, 32), new THREE.MeshPhysicalMaterial({ color: 0x7f8188, roughness: 1, sheen: 1, sheenColor: new THREE.Color(0xc8ccd4) }));
  rim.scale.set(0.37, 0.12, 1);
  const hole = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: 0x2a2b30 }));
  hole.scale.set(0.33, 0.07, 1);
  const cuff = new THREE.Group();
  cuff.add(rim, hole);
  path.getPointAt(0, c); path.getTangentAt(0, t);
  cuff.position.set(c.x, 0.09, c.z);
  cuff.lookAt(c.x - t.x, 0.09, c.z - t.z);
  g.add(cuff);
  // centre the sock on its own origin and scale it to a cat-sized ankle sock
  g.children.forEach((o) => o.position.add(new THREE.Vector3(-0.45, 0, 0.2)));
  g.scale.setScalar(0.62);
  return g;
}
