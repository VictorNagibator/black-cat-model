import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Cat, BASE, GROUND } from './cat.js';
import { POSES, poseOf, both } from './poses.js';
import { CatAudio } from './audio.js';
import { Legs } from './legs.js';
import { makeSock, makeMouse, makeRug } from './props.js';
import { t, getLang, setLang, applyI18n, store } from './i18n.js';

const $ = (s) => document.querySelector(s);
// `?debug` keeps the drawing buffer (for screenshots) and exposes `window.app` for tinkering in the console.
const DEBUG = new URLSearchParams(location.search).has('debug');

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: DEBUG });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
$('#stage').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xe9dccd);
scene.fog = new THREE.Fog(0xe9dccd, 28, 60);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;

const camera = new THREE.PerspectiveCamera(35, innerWidth / innerHeight, 0.1, 200);
const NARROW = innerWidth <= 700; // phones: the panel covers the lower part of the screen
camera.position.set(...(NARROW ? [5.2, 2.4, 8.0] : [4.4, 2.5, 6.0]));
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(...(NARROW ? [0, -0.3, 0.4] : [-0.55, 1.05, 0.65]));
controls.enableDamping = true;
controls.minDistance = 2.4; controls.maxDistance = 22;
controls.maxPolarAngle = Math.PI * 0.49;
controls.enablePan = false;

scene.add(new THREE.HemisphereLight(0xf2f5ff, 0x7a6a5e, 1.1));
const key = new THREE.DirectionalLight(0xfff1e0, 3.1);
key.position.set(6, 10, 7);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 40 });
key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 4;
scene.add(key);
const rim = new THREE.DirectionalLight(0xe6ecfa, 1.7);
rim.position.set(-6, 6, -8);
scene.add(rim);
const fill = new THREE.DirectionalLight(0xffe6d8, 0.6);
fill.position.set(-8, 3, 6);
scene.add(fill);

