// Short glossy coat rendered as "shells": the skin is drawn many times, each copy lifted a bit
// further along the hair and showing only the cross-sections of the strands at that height.
// All shells are instances of a single skinned draw call.
import * as THREE from 'three';

// 3D cellular noise: R = closeness to the nearest strand axis, G / B = random ids of the strand
function strandTexture(size = 48, cells = 10) {
  const n = cells ** 3, px = new Float32Array(n), py = new Float32Array(n), pz = new Float32Array(n), id = new Float32Array(n), id2 = new Float32Array(n);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < n; i++) { px[i] = rnd(); py[i] = rnd(); pz[i] = rnd(); id[i] = rnd(); id2[i] = rnd(); }
  const data = new Uint8Array(size ** 3 * 4), w = (i) => (i + cells) % cells;
  let o = 0;
  for (let z = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const X = (x + 0.5) / size * cells, Y = (y + 0.5) / size * cells, Z = (z + 0.5) / size * cells;
    const cx = Math.floor(X), cy = Math.floor(Y), cz = Math.floor(Z);
    let best = 9, bi = 0;
    for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = (w(cz + k) * cells + w(cy + j)) * cells + w(cx + i);
      const dx = cx + i + px[c] - X, dy = cy + j + py[c] - Y, dz = cz + k + pz[c] - Z;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; bi = c; }
    }
    data[o++] = 255 * Math.max(0, 1 - Math.sqrt(best) / 0.95);
    data[o++] = 255 * id[bi]; data[o++] = 255 * id2[bi]; data[o++] = 255;
  }
  return volume(data, size);
}
// plain random values; linear filtering turns them into smooth value noise
function valueTexture(size = 32) {
  const data = new Uint8Array(size ** 3 * 4);
  let seed = 11;
  for (let i = 0; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = seed & 255; }
  return volume(data, size);
}
function volume(data, size) {
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

const VERT = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
#include <shadowmap_pars_vertex>
attribute vec3 aDir; attribute vec4 aFur; attribute vec3 aColor;
#ifdef SHELL
attribute float aShell;
#endif
uniform float uBreath, uFurLen; uniform vec4 uCollar;
varying vec3 vRest, vDir, vN, vT, vView, vColor; varying vec4 vFur; varying float vH;
void main() {
  #ifdef SHELL
  vH = aShell;
  #else
  vH = 0.0;
  #endif
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <defaultnormal_vertex>
  vRest = position; vDir = aDir; vFur = aFur; vColor = aColor;
  // the collar presses the coat down
  float band = abs(dot(position, uCollar.xyz) - uCollar.w);
  vFur.x *= mix(1.0, smoothstep(0.03, 0.12, band), step(-9.0, uCollar.w));
  float len = vFur.x * uFurLen;
  // a strand leaves the skin at an angle and then lies down along the growth direction
  vec3 transformed = position + normal * uBreath * aFur.z;
  transformed += (normal * vH * (1.25 - 0.25 * vH) * 0.82 + aDir * (0.7 * vH + 1.15 * vH * vH)) * len;
  #include <skinning_vertex>
  vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vec3 dir = aDir;
  #ifdef USE_SKINNING
  dir = (skinMatrix * vec4(dir, 0.0)).xyz;
  #endif
  vN = normalize(transformedNormal); vT = normalize(normalMatrix * dir); vView = -mvPosition.xyz;
  vec4 worldPosition = modelMatrix * vec4(transformed, 1.0);
  #include <shadowmap_vertex>
}`;

const FRAG = /* glsl */`
precision highp sampler3D;
#include <common>
#include <packing>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
uniform sampler3D uStrand, uNoise;
uniform float uDensity; uniform vec3 uWhite;
varying vec3 vRest, vDir, vN, vT, vView, vColor; varying vec4 vFur; varying float vH;

float lobe(float t, float e) { return pow(max(0.0, 1.0 - t * t), e); }

void main() {
  float h = vH;
  vec3 n1 = texture(uNoise, vRest * 0.42).rgb * 2.0 - 1.0;
  vec3 n2 = texture(uNoise, vRest * 1.35 + 0.37).rgb * 2.0 - 1.0;
  // neighbouring tips lean towards each other and form small tufts
  vec3 q = vRest + (n1 * 0.16 + n2 * 0.09) * h * vFur.x;
  // the short coat of the face and paws is finer
  float fine = 1.0 - smoothstep(0.026, 0.044, vFur.x);
  vec4 st = mix(texture(uStrand, q * uDensity), texture(uStrand, q * uDensity * 1.83 + 0.31), fine);
  // strands thinner than a pixel are averaged out instead of sparkling
  float detail = 1.0 - smoothstep(0.3, 1.1, length(fwidth(vRest)) * uDensity * (10.0 + 8.0 * fine));
  float id = mix(0.5, st.g, detail), id2 = mix(0.5, st.b, detail);
  float alpha = 1.0;
  #ifdef SHELL
    if (vFur.x < 0.0012) discard;
    float u = h / (0.58 + 0.42 * id + 0.12 * n2.x);
    float cut = mix(0.16, 0.72, u * u);
    alpha = smoothstep(cut - 0.1, cut + 0.1, st.r) * (1.0 - smoothstep(0.8, 1.1, u));
    if (alpha < 0.03) discard;
  #endif

  vec3 N = normalize(vN), V = normalize(vView), T0 = normalize(vT);
  bool bare = vFur.x < 0.0012;
  float side = gl_FrontFacing ? 1.0 : -1.0; N *= side;
  // strand tangent: flatter towards the tip, with a slightly different angle for every hair
  vec3 jitter = vec3(id, id2, fract(id * 7.13 + id2)) - 0.5;
  // locks: noise stretched along the hair breaks the highlights up into streaks, also from afar
  // (hair thinner than a pixel scatters light more widely, so highlights get broad and soft)
  float soft = 1.0 - detail;
  vec3 g = normalize(vDir), a = vRest - g * dot(vRest, g) * 0.88 + n2 * 0.02;
  float lock = texture(uNoise, a * 0.95).r * 0.62 + texture(uNoise, a * 2.3 + 0.5).g * 0.38 - 0.5;
  vec3 T = normalize(T0 * (0.75 + 0.9 * h) + N * (0.55 - 0.45 * h) + jitter * 0.30 + n2 * 0.08 + N * lock * mix(0.95, 0.35, fine));

  // a few white hairs on the chest
  float chest = 1.0 - smoothstep(0.03, 0.17, length((vRest - uWhite) * vec3(1.0, 0.75, 0.6)));
  float white = step(1.0 - 0.10 * chest, id2) * smoothstep(0.2, 0.5, h) + step(0.9985, id2) * step(0.4, h) * 0.6;

  float occl = mix(0.34, 1.0, smoothstep(0.0, 0.85, h)) * mix(0.45, 1.0, vFur.w);
  vec3 base = vColor * (0.7 + 0.6 * id) * (1.0 + 0.18 * n1.y);
  base = mix(base, vec3(0.42, 0.40, 0.38), min(1.0, white));
  float sheen = vFur.y * (0.75 + 0.5 * id2) * (1.0 + mix(1.1, 0.5, fine) * lock);
  vec3 col = vec3(0.0);

  // hemisphere light: diffuse plus the soft reflection of a bright room
  #if NUM_HEMI_LIGHTS > 0
    vec3 up = hemisphereLights[0].direction;
    vec3 sky = hemisphereLights[0].skyColor, gnd = hemisphereLights[0].groundColor;
    vec3 amb = mix(gnd, sky, 0.5 + 0.5 * dot(N, up));
    col += base * amb * 0.9;
    vec3 R = normalize(up + V);
    col += amb * vec3(0.92, 0.97, 1.06) * lobe(dot(T, R), 7.0) * 0.0115 * sheen;
    float rimF = pow(1.0 - abs(dot(N, V)), 2.5);
    col += amb * rimF * 0.017 * sheen;
  #endif

  #if NUM_DIR_LIGHTS > 0
  DirectionalLight dl; vec3 L, H; float nl, sh;
  #pragma unroll_loop_start
  for ( int i = 0; i < NUM_DIR_LIGHTS; i ++ ) {
    dl = directionalLights[ i ];
    L = dl.direction; H = normalize(L + V);
    nl = dot(N, L); sh = 1.0;
    #if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )
    sh = getShadow( directionalShadowMap[ i ], directionalLightShadows[ i ].shadowMapSize, directionalLightShadows[ i ].shadowIntensity, directionalLightShadows[ i ].shadowBias, directionalLightShadows[ i ].shadowRadius, vDirectionalShadowCoord[ i ] );
    #endif
    if (bare) {
      float s = pow(max(0.0, dot(N, H)), 40.0) * 0.12 * vFur.y;
      col += dl.color * (vColor * max(0.0, nl) + s) * sh * 0.45;
    } else {
      float wrap = smoothstep(-0.25, 0.75, nl);
      float th = dot(T, H);
      // Kajiya-Kay: a narrow cool highlight and a wide warm one that is shifted along the hair
      float s1 = lobe(th + 0.06, mix(80.0, 13.0, soft)) * mix(1.0, 0.36, soft), s2 = lobe(th - 0.14, mix(16.0, 7.0, soft));
      float tl = dot(T, L);
      vec3 c = base * sqrt(max(0.0, 1.0 - tl * tl)) * wrap * 0.55;
      c += (vec3(0.86, 0.98, 1.16) * s1 * 0.052 + vec3(1.0, 0.86, 0.80) * s2 * 0.0060) * sheen * wrap * (0.35 + 1.3 * id);
      // light passing through the tips on the silhouette
      c += vec3(1.0, 0.66, 0.45) * pow(max(0.0, dot(-V, L)), 4.0) * pow(1.0 - abs(dot(N, V)), 2.0) * 0.05 * h;
      col += dl.color * c * sh;
    }
  }
  #pragma unroll_loop_end
  #endif

  gl_FragColor = vec4(bare ? col + vColor * 0.12 : col * occl, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Coat {
  // skin: arrays from buildSkin(); shells: number of fur layers
  constructor(skin, shells = 22) {
    this.shells = shells; this.max = shells;
    const g = new THREE.BufferGeometry();
    const add = (name, arr, n) => g.setAttribute(name, new THREE.BufferAttribute(arr, n));
    add('position', skin.position, 3); add('normal', skin.normal, 3); add('aDir', skin.dir, 3);
    add('aFur', skin.fur, 4); add('aColor', skin.color, 3);
    add('skinIndex', skin.skinIndex, 4); add('skinWeight', skin.skinWeight, 4);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(skin.index), 1));
    this.geometry = g;
    const s = new THREE.InstancedBufferGeometry();
    s.index = g.index;
    for (const k in g.attributes) s.setAttribute(k, g.attributes[k]);
    this.layer = new THREE.InstancedBufferAttribute(new Float32Array(shells), 1);
    s.setAttribute('aShell', this.layer);
    this.shellGeometry = s;

    this.uniforms = {
      uStrand: { value: strandTexture() }, uNoise: { value: valueTexture() },
      uBreath: { value: 0 }, uFurLen: { value: 1 }, uDensity: { value: 11.5 },
      uCollar: { value: new THREE.Vector4(0, 0, 0, -99) }, uWhite: { value: new THREE.Vector3(0, 1.24, 1.08) },
    };
    this.baseMaterial = this.material(false);
    this.shellMaterial = this.material(true);
    this.setShells(shells);
  }

  material(shell) {
    const lights = THREE.UniformsUtils.clone(THREE.UniformsLib.lights);
    return new THREE.ShaderMaterial({
      uniforms: { ...lights, ...this.uniforms }, lights: true,
      vertexShader: VERT, fragmentShader: FRAG, defines: shell ? { SHELL: 1 } : {},
      transparent: shell, side: shell ? THREE.FrontSide : THREE.DoubleSide,
    });
  }

  setShells(n) {
    this.shells = n;
    for (let i = 0; i < n; i++) this.layer.array[i] = (i + 1) / n;
    this.layer.needsUpdate = true;
    this.shellGeometry.instanceCount = n;
  }

  // meshes bound to the given skeleton
  meshes(skeleton) {
    const make = (geo, mat) => {
      const m = new THREE.SkinnedMesh(geo, mat);
      m.bind(skeleton, new THREE.Matrix4());
      m.frustumCulled = false; m.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 4);
      m.raycast = () => {};
      return m;
    };
    const base = make(this.geometry, this.baseMaterial), fur = make(this.shellGeometry, this.shellMaterial);
    base.castShadow = base.receiveShadow = fur.receiveShadow = true;
    fur.renderOrder = 2;
    return { base, fur };
  }
}