// floor and a fluffy shag rug (like the one in the photos)
const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 64), new THREE.MeshStandardMaterial({ color: 0xcdb8a3, roughness: 0.95 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const SMALL = Math.min(innerWidth, innerHeight) < 600 || (navigator.hardwareConcurrency || 8) <= 4; // phones and weak laptops
// soft contact shadows: one spot under every paw and a few under the body, each getting fainter
// and wider the higher that part is above the rug
const SPOTS = ['pelvis', 'lumbar', 'thorax', 'chest', 'head', 'pawL', 'pawR', 'ftL', 'ftR'];
const spots = { value: SPOTS.map(() => new THREE.Vector4(0, 0, 1, 0)) };
const rug = makeRug(8.5, GROUND, SMALL ? 40000 : 95000, spots);
scene.add(rug);

// ---------- Cat ----------
const cat = new Cat({ shells: SMALL ? 14 : 22 });
scene.add(cat.root);
const legs = new Legs(cat);

const _cp = new THREE.Vector3();
function updateContact() {
  SPOTS.forEach((n, i) => {
    const paw = i > 4, b = n === 'head' ? cat.head : cat.bones[n];
    b.getWorldPosition(_cp);
    const h = Math.max(0, _cp.y - GROUND - (paw ? 0.1 : 0.42));
    const s = spots.value[i];
    if (paw) s.set(_cp.x, _cp.z, 0.19 + h * 0.5, 0.8 * Math.max(0, 1 - h * 2.2));
    else s.set(_cp.x, _cp.z, 0.5 + h * 0.3, 0.6 / (1 + h * 2.2));
  });
}
const P = poseOf('stand');
let poseName = 'stand';
const audio = new CatAudio();

// ---------- Props ----------
let prop = null;
function setProp(obj, pos) {
  if (prop) scene.remove(prop);
  prop = obj;
  if (obj) { obj.position.copy(pos); scene.add(obj); }
}

// laser pointer dot
const laserDot = new THREE.Mesh(new THREE.CircleGeometry(0.09, 20), new THREE.MeshBasicMaterial({ color: 0xff2030, toneMapped: false }));
laserDot.rotation.x = -Math.PI / 2;
const laserGlow = new THREE.Mesh(new THREE.CircleGeometry(0.28, 20), new THREE.MeshBasicMaterial({ color: 0xff3040, transparent: true, opacity: 0.35, toneMapped: false, depthWrite: false }));
laserGlow.position.z = 0.002; laserDot.add(laserGlow);
laserDot.visible = false; scene.add(laserDot);

// ---------- Emotes (floating speech bubbles) ----------
const emoteLayer = $('#emotes');
function emote(text, cls = '') {
  const el = document.createElement('div');
  el.className = 'emote ' + cls; el.textContent = text;
  const off = (Math.random() - 0.5) * 60;
  el.dataset.off = off; el.dataset.t0 = performance.now();
  emoteLayer.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}
const _v = new THREE.Vector3();
function updateEmotes() {
  cat.head.getWorldPosition(_v); _v.y += 0.9; _v.project(camera);
  const x = (_v.x * 0.5 + 0.5) * innerWidth, y = (-_v.y * 0.5 + 0.5) * innerHeight;
  for (const el of emoteLayer.children) {
    const t = (performance.now() - el.dataset.t0) / 1000;
    el.style.transform = `translate(${x + +el.dataset.off - 20}px, ${y - t * 50}px)`;
    el.style.opacity = String(Math.max(0, 1 - Math.max(0, t - 1.2) / 0.9));
  }
}

// ---------- Behaviour ----------
const brain = {
  action: null,       // { steps, i, t, name }
  walkTarget: null,
  walkSpeed: 0, turn: 0, laserTurn: 0,
  yaw: 0, pos: new THREE.Vector3(),
  look: { yaw: 0, pitch: 0, target: new THREE.Vector3(), mode: 'camera', lastMouse: -1e9 },
  blink: 0, nextBlink: 2,
  petting: null, purrUntil: 0,
  idle: 0, nextAuto: 10,
  laser: false, laserState: 'watch', laserStill: 0, laserPrev: new THREE.Vector3(), jump: null,
  extraLook: null,
  goal: 'stand', path: [], hopT: 0,          // pose transitions
  eye: { yaw: 0, pitch: 0, sy: 0, sp: 0, next: 0.5 }, // saccades
  slowBlink: 0, nextSlowBlink: 9,
  earT: 4, tailFlick: 0, nextFlick: 5,
  motion: { speed: 0, dir: new THREE.Vector3(0, 0, 1) }, prevPos: new THREE.Vector3(),
};

// Poses are connected the way a real cat moves between them: to lie down from standing
// she sits first, to get up from her side she rolls onto her chest first, and so on.
const POSE_GRAPH = {
  stand: ['sit', 'sphinx'],
  sit: ['stand', 'loaf', 'sphinx'],
  loaf: ['sit', 'sphinx', 'side'],
  sphinx: ['stand', 'sit', 'loaf', 'side'],
  side: ['sphinx', 'loaf', 'sleep', 'back'],
  sleep: ['side'],
  back: ['side'],
};
function posePath(from, to) {
  const prev = { [from]: null }, queue = [from];
  while (queue.length) {
    const n = queue.shift();
    if (n === to) break;
    for (const m of POSE_GRAPH[n] || []) if (!(m in prev)) { prev[m] = n; queue.push(m); }
  }
  const path = [];
  for (let n = to; n && n !== from; n = prev[n]) path.unshift(n);
  return path;
}
function setPose(name) {
  if (!POSES[name]) return;
  brain.idle = 0;
  if (name === brain.goal && (poseName === name || brain.path.length)) return;
  brain.goal = name;
  brain.path = posePath(poseName, name);
  if (brain.path.length) { poseName = brain.path.shift(); brain.hopT = 0; }
  updateUI();
}
const hopsTo = (name) => posePath(brain.goal, name).length + brain.path.length;

// an action is a list of steps: { d, set, add, fn(t, P), rate, enter(), emote, sound, pose }
function play(name, steps, opts = {}) {
  brain.action = { name, steps, i: -1, t: 0, ...opts };
  nextStep();
  brain.idle = 0;
}
function nextStep() {
  const a = brain.action;
  a.i++; a.t = 0;
  if (a.i >= a.steps.length) { const done = a.onDone; brain.action = null; done && done(); return; }
  const s = a.steps[a.i];
  s.enter && s.enter();
  if (s.emote) emote(t(s.emote), s.emoteCls);
  if (s.sound === 'meow') audio.meow(s.kind);
  if (s.pose) setPose(s.pose);
}
function needPose(names, steps) {
  // switch to a suitable pose first if needed
  if (names.includes(brain.goal) && !brain.path.length) return steps;
  return [{ d: 0.5 + 0.9 * Math.max(1, hopsTo(names[0])), pose: names[0] }, ...steps];
}

const R = (a, b) => a + Math.random() * (b - a);
const lerp = THREE.MathUtils.lerp;
const ACTIONS = {
  yawn: () => play('yawn', [
    { d: 0.5, add: { headPitch: -0.2 }, set: { jaw: 0.35, lidUp: 0.6, earBack: 0.4 } },
    { d: 1.2, add: { headPitch: -0.38, neckPitch: -0.1 }, set: { jaw: 1, lidUp: 1, lidLow: 0.6, earBack: 0.9, tongueUp: 0.6, whisk: 0.5 }, rate: 6 },
    { d: 0.35, set: { jaw: 0.1, lidUp: 0.6 }, rate: 8 },
    { d: 0.45, set: { tongue: 0.25, tongueUp: 0.7, lidUp: 0.45 } },
    { d: 0.4, set: { lidUp: 0.3 } },
  ]),
  meow: () => play('meow', [
    { d: 0.15, add: { headPitch: -0.12 } },
    { d: 0.55, add: { headPitch: -0.2 }, set: { jaw: 0.55, lidUp: 0.15, pupil: 0.7 }, sound: 'meow', emote: 'e.meow', rate: 10 },
    { d: 0.4, set: { jaw: 0 } },
  ]),
  blep: () => play('blep', [
    { d: 0.3, set: { tongue: 0.12 } },
    { d: 4.0, set: { tongue: 0.34, lidUp: 0.3 }, emote: 'e.blep' },
    { d: 0.4, set: { tongue: 0 } },
  ]),
  // sniff: a sock appears a few steps away; she walks over, leans down and sniffs it, then
  // lifts her head with the mouth slightly open and eyes half closed (the flehmen response
  // cats show when they study a new smell), and finally licks her nose
  sniff: () => {
    const a = brain.yaw + R(-0.7, 0.7), r = R(3.8, 4.6);
    const at = brain.pos.clone().add(new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r));
    if (at.length() > 6) at.setLength(6);
    at.y = GROUND + 0.04;
    const sock = makeSock(); sock.rotation.y = R(0, Math.PI * 2);
    setProp(sock, at);
    brain.action = null; brain.toyChase = null;
    brain.sniff = { p: at, sock };
    brain.extraLook = at.clone().setY(0.25);
    emote('?', 'big');
    if (brain.goal !== 'stand') setPose('stand');
    brain.walkTarget = at.clone();
  },
  // wash: lick the paw held in front of the mouth, then wipe it over the cheek and ear
  // (the paw is driven by IK towards points in head space, so it never goes through the face)
  wash: () => play('wash', needPose(['sit'], [
    { d: 0.8, set: { ikF_R: 0, reachR: 1, reachX: -0.07, reachY: -0.44, reachZ: 0.5, reachW: -0.7, look: 0 }, add: { headPitch: 0.34, neckPitch: 0.12, headYaw: -0.12, chestRoll: 0.06 }, rate: 4 },
    ...[0, 1].flatMap(() => [
      { d: 2.2, fn: (t, p) => {
        const l = Math.sin(t * 10.5); // licks: the head nods along with the tongue
        Object.assign(p, { ikF_R: 0, reachR: 1, reachX: -0.07, reachY: -0.42 + l * 0.015, reachZ: 0.5, reachW: -0.7, look: 0 });
        p.headPitch += 0.34 - l * 0.08; p.neckPitch += 0.12; p.headYaw -= 0.12; p.chestRoll += 0.06;
        p.tongue = 0.22 + Math.max(0, l) * 0.22; p.tongueUp = 0.1 - l * 0.35; p.jaw = 0.12; p.lidUp = 0.72;
      }, rate: 9 },
      { d: 2.5, fn: (t, p) => {
        const w = 0.5 - 0.5 * Math.cos(t * 5); // wipes from behind the ear down to the nose
        Object.assign(p, { ikF_R: 0, reachR: 1, reachX: -0.33 - 0.05 * w, reachY: -0.3 + 0.38 * w, reachZ: 0.5 - 0.2 * w, reachW: 0.75, look: 0 });
        p.headPitch += 0.3 - 0.1 * w; p.neckPitch += 0.12; p.headYaw += 0.1 - 0.2 * w; p.headRoll += 0.1 + 0.2 * w; p.chestRoll += 0.06;
        p.lidUp = 0.95; p.lidLow = 0.5; p.earR = -0.6 * w;
      }, rate: 7 },
    ]),
    { d: 0.9, set: { reachR: 0 } }, // paw goes back down (IK takes over again)
  ])),
  // stretch: a deep bow with the chest near the floor, then forward onto the front legs with one
  // hind leg after the other trailing behind
  stretch: () => play('stretch', needPose(['stand'], [
    { d: 1.7, set: { fzF: 0.62, fzB: -0.06, torsoY: 1.16, torsoZ: -0.22, pitch: 0.44, chestBend: -0.2, pelvisBend: 0.12, tailPitch: 0.5, tailBendX: 0.05, lidUp: 0.85, neckPitch: -0.62, headPitch: -0.05, earBack: 0.4, look: 0 }, rate: 2.6 },
    { d: 0.9, set: { fzF: 0.66, fzB: -0.06, torsoY: 1.13, torsoZ: -0.26, pitch: 0.47, chestBend: -0.26, pelvisBend: 0.16, tailPitch: 0.65, tailBendX: 0.05, lidUp: 1, lidLow: 0.6, jaw: 0.75, tongueUp: 0.5, neckPitch: -0.7, headPitch: -0.12, earBack: 0.7, look: 0 }, rate: 4 },
    { d: 1.2, set: { torsoY: 1.33, torsoZ: 0.3, pitch: -0.1, chestBend: -0.12, neckPitch: -0.2, headPitch: 0.2, fzF: -0.24, fzB_R: -0.32, fzB_L: -0.62, metaB: -0.35, tailPitch: -0.5, lidUp: 0.6, look: 0.3 }, rate: 2.6 },
    { d: 1.0, set: { torsoY: 1.33, torsoZ: 0.3, pitch: -0.1, chestBend: -0.12, neckPitch: -0.2, headPitch: 0.2, fzF: -0.24, fzB_R: -0.62, fzB_L: -0.32, metaB: -0.35, tailPitch: -0.5, lidUp: 0.6, look: 0.3 }, rate: 2.6 },
    { d: 0.5 },
  ].map(fixBoth))),
  boop: () => { audio.boop(); play('boop', [
    { d: 0.14, set: { lidUp: 1, lidLow: 0.7, earBack: 0.3 }, add: { headPitch: -0.14 }, emote: 'e.boop', emoteCls: 'big', rate: 25 },
    { d: 0.3, set: { whisk: 0.4, pupil: 0.8 }, add: { headPitch: -0.06 } },
    { d: 0.45, set: { tongue: 0.25, tongueUp: 0.75 } },
  ]); },
  tail: () => { audio.hiss(); play('tail', [
    { d: 1.0, set: { tailWave: 0.7, tailWaveSpeed: 5, earBack: 1, lidUp: 0.35, pupil: 0.15 }, emote: 'e.tail', rate: 8 },
    { d: 0.5, set: { earBack: 0.4 } },
  ]); },
  trap: () => play('trap', [
    { d: 2.2, fn: (t, p) => {
      Object.assign(p, both({ flS: 0.12, flE: -0.75, flW: 1.35, flP: 0.4, flZ: -0.2 }));
      const k = Math.sin(t * 20);
      p.blH_L = -0.95 + k * 0.3; p.blH_R = -0.95 - k * 0.3; p.blK_L = 0.45 - k * 0.35; p.blK_R = 0.45 + k * 0.35; p.blZ_L = p.blZ_R = 0.05;
      p.jaw = 0.3; p.earBack = 1; p.pupil = 0.95; p.headPitch -= 0.2;
    }, emote: 'e.trap', rate: 14 },
    { d: 0.6 },
  ]),
};
const smooth = THREE.MathUtils.smoothstep;
// hunting crouch: belly close to the rug, hocks folded, head low and level
function crouch(p, c) {
  p.torsoY -= 0.42 * c; p.pitch += 0.05 * c; p.metaB = 0.55 * c;
  p.fzF_L += 0.2 * c; p.fzF_R += 0.12 * c; p.fzB_L += 0.3 * c; p.fzB_R += 0.22 * c;
  p.neckPitch += 0.42 * c; p.headPitch -= 0.36 * c; p.tailPitch = THREE.MathUtils.lerp(p.tailPitch, -0.35, c);
}
function fixBoth(s) { if (s.set) s.set = both(s.set); return s; }

function forward() { return new THREE.Vector3(Math.sin(brain.yaw), 0, Math.cos(brain.yaw)); }

// ---------- Input ----------
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();
let pointerDown = null;
function setMouse(e) {
  mouse.x = (e.clientX / innerWidth) * 2 - 1;
  mouse.y = -(e.clientY / innerHeight) * 2 + 1;
}
function pickCat() {
  raycaster.setFromCamera(mouse, camera);
  const hit = raycaster.intersectObjects(cat.parts, false)[0];
  return hit ? hit : null;
}
const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -GROUND);
function floorPoint() {
  raycaster.setFromCamera(mouse, camera);
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(floorPlane, p) ? p : null;
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  audio.ensure();
  setMouse(e);
  if (brain.laser) return;
  const hit = pickCat();
  if (hit) {
    controls.enabled = false;
    pointerDown = { part: hit.object.userData.part, x: e.clientX, y: e.clientY, moved: 0, t: performance.now() };
    renderer.domElement.setPointerCapture(e.pointerId);
  }
});
renderer.domElement.addEventListener('pointermove', (e) => {
  setMouse(e);
  brain.look.lastMouse = performance.now();
  if (brain.laser) {
    const p = floorPoint();
    if (p && p.length() < 8.3) { laserDot.visible = true; laserDot.position.set(p.x, GROUND + 0.06, p.z); }
    else laserDot.visible = false;
  }
  if (pointerDown) {
    const dx = e.clientX - pointerDown.x, dy = e.clientY - pointerDown.y;
    pointerDown.moved += Math.hypot(e.movementX || 0, e.movementY || 0);
    if (pointerDown.moved > 12 && !brain.petting && !['tail', 'nose'].includes(pointerDown.part)) startPet(pointerDown.part);
    if (brain.petting) brain.petting.dx = THREE.MathUtils.clamp(dx / 200, -1, 1);
  }
});
function endPointer() {
  controls.enabled = true;
  if (!pointerDown) return;
  const pd = pointerDown; pointerDown = null;
  if (brain.petting) { stopPet(); return; }
  if (pd.moved < 12) clickPart(pd.part);
}
renderer.domElement.addEventListener('pointerup', endPointer);
renderer.domElement.addEventListener('pointercancel', endPointer);

function clickPart(part) {
  if (brain.jump) return;
  if (part === 'nose') return ACTIONS.boop();
  if (part === 'tail') return ACTIONS.tail();
  if (poseName === 'back' && (part === 'body' || part === 'paw')) return ACTIONS.trap();
  if (poseName === 'sleep') { setPose('side'); emote(t('e.wake')); return; }
  if (part === 'head') { emote(t('e.chirp')); audio.meow('chirp'); return play('chirp', [{ d: 0.3, set: { jaw: 0.25, lidUp: 0.3 }, add: { headRoll: 0.25 } }, { d: 0.4, add: { headRoll: 0.2 } }]); }
  if (part === 'paw') { emote('🐾'); return play('paw', [{ d: 0.7, set: { ikF_L: 0, flS_L: -0.35, flE_L: -0.75, flW_L: 0.9, pupil: 0.8 }, rate: 7 }, { d: 0.4 }]); }
  startPet(part); setTimeout(stopPet, 1500);
}
function startPet(part) {
  brain.petting = { part, t: 0, dx: 0, heart: 0 };
  brain.action = null;
  if (poseName === 'sleep') setPose('side');
  audio.ensure(); audio.purr(true);
}
function stopPet() {
  if (!brain.petting) return;
  brain.petting = null;
  brain.purrUntil = performance.now() + 2500;
}

// ---------- UI ----------
document.querySelectorAll('[data-pose]').forEach((b) => b.addEventListener('click', () => { audio.ensure(); stopLaser(); cancelSniff(); brain.action = null; brain.walkTarget = null; setPose(b.dataset.pose); }));
document.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => { audio.ensure(); stopLaser(); if (brain.jump) return; cancelSniff(); ACTIONS[b.dataset.act](); }));
function cancelSniff() { if (brain.sniff) { brain.sniff = null; brain.extraLook = null; brain.walkTarget = null; } }
$('#laser').addEventListener('click', () => { audio.ensure(); brain.laser ? stopLaser() : startLaser(); });
$('#toy').addEventListener('click', () => { audio.ensure(); throwToy(); });
$('#mute').addEventListener('change', (e) => audio.setMuted(!e.target.checked));
$('#fur').addEventListener('change', (e) => cat.setFur(e.target.checked));
$('#life').addEventListener('change', (e) => { brain.life = e.target.checked; });
brain.life = true;
$('#collar').addEventListener('change', (e) => cat.setCollar(e.target.value === 'none' ? null : e.target.value));
cat.setCollar('#e8679f');
// name: a custom one is remembered, otherwise the localized default ("Chernushka")
const nameEl = $('#catName');
const renderName = () => { nameEl.textContent = store.get('catName') || t('defaultName'); };
nameEl.addEventListener('input', () => store.set('catName', nameEl.textContent.trim()));
nameEl.addEventListener('blur', () => { if (!nameEl.textContent.trim()) { store.set('catName', ''); renderName(); } });
// language
const langEl = $('#lang');
langEl.value = getLang();
langEl.addEventListener('change', () => { setLang(langEl.value); renderName(); });
applyI18n();
renderName();
$('#panelToggle').addEventListener('click', () => document.body.classList.toggle('panel-hidden'));

function updateUI() {
  document.querySelectorAll('[data-pose]').forEach((b) => b.classList.toggle('on', b.dataset.pose === brain.goal));
  $('#laser').classList.toggle('on', brain.laser);
  document.body.classList.toggle('laser-on', brain.laser);
}
function startLaser() {
  cancelSniff();
  brain.laser = true; brain.laserState = 'watch'; brain.action = null;
  if (poseName !== 'stand' && poseName !== 'sit') setPose('stand');
  updateUI(); emote('!!', 'big');
}
function stopLaser() {
  if (!brain.laser) return;
  brain.laser = false; laserDot.visible = false; brain.walkTarget = null; brain.crouch = 0;
  updateUI();
}
function throwToy() {
  stopLaser(); cancelSniff();
  const a = R(0, Math.PI * 2), r = R(3, 6.5);
  const p = new THREE.Vector3(Math.cos(a) * r, 0.2, Math.sin(a) * r);
  const toy = makeMouse(); toy.rotation.y = R(0, 6);
  setProp(toy, p);
  emote('!', 'big');
  if (poseName !== 'stand') setPose('stand');
  brain.action = null;
  brain.toyChase = { p, t: 0 };
}

// ---------- Update loop ----------
const clock = new THREE.Clock();
const T = { ...P };
const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
let elapsed = 0;

function damp(cur, target, rate, dt) { return cur + (target - cur) * (1 - Math.exp(-rate * dt)); }
// critically damped spring (no sudden start, no overshoot); `vel` holds per-key velocities
const VEL = {};
function spring(key, cur, target, smoothTime, dt) {
  const omega = 2 / smoothTime, x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target, v = VEL[key] || 0;
  const temp = (v + omega * change) * dt;
  VEL[key] = (v - omega * temp) * exp;
  return target + (change + temp) * exp;
}
function angDiff(a, b) { let d = b - a; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

function update(dt) {
  elapsed += dt;
  const now = performance.now();
  brain.idle += dt;

  // --- pose transitions: move to the next pose on the path once this one has mostly settled
  brain.hopT += dt;
  if (brain.path.length && brain.hopT > 0.8) { poseName = brain.path.shift(); brain.hopT = 0; }

  // --- target pose (+ current action step) ---
  Object.assign(T, BASE, POSES[poseName]);
  let rate = 3.2;
  const a = brain.action;
  if (a) {
    const s = a.steps[a.i];
    if (s.set) Object.assign(T, s.set);
    if (s.add) for (const k in s.add) T[k] += s.add[k];
    if (s.fn) s.fn(a.t, T);
    if (s.rate) rate = s.rate;
    a.t += dt;
    if (a.t >= s.d) nextStep();
    brain.idle = 0;
  }

  // --- walking to a target / toy / laser ---
  let moving = 0, turnWant = 0;
  const toy = brain.toyChase;
  if (toy) {
    toy.t += dt;
    const d = tmp.copy(toy.p).sub(brain.pos).setY(0);
    const dist = d.length();
    if (dist > 2.6) brain.walkTarget = toy.p.clone();
    else {
      brain.walkTarget = null;
      brain.toyChase = null;
      brain.extraLook = toy.p.clone().setY(0.3);
      play('toy', [
        { d: 0.9, set: { pupil: 0.95 }, fn: (t, p) => { crouch(p, Math.min(1, t * 2.5)); p.pelvisYaw = Math.sin(t * 17) * 0.07; p.pelvisRoll = Math.sin(t * 17) * 0.05; }, emote: 'e.wiggle' },
        { d: 0.35, enter: () => { emote(t('e.pounce'), 'big'); }, set: { ikF: 0, flS: -1.0, flE: -0.35, flW: 0.1, torsoY: 1.18, torsoZ: 0.2, pitch: -0.12, fzB: -0.2, jaw: 0.3, earBack: 0.3 }, rate: 14 },
        { d: 1.6, fn: (t, p) => { p.torsoY = 1.05; p.pitch = 0.16; p.fzF_L = p.fzF_R = 0.42; p.neckPitch += 0.5; p.jaw = 0; }, rate: 7 },
      ].map(fixBoth), { onDone: () => { brain.extraLook = null; setTimeout(() => setProp(null), 1500); } });
    }
  }
  if (brain.sniff && !brain.sniff.started && !brain.walkTarget && poseName === 'stand' && !brain.action) startSniff();
  if (brain.laser) { laserLogic(dt); if (brain.laserState === 'land' && brain.landT < 0.5) rate = 11; }
  if (brain.walkTarget && poseName === 'stand' && !brain.jump) {
    const d = tmp.copy(brain.walkTarget).sub(brain.pos).setY(0);
    const dist = d.length();
    const diff = angDiff(brain.yaw, Math.atan2(d.x, d.z));
    const stopDist = brain.laser ? 2.2 : toy ? 2.4 : brain.sniff ? 2.0 : 0.3;
    turnWant = THREE.MathUtils.clamp(diff * 3, -2.4, 2.4);
    if (dist > stopDist) {
      // slow down for sharp turns and brake smoothly before the target
      const top = (brain.laser ? 3.7 : toy ? 2.9 : 1.85) * (1 - 0.8 * smooth(Math.abs(diff), 0.35, 1.3));
      moving = Math.min(top, Math.sqrt(2 * 3.2 * (dist - stopDist)) + 0.15);
    } else if (Math.abs(diff) < 0.1 && !brain.laser) { brain.walkTarget = null; turnWant = 0; }
    brain.idle = 0;
  } else if (brain.walkTarget && poseName !== 'stand' && !brain.jump) {
    if (!a && brain.goal !== 'stand') setPose('stand');
  }
  // speed and turning build up and fade out instead of switching on and off
  if (!brain.jump) {
    brain.walkSpeed = damp(brain.walkSpeed, moving, moving > brain.walkSpeed ? 3.5 : 7, dt);
    if (brain.walkSpeed > 0.02) brain.pos.addScaledVector(forward(), brain.walkSpeed * dt);
  } else brain.walkSpeed = 0;
  if (brain.laserTurn) { turnWant = brain.laserTurn; brain.laserTurn = 0; }
  brain.turn = damp(brain.turn, brain.jump ? 0 : turnWant, 7, dt);
  brain.yaw += brain.turn * dt;
  // stay on the rug
  if (brain.pos.length() > 6.8) brain.pos.setLength(6.8);

  // --- pounce ---
  if (brain.jump) {
    const j = brain.jump; j.t += dt;
    const k = Math.min(1, j.t / j.dur);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    brain.pos.lerpVectors(j.from, j.to, e);
    T.rootY = Math.sin(k * Math.PI) * 0.8;
    // take-off: hind legs push out behind, front legs reach; landing: front legs down, hind legs tucked
    const up = 1 - smooth(k, 0.25, 0.75), air = Math.sin(Math.PI * k);
    Object.assign(T, both({ ikF: 0, ikB: 0, flS: -0.95 * up - 0.25 * (1 - up), flE: -0.75 * air * up - 0.1, flW: 0.5 * air,
      blH: 0.55 * up - 0.75 * (1 - up), blK: -0.45 * up + 0.5 * (1 - up), blA: 0.5 * up - 0.3 * (1 - up), blP: 0.7 * up }));
    T.pitch = -0.34 * up + 0.3 * (1 - up); T.chestBend = -0.12; T.pelvisBend = 0.1 * up - 0.3 * (1 - up);
    T.torsoY = 1.3; T.neckPitch = 0.1 * up - 0.3 * (1 - up); T.metaB = 0;
    T.tailPitch = 0.05; T.pupil = 1; T.earBack = 0.35; T.look = 0.4;
    rate = 14;
    if (k >= 1) { brain.jump = null; emote([t('e.pounce'), t('e.caught'), '???'][Math.floor(R(0, 3))], 'big'); brain.laserState = 'land'; brain.landT = 0; P.ikF_L = P.ikF_R = 1; VEL.ikF_L = VEL.ikF_R = 0; }
  }

  // --- petting ---
  if (brain.petting) {
    const pt = brain.petting; pt.t += dt; pt.heart -= dt;
    T.lidUp = Math.max(T.lidUp, 0.72); T.lidLow = Math.max(T.lidLow, 0.3);
    T.earBack = 0.25; T.pupil = 0.3; T.look = 0.2;
    if (pt.part === 'head') { T.headRoll += pt.dx * 0.35 + Math.sin(pt.t * 2) * 0.08; T.headPitch -= 0.12; T.neckYaw += pt.dx * 0.2; }
    else if (poseName === 'stand') { T.tailPitch += 1.75; T.tailBendX = 0.03; T.tailTipX = -0.09; T.chestBend += 0.1; T.pelvisBend += 0.12; T.torsoY += 0.05; }
    else { T.tailWave = 0.05; }
    if (pt.heart <= 0) { emote(Math.random() < 0.7 ? '❤' : t('e.purr'), 'heart'); pt.heart = R(0.5, 0.9); }
    brain.idle = 0;
  } else if (brain.purrUntil && now > brain.purrUntil) { audio.purr(false); brain.purrUntil = 0; }

  // --- rolling onto the side: the hind legs stay folded under the body until the hips have tipped
  // over and only then stretch out, otherwise they would push her up from the floor
  if (poseName === 'side' || poseName === 'sleep') {
    const k = smooth(Math.abs(P.roll + P.pelvisRoll), 0.45, 1.15);
    for (const s of ['_L', '_R']) for (const [j, v] of [['blH', -0.9], ['blK', 1.4], ['blA', -1.75], ['blP', 1.25]]) T[j + s] = lerp(v, T[j + s], k);
  }

  // --- smooth towards the target ---
  for (const k in T) {
    if (k === 'rootY' && brain.jump) { P[k] = T[k]; VEL[k] = 0; continue; }
    P[k] = spring(k, P[k], T[k], 1.15 / rate, dt);
  }

  // --- walk cycle (additive) ---
  const Q = { ...P };
  // actual root velocity (drives the gait)
  const M = brain.motion;
  const moved = tmp.copy(brain.pos).sub(brain.prevPos); brain.prevPos.copy(brain.pos);
  const spd = brain.jump ? 0 : moved.length() / Math.max(dt, 1e-4);
  M.speed = damp(M.speed, spd, 10, dt);
  if (spd > 0.05) M.dir.copy(moved).normalize();
  else M.dir.set(Math.sin(brain.yaw), 0, Math.cos(brain.yaw));
  M.turn = brain.turn;
  const ws = Math.min(1, M.speed / 1.4), run = legs.trot;
  if (ws > 0.02) {
    // the hips and shoulders swing with the steps, the spine flexes sideways between them and
    // the head stays level (phase 0 = left hind paw touches down)
    const ph = legs.phase * Math.PI * 2, c = (at) => Math.cos(ph - at * Math.PI * 2);
    Q.torsoY += (-0.035 + Math.sin(ph * 2 + 0.6) * lerp(0.014, 0.035, run)) * ws;
    Q.pitch += Math.sin(ph * 2 - 0.8) * 0.012 * ws;
    const py = -0.085 * c(0) * ws, cy = -0.06 * c(0.75) * ws, cr = -0.04 * c(0.57) * ws;
    Q.pelvisYaw += py; Q.pelvisRoll -= 0.06 * c(0.82) * ws;
    Q.chestYaw += cy; Q.chestRoll += cr;
    Q.neckYaw -= cy; Q.neckRoll -= cr;
    Q.neckPitch += (0.2 + Math.sin(ph * 2 + 0.2) * 0.025) * ws; Q.headPitch -= (0.16 + Math.sin(ph * 2 + 0.2) * 0.02) * ws;
    Q.tailPitch += 0.16 * ws; Q.tailTipX += 0.03 * ws; // relaxed tail with a soft upward curve
    Q.tailYaw -= py * 1.6; Q.tailWave = Math.max(Q.tailWave, 0.13 * ws);
  }
  // bend into the turn; the tail lags behind
  Q.chestYaw += brain.turn * 0.12; Q.pelvisYaw -= brain.turn * 0.1;
  brain.tailLag = damp(brain.tailLag || 0, brain.turn, 3.5, dt);
  Q.tailDrag = (brain.tailLag - brain.turn) * 0.02 - brain.turn * 0.018;

  // --- idle life: weight shifts, small head movements, ear twitches, tail-tip flicks
  const calm = !brain.petting && !brain.laser && ws < 0.05;
  if (calm && (poseName === 'stand' || poseName === 'sit' || poseName === 'loaf' || poseName === 'sphinx')) {
    Q.pelvisRoll += Math.sin(elapsed * 0.37) * 0.025;
    Q.chestRoll += Math.sin(elapsed * 0.29 + 1.3) * 0.02;
    Q.torsoZ += Math.sin(elapsed * 0.21) * 0.03;
    Q.headYaw += (Math.sin(elapsed * 0.53) + Math.sin(elapsed * 1.31 + 2)) * 0.025;
    Q.headPitch += Math.sin(elapsed * 0.71 + 0.5) * 0.02;
    Q.headRoll += Math.sin(elapsed * 0.43 + 1) * 0.03;
  }
  brain.earT -= dt;
  if (brain.earT < 0) { brain.earT = Math.random() < 0.3 ? 0.25 : R(3, 9); brain.earPulse = 1; brain.earSide = Math.random() < 0.5 ? 'earL' : 'earR'; }
  brain.earPulse = Math.max(0, (brain.earPulse || 0) - dt * 6);
  Q[brain.earSide] = (Q[brain.earSide] || 0) + Math.sin(brain.earPulse * Math.PI) * 0.6; // one ear at a time
  brain.nextFlick -= dt;
  if (brain.nextFlick < 0) { brain.nextFlick = R(4, 11); brain.tailFlick = 1; }
  brain.tailFlick = Math.max(0, brain.tailFlick - dt * 1.2);
  Q.tailWave += brain.tailFlick * 0.25;

  // --- breathing ---
  // (inhaling is quicker than exhaling, with a short rest in between)
  brain.breath = ((brain.breath || 0) + dt / (poseName === 'sleep' ? 3.4 : M.speed > 1 ? 1.5 : 2.5)) % 1;
  const bq = brain.breath, br = bq < 0.4 ? smooth(bq, 0, 0.4) : 1 - smooth(bq, 0.4, 0.88);
  cat.breath = br * 0.024;
  if (poseName === 'back' && !a) Q.roll += Math.sin(elapsed * 0.9) * 0.12;
  if (brain.petting || (brain.purrUntil && now < brain.purrUntil)) Q.torsoY += Math.sin(elapsed * 160) * 0.002;

  // --- blinking ---
  brain.nextBlink -= dt;
  if (brain.nextBlink < 0) { brain.blink = 1; brain.nextBlink = R(2.5, 6.5); if (Math.random() < 0.2) brain.nextBlink = 0.25; }
  brain.blink = Math.max(0, brain.blink - dt * 7);
  const bl = brain.blink > 0 ? Math.sin(brain.blink * Math.PI) : 0;
  Q.lidUp = Math.max(Q.lidUp, bl); Q.lidLow = Math.max(Q.lidLow, bl * 0.6);
  // a slow blink ("cat kiss") every now and then while calmly looking at you
  brain.nextSlowBlink -= dt;
  if (brain.nextSlowBlink < 0 && calm && !a && Q.look > 0.5) { brain.slowBlink = 1; brain.nextSlowBlink = R(10, 20); }
  if (brain.slowBlink > 0) {
    brain.slowBlink = Math.max(0, brain.slowBlink - dt / 1.6);
    const sb = Math.sin((1 - brain.slowBlink) * Math.PI);
    Q.lidUp = Math.max(Q.lidUp, Math.min(1, sb * 1.25)); Q.lidLow = Math.max(Q.lidLow, sb * 0.7);
  }

  // --- gaze ---
  lookLogic(Q, dt);

  // root transform
  cat.root.position.set(brain.pos.x, 0, brain.pos.z);
  cat.root.rotation.y = brain.yaw;
  cat.apply(Q, dt);
  groundContact(Q, dt);
  M.yaw = brain.yaw;
  legs.update(dt, Q, M);
  cat.settleTail(Q.tailLay, dt);
  updateContact();

  // sleeping: Zzz
  if (poseName === 'sleep') {
    brain.zzz = (brain.zzz || 0) - dt;
    if (brain.zzz < 0) { emote(t('e.zzz'), 'zzz'); brain.zzz = 2.6; }
  }

  autonomy(dt);
}

// Keep the body resting on the rug: whenever the hind paws are not planted by the IK (sitting,
// lying, sleeping...), shift the whole cat so its lowest point just touches the floor (sinking
// a little into the fur), instead of floating above it or dipping under it.
const FUR_SINK = 0.03;
let _planted = {};
const held = (q) => (q.limb && _planted[q.limb]) || 0;
const isCore = (q) => q.part === 'body';
const isLimbOrHead = (q) => q.part !== 'body';
function groundContact(Q, dt) {
  const gw = brain.jump ? 0 : Q.onFloor;
  let desired = 0;
  if (gw > 0.01) {
    cat.root.updateMatrixWorld(true);
    _planted = { FL: Q.ikF_L, FR: Math.max(Q.ikF_R, Q.reachR), BL: Q.ikB_L, BR: Q.ikB_R };
    // the body itself rests on the rug; head and paws may sink a little into the pile.
    // lowestPoint() already includes the current lift, so add it back
    const target = GROUND - FUR_SINK;
    // (legs that are being pulled out from under her prop the body up only a little)
    const core = target - cat.lowestPoint(isCore, held, target), limbs = target - 0.03 - cat.lowestPoint(isLimbOrHead, held, target - 0.03);
    desired = gw * (Math.max(core, Math.min(limbs, core + 0.18)) + cat.groundLift);
  }
  cat.groundLift = damp(cat.groundLift, desired, desired > cat.groundLift ? 34 : 9, dt);
  cat.root.position.y = GROUND + Q.rootY + cat.groundLift;
}

const SNIFF_LEAN = (p) => ({ torsoY: p.torsoY - 0.24, torsoZ: p.torsoZ + 0.1, pitch: p.pitch + 0.17, chestBend: p.chestBend + 0.12, fzF_L: 0.2, fzF_R: 0.06, neckPitch: p.neckPitch + 1.12, headPitch: p.headPitch - 0.28 });
function startSniff() {
  const sn = brain.sniff; sn.started = true;
  play('sniff', [
    // lean down towards the sock: front end lowered, neck stretched down, nose to the sock
    { d: 0.9, set: { pupil: 0.8, whisk: 0.4, look: 0.3 }, fn: (t, p) => { Object.assign(p, SNIFF_LEAN(p)); }, rate: 3.5 },
    // sniff: quick little nose movements, whiskers forward
    { d: 1.9, fn: (t, p) => {
      Object.assign(p, SNIFF_LEAN(p)); p.look = 0.3;
      p.whisk = 0.65; p.headPitch += Math.sin(t * 34) * 0.03; p.earBack = 0.1;
    }, emote: 'e.sniff' },
    // straighten up and lift the head
    { d: 0.7, enter: () => { brain.extraLook = null; }, set: { jaw: 0.08, whisk: 0.3, look: 0 }, add: { headPitch: -0.22, neckPitch: -0.25 }, rate: 4 },
    // flehmen: mouth slightly open, eyes half closed, a short pause
    { d: 2.4, set: { jaw: 0.3, lidUp: 0.6, lidLow: 0.3, whisk: 0.35, earBack: 0.3, pupil: 0.5, look: 0 }, add: { headPitch: -0.3, neckPitch: -0.25 }, emote: '😮', rate: 5 },
    // close the mouth and lick the nose
    { d: 0.55, set: { jaw: 0, tongue: 0.25, tongueUp: 0.7 } },
    { d: 0.3, enter: () => { brain.sniff = null; setTimeout(() => { if (prop === sn.sock) setProp(null); }, 6000); } },
  ]);
}

function lookLogic(Q, dt) {
  const L = brain.look;
  let target = null;
  if (brain.extraLook) target = brain.extraLook;
  else if (brain.laser && laserDot.visible) target = laserDot.position;
  else if (brain.toyChase) target = brain.toyChase.p;
  else if (brain.walkTarget && brain.walkSpeed > 0.4) target = tmp2.copy(brain.walkTarget).setY(0.8).clone();
  else if (performance.now() - L.lastMouse < 3500) {
    raycaster.setFromCamera(mouse, camera);
    cat.head.getWorldPosition(tmp2);
    const dist = camera.position.distanceTo(tmp2);
    target = raycaster.ray.at(dist * 0.85, tmp);
  } else target = camera.position;
  let yaw = 0, pitch = 0;
  const w = Q.look;
  if (target && w > 0) {
    cat.head.getWorldPosition(tmp2);
    const d = tmp.copy(target).sub(tmp2);
    // in the cat's local frame
    const c = Math.cos(-brain.yaw), s = Math.sin(-brain.yaw);
    const lx = d.x * c + d.z * s, lz = -d.x * s + d.z * c;
    yaw = Math.atan2(lx, lz);
    pitch = Math.atan2(d.y, Math.hypot(lx, lz));
    yaw = THREE.MathUtils.clamp(yaw, -1.25, 1.25);
    pitch = THREE.MathUtils.clamp(pitch, -0.9, 0.7);
  }
  L.yaw = damp(L.yaw, yaw * w, 4, dt);
  L.pitch = damp(L.pitch, pitch * w, 4, dt);
  Q.lookYaw = L.yaw; // applied around the world vertical in cat.turnHead()
  // looking down is mostly done by bending the neck (head moves forward and down, chin stays
  // clear of the chest); looking up mostly tilts the head
  // (a head that is already lowered by the pose needs that much less)
  const posed = smooth(Q.look, 0.2, 0.8) * Math.max(0, Q.pitch + Q.chestBend + Q.neckPitch + Q.headPitch);
  const lookDown = Math.max(0, -L.pitch - posed), lookUp = Math.max(0, L.pitch);
  Q.neckPitch += lookDown * 0.75 - lookUp * 0.35;
  Q.headPitch += lookDown * 0.25 - lookUp * 0.55;
  // turn the chest a bit when looking far to the side
  Q.chestYaw += L.yaw * 0.12;
  // eyes jump to the gaze target in quick saccades with small fixation shifts in between
  const E = brain.eye;
  E.next -= dt;
  const gy = yaw * w - L.yaw * 0.95, gp = pitch * w - L.pitch * 0.9;
  if (E.next < 0 || Math.abs(gy - E.sy) > 0.18 || Math.abs(gp - E.sp) > 0.15) {
    E.sy = gy + R(-0.04, 0.04); E.sp = gp + R(-0.03, 0.03); E.next = R(0.35, 1.6);
  }
  E.yaw = damp(E.yaw, E.sy, 28, dt); E.pitch = damp(E.pitch, E.sp, 28, dt);
  for (const e of cat.eyes) {
    e.rotation.y = THREE.MathUtils.clamp(E.yaw, -0.32, 0.32);
    e.rotation.x = THREE.MathUtils.clamp(-E.pitch, -0.25, 0.25);
  }
}

function laserLogic(dt) {
  if (brain.jump) return;
  const dot = laserDot.position;
  if (!laserDot.visible) { brain.walkTarget = null; brain.crouch = 0; return; }
  const moved = dot.distanceTo(brain.laserPrev);
  brain.laserPrev.copy(dot);
  brain.laserStill = moved < 0.02 ? brain.laserStill + dt : 0;
  if (moved > 0.02) T.pupil = 1;
  T.pupil = Math.max(T.pupil, 0.85);
  const d = tmp.copy(dot).sub(brain.pos).setY(0);
  const dist = d.length();
  if (brain.laserState === 'land') {
    brain.landT += dt;
    T.torsoY = 1.05; T.pitch = 0.16; T.fzF_L = T.fzF_R = 0.42; T.neckPitch += 0.5; T.headPitch += 0.1;
    if (brain.landT > 1.2) brain.laserState = 'watch';
    return;
  }
  if (brain.goal !== 'stand') setPose('stand');
  if (poseName !== 'stand') return;
  const want = Math.atan2(d.x, d.z);
  const diff = angDiff(brain.yaw, want);
  if (dist > 4.6) { brain.walkTarget = dot.clone(); brain.crouch = 0; brain.laserState = 'watch'; return; }
  brain.walkTarget = null;
  // turn towards the dot
  brain.laserTurn = Math.abs(diff) > 0.06 ? THREE.MathUtils.clamp(diff * 3, -2.4, 2.4) : 0;
  if (Math.abs(diff) > 0.4) return;
  // crouch and wiggle the butt
  brain.crouch = Math.min(1, (brain.crouch || 0) + dt * 2);
  const c = brain.crouch;
  crouch(T, c);
  T.earBack = 0.15 * c; T.tailWave = 0.3; T.tailWaveSpeed = 3;
  const wig = brain.laserStill > 0.3 ? 1 : 0.2; // the wiggle before the jump
  T.pelvisYaw = Math.sin(elapsed * 15) * 0.08 * wig; T.pelvisRoll = Math.sin(elapsed * 15) * 0.06 * wig;
  if (brain.laserStill > 0.75 && dist > 1.6 && c > 0.9) {
    const to = dot.clone().setY(0).sub(forward().multiplyScalar(1.7));
    brain.jump = { from: brain.pos.clone(), to, t: 0, dur: 0.55 };
    legs.release();
    brain.crouch = 0; brain.laserStill = -1;
  }
}

function autonomy(dt) {
  if (!brain.life || brain.action || brain.petting || brain.laser || brain.walkTarget || brain.toyChase || brain.jump || brain.sniff) return;
  if (brain.idle < brain.nextAuto) return;
  brain.idle = 0;
  brain.nextAuto = R(7, 14);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const options = {
    stand: ['sit', 'loaf', 'walk', 'walk', 'stretch', 'yawn', 'meow', 'sphinx'],
    sit: ['wash', 'yawn', 'loaf', 'stand', 'blep', 'meow', 'walk'],
    loaf: ['blep', 'yawn', 'sphinx', 'side', 'stand', 'loaf'],
    sphinx: ['yawn', 'loaf', 'side', 'stand', 'blep'],
    side: ['sleep', 'sleep', 'back', 'loaf', 'yawn'],
    sleep: ['sleep', 'sleep', 'side'],
    back: ['side', 'yawn', 'back', 'loaf'],
  }[poseName] || ['stand'];
  const o = pick(options);
  if (POSES[o]) { if (o === poseName && o === 'sleep') brain.nextAuto = 20; setPose(o); }
  else if (o === 'walk') {
    const a = R(0, Math.PI * 2), r = R(0, 5);
    if (poseName !== 'stand') setPose('stand');
    brain.walkTarget = new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
  } else ACTIONS[o]();
}

function onResize() {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
}
addEventListener('resize', onResize);

// lower the quality step by step if the frame rate stays below ~33 fps (weak graphics cards)
const quality = { level: 0, avg: 16, frames: 0 };
function adaptQuality(ms) {
  if (document.hidden || ms > 400 || DEBUG) { quality.frames = 0; return; }
  quality.avg += (ms - quality.avg) * 0.05;
  if (++quality.frames < 90 || quality.avg < 30 || quality.level > 2) return;
  quality.level++; quality.frames = 0; quality.avg = 16;
  if (quality.level === 1) renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
  if (quality.level === 2) { cat.coat.setShells(Math.min(cat.coat.shells, 13)); rug.userData.strands.count *= 0.5; }
  if (quality.level === 3) { renderer.setPixelRatio(Math.min(devicePixelRatio, 0.85)); cat.coat.setShells(9); }
}

function loop() {
  // cap the frame step; ?debug allows bigger steps so throttled automated browsers keep real time
  const real = clock.getDelta(), dt = Math.min(real, DEBUG ? 0.3 : 0.05);
  adaptQuality(real * 1000);
  if (!(DEBUG && window.app?.paused)) update(dt);
  controls.update();
  renderer.render(scene, camera);
  updateEmotes();
  requestAnimationFrame(loop);
}
updateUI();
loop();
$('#loading')?.remove();

if (DEBUG) {
  // step(sec): advance the simulation deterministically and render (handy when the tab is throttled)
  const step = (sec) => { for (let t = 0; t < sec; t += 1 / 30) update(1 / 30); controls.update(); renderer.render(scene, camera); };
  const laserAt = (x, z) => { laserDot.visible = true; laserDot.position.set(x, GROUND + 0.06, z); };
  window.app = { cat, legs, P, brain, setPose, ACTIONS, camera, controls, renderer, scene, POSES, step, laserAt, clickPart, startPet, stopPet };
}
