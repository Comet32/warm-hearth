import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as TX from './textures.js';
import { NOISE, n1 } from './noise.js';
import { HearthAudio } from './audio.js';

// ---------------------------------------------------------------------------
// Setup & quality tiers
// ---------------------------------------------------------------------------
const $ = (s) => document.querySelector(s);
const R = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);

const canvas = $('#scene');
const isTouch = matchMedia('(pointer: coarse)').matches;
const lowPower = isTouch || (navigator.hardwareConcurrency || 8) <= 4;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const Q = {
  shadows: !lowPower,
  snow: lowPower ? 650 : 1400,
  sparks: lowPower ? 140 : 260,
  dust: lowPower ? 60 : 140,
  msaa: lowPower ? 0 : 4,
};

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (e) {
  document.body.classList.add('no-webgl');
  throw e;
}
let dpr = Math.min(window.devicePixelRatio || 1, lowPower ? 1.6 : 2);
renderer.setPixelRatio(dpr);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = Q.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x030202);
const camera = new THREE.PerspectiveCamera(46, 1, 0.05, 40);

const pointScale = { value: 400 };
const timeU = { value: 0 };
const fireU = { value: 0 };
const boostU = { value: 0 };
const warmU = { value: 0 };

// ---------------------------------------------------------------------------
// Layout constants (meters)
// ---------------------------------------------------------------------------
const FX = 0.7;                 // fireplace center x
const WALL_Z = -3.0;            // inner face of back wall
const ROOM = { x0: -3.4, x1: 3.4, z1: 5.6, h: 3.1 };
const WX = -1.75;               // window center x
const WIN = { x0: WX - 0.6, x1: WX + 0.6, y0: 0.95, y1: 2.35 };
const OPEN = { x0: FX - 0.55, x1: FX + 0.55, y0: 0.18, y1: 1.0 };
const FRONT = -2.45;            // fireplace front face

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const std = (o) => new THREE.MeshStandardMaterial(o);

// Planar world-space UVs so tiled textures line up across separate boxes
function worldUV(mesh, uUnit, vUnit, swap = false) {
  mesh.updateWorldMatrix(true, false);
  const g = mesh.geometry, pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
  const v = new THREE.Vector3(), n = new THREE.Vector3();
  const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
    n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    let a, b;
    if (ax >= ay && ax >= az) { a = v.z; b = v.y; }
    else if (ay >= az) { a = v.x; b = v.z; }
    else { a = v.x; b = v.y; }
    if (swap) [a, b] = [b, a];
    uv.setXY(i, a / uUnit, b / vUnit);
  }
  uv.needsUpdate = true;
}

function boxMM(x0, x1, y0, y1, z0, z1, mat, { cast = false, receive = true, uv = null, swap = false, parent = scene } = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  m.castShadow = cast; m.receiveShadow = receive;
  parent.add(m);
  if (uv) worldUV(m, uv[0], uv[1], swap);
  return m;
}

function mesh(geo, mat, x, y, z, { cast = true, receive = true, parent = scene } = {}) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast && Q.shadows; m.receiveShadow = receive;
  parent.add(m);
  return m;
}

const glowTex = TX.radial();
function glowSprite(color, size, x, y, z, opacity = 1) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending,
  }));
  s.scale.set(size, size, 1); s.position.set(x, y, z);
  scene.add(s);
  return s;
}

const blobTex = TX.blob();
function blobShadow(x, z, sx, sz, opacity = 0.55) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.008, z); m.scale.set(sx, sz, 1);
  scene.add(m);
  return m;
}

// ---------------------------------------------------------------------------
// Materials & textures
// ---------------------------------------------------------------------------
const tWall = TX.planks({ count: 6, hue: [26, 34], sat: [22, 34], light: [22, 30] });
const tFloor = TX.planks({ count: 6, hue: [24, 32], sat: [42, 56], light: [24, 33], joints: true });
const tStone = TX.stone();
const tBark = TX.bark();

const mWall = std({ map: tWall, roughness: 0.85 });
const mFloor = std({ map: tFloor, roughness: 0.55 });
const mCeil = std({ map: tWall, color: 0x7a6656, roughness: 0.9 });
const mBeam = std({ map: tWall, color: 0x6a4c38, roughness: 0.85 });
const mMantel = std({ map: tFloor, color: 0x9a7254, roughness: 0.65 });
const mDarkWood = std({ map: tFloor, color: 0x6e4c38, roughness: 0.5 });
const mIron = std({ color: 0x141210, roughness: 0.45, metalness: 0.7 });
const WU = [1.2, 2.4], FU = [1.1, 2.2];

// ---------------------------------------------------------------------------
// Room shell
// ---------------------------------------------------------------------------
boxMM(ROOM.x0, ROOM.x1, -0.1, 0, WALL_Z - 0.4, ROOM.z1, mFloor, { uv: FU });
boxMM(ROOM.x0, ROOM.x1, ROOM.h, ROOM.h + 0.1, WALL_Z - 0.4, ROOM.z1, mCeil, { uv: WU });
boxMM(ROOM.x0 - 0.2, ROOM.x0, 0, ROOM.h, WALL_Z - 0.2, ROOM.z1, mWall, { uv: WU });
boxMM(ROOM.x1, ROOM.x1 + 0.2, 0, ROOM.h, WALL_Z - 0.2, ROOM.z1, mWall, { uv: WU });
boxMM(ROOM.x0, ROOM.x1, 0, ROOM.h, ROOM.z1, ROOM.z1 + 0.2, mWall, { uv: WU });
{
  const z0 = WALL_Z - 0.2, z1 = WALL_Z;
  boxMM(ROOM.x0, WIN.x0, 0, ROOM.h, z0, z1, mWall, { uv: WU });
  boxMM(WIN.x1, ROOM.x1, 0, ROOM.h, z0, z1, mWall, { uv: WU });
  boxMM(WIN.x0, WIN.x1, 0, WIN.y0, z0, z1, mWall, { uv: WU });
  boxMM(WIN.x0, WIN.x1, WIN.y1, ROOM.h, z0, z1, mWall, { uv: WU });
}
for (const z of [-1.7, 0.5, 2.7, 4.9]) {
  boxMM(ROOM.x0, ROOM.x1, ROOM.h - 0.22, ROOM.h, z - 0.1, z + 0.1, mBeam, { uv: WU, swap: true });
}
// baseboards
boxMM(ROOM.x0, ROOM.x1, 0, 0.1, WALL_Z, WALL_Z + 0.025, mBeam);
boxMM(ROOM.x0, ROOM.x0 + 0.025, 0, 0.1, WALL_Z, ROOM.z1, mBeam);
boxMM(ROOM.x1 - 0.025, ROOM.x1, 0, 0.1, WALL_Z, ROOM.z1, mBeam);

// ---------------------------------------------------------------------------
// Fireplace
// ---------------------------------------------------------------------------
const mMortar = std({ map: tStone, color: 0x3a332d, roughness: 1 });
const mSoot = std({ map: TX.firebrick(), color: 0x9a8a80, roughness: 1 });
const mHearth = std({ map: tStone, color: 0x7a6e64, roughness: 0.75 });

boxMM(FX - 1.35, FX + 1.35, 0, 0.18, FRONT - 0.1, -1.78, mHearth, { uv: [0.7, 0.7] });
boxMM(FX - 1.1, OPEN.x0, 0.18, OPEN.y1, WALL_Z, FRONT - 0.03, mMortar, { uv: [0.6, 0.6] });
boxMM(OPEN.x1, FX + 1.1, 0.18, OPEN.y1, WALL_Z, FRONT - 0.03, mMortar, { uv: [0.6, 0.6] });
boxMM(FX - 1.1, FX + 1.1, OPEN.y1, 1.45, WALL_Z, FRONT - 0.03, mMortar, { uv: [0.6, 0.6] });
boxMM(FX - 0.9, FX + 0.9, 1.6, ROOM.h, WALL_Z, -2.66, mMortar, { uv: [0.6, 0.6] });
// firebox interior
const IZ = WALL_Z + 0.05;
boxMM(OPEN.x0, OPEN.x1, OPEN.y0, OPEN.y1 + 0.3, IZ - 0.05, IZ, mSoot, { uv: [0.9, 0.9] });
boxMM(OPEN.x0, OPEN.x0 + 0.04, OPEN.y0, OPEN.y1, IZ, FRONT - 0.01, mSoot, { uv: [0.9, 0.9] });
boxMM(OPEN.x1 - 0.04, OPEN.x1, OPEN.y0, OPEN.y1, IZ, FRONT - 0.01, mSoot, { uv: [0.9, 0.9] });
boxMM(OPEN.x0, OPEN.x1, 0.12, OPEN.y0, IZ, FRONT, std({ color: 0x0c0806, roughness: 1 }));

// Stone facing (instanced)
{
  const list = [];
  const region = (x0, x1, y0, y1, z) => {
    let y = y0;
    while (y < y1 - 0.03) {
      let h = R(0.13, 0.2);
      if (y + h > y1 - 0.07) h = y1 - y;
      let x = x0 - R(0, 0.16);
      while (x < x1) {
        const w = R(0.18, 0.38);
        const xa = Math.max(x, x0), xb = Math.min(x + w, x1);
        if (xb - xa > 0.05) list.push({ x: (xa + xb) / 2, y: y + h / 2, w: xb - xa - 0.02, h: h - 0.02, z });
        x += w;
      }
      y += h;
    }
  };
  region(FX - 1.1, OPEN.x0, 0.18, OPEN.y1, FRONT);
  region(OPEN.x1, FX + 1.1, 0.18, OPEN.y1, FRONT);
  region(FX - 1.1, FX + 1.1, OPEN.y1 + 0.15, 1.45, FRONT);
  region(FX - 0.9, FX + 0.9, 1.6, ROOM.h, -2.66);

  const geo = new RoundedBoxGeometry(1, 1, 1, 2, 0.14);
  const mat = std({ map: tStone, roughness: 0.92 });
  const im = new THREE.InstancedMesh(geo, mat, list.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  list.forEach((s, i) => {
    const d = R(0.09, 0.14);
    e.set(R(-0.03, 0.03), R(-0.04, 0.04), R(-0.03, 0.03));
    m4.compose(new THREE.Vector3(s.x, s.y, s.z + d / 2 - 0.035 + R(0, 0.015)), q.setFromEuler(e), new THREE.Vector3(s.w, s.h, d));
    im.setMatrixAt(i, m4);
    c.setHSL(R(0.05, 0.1), R(0.08, 0.2), R(0.26, 0.44));
    im.setColorAt(i, c);
  });
  im.receiveShadow = true;
  scene.add(im);
  // lintel stone
  boxMM(OPEN.x0 - 0.12, OPEN.x1 + 0.12, OPEN.y1, OPEN.y1 + 0.14, FRONT - 0.05, FRONT + 0.065, std({ map: tStone, color: 0x8a7a6a, roughness: 0.85 }), { uv: [0.8, 0.8] });
}
// Mantel beam (grain along x)
boxMM(FX - 1.32, FX + 1.32, 1.45, 1.6, WALL_Z, -2.26, mMantel, { uv: [2.2, 0.35], swap: true, cast: true });

// Grate & logs
for (let i = 0; i < 4; i++) {
  const g = mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.86, 8), mIron, FX, 0.205, -2.88 + i * 0.1, { cast: false });
  g.rotation.z = Math.PI / 2;
}
const logMat = std({ map: tBark, emissiveMap: TX.cracks(), emissive: 0xff4a12, emissiveIntensity: 0, roughness: 0.95 });
const logGeo = new THREE.CylinderGeometry(0.068, 0.074, 0.8, 16, 1);
[
  { p: [FX - 0.03, 0.28, -2.8], r: [0, 0.12, Math.PI / 2] },
  { p: [FX + 0.04, 0.28, -2.6], r: [0, -0.16, Math.PI / 2] },
  { p: [FX - 0.02, 0.4, -2.7], r: [0.2, 0.5, Math.PI / 2 + 0.12] },
].forEach(({ p, r }) => {
  const l = mesh(logGeo, logMat, ...p, { cast: false });
  l.rotation.set(...r);
});

// Ember bed
const emberMat = new THREE.ShaderMaterial({
  uniforms: { uTime: timeU, uFire: fireU, uBoost: boostU },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: NOISE + /* glsl */`
    uniform float uTime, uFire, uBoost; varying vec2 vUv;
    void main(){
      float n = fbm(vUv * vec2(9.0, 4.0) + vec2(0.0, uTime * 0.12));
      float n2 = noise(vUv * 26.0 + uTime * 0.7);
      float glow = smoothstep(0.42, 0.78, n) * (0.55 + 0.45 * n2);
      float edge = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x) * smoothstep(0.0, 0.3, vUv.y) * smoothstep(1.0, 0.7, vUv.y);
      vec3 c = mix(vec3(0.03, 0.015, 0.01), vec3(1.0, 0.26, 0.04) * (1.7 + uBoost * 1.5), glow * edge * (0.25 + 0.75 * uFire));
      gl_FragColor = vec4(c, 1.0);
    }`,
});
{
  const eb = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.42), emberMat);
  eb.rotation.x = -Math.PI / 2; eb.position.set(FX, 0.186, -2.72);
  scene.add(eb);
}

// Flames: layered noise-shader billboards
const flameMat = (seed) => new THREE.ShaderMaterial({
  uniforms: { uTime: timeU, uFire: fireU, uBoost: boostU, uSeed: { value: seed } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: NOISE + /* glsl */`
    uniform float uTime, uFire, uBoost, uSeed; varying vec2 vUv;
    void main(){
      vec2 uv = vUv;
      float t = uTime * (1.0 + 0.35 * uBoost);
      float n1 = fbm(vec2(uv.x * 2.2 + uSeed, uv.y * 2.4 - t * 1.7));
      float n2 = fbm(vec2(uv.x * 5.0 - uSeed * 1.7, uv.y * 5.5 - t * 3.1));
      float hgt = 0.2 + 0.5 * uFire + 0.28 * uBoost;
      float y = uv.y / max(hgt, 0.05);
      float x = (uv.x - 0.5) + (n1 - 0.5) * 0.45 * y;
      float w = max(0.3 * pow(max(1.0 - y, 0.0), 0.65) * (0.75 + 0.5 * n1), 0.0005);
      float f = 1.0 - smoothstep(w * 0.3, w, abs(x));
      f *= smoothstep(0.0, 0.07, uv.y);
      f *= smoothstep(0.1, 0.6, n2 + (1.0 - y) * 0.75);
      float k = clamp(f, 0.0, 1.0);
      vec3 col = mix(vec3(0.6, 0.07, 0.0), vec3(1.0, 0.36, 0.04), smoothstep(0.05, 0.45, k));
      col = mix(col, vec3(1.0, 0.68, 0.32), smoothstep(0.55, 0.98, k));
      col *= (0.95 + uBoost * 0.8) * smoothstep(0.0, 0.15, uFire);
      gl_FragColor = vec4(col, k * 0.8);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
});
const flames = [];
[
  [-0.26, -2.8, 0.5, 1.0], [-0.12, -2.68, 0.55, 1.05], [0.0, -2.74, 0.6, 1.1], [0.13, -2.66, 0.55, 1.0],
  [0.27, -2.78, 0.48, 0.95], [-0.05, -2.6, 0.45, 0.9], [0.08, -2.84, 0.5, 1.05],
].forEach(([dx, z, w, h]) => {
  const f = new THREE.Mesh(new THREE.PlaneGeometry(w, h), flameMat(R(0, 100)));
  f.position.set(FX + dx, 0.2 + h / 2, z);
  f.renderOrder = 2;
  scene.add(f); flames.push(f);
});
const fireGlow = glowSprite(0xff5a14, 1.5, FX, 0.45, -2.75, 0);
const hearthGlow = glowSprite(0xff7a2a, 4.5, FX, 0.6, -2.2, 0);

// Mantel decor: candles, books, jug, garland
const candleFlameMat = (seed) => new THREE.ShaderMaterial({
  uniforms: { uTime: timeU, uOn: warmU, uSeed: { value: seed } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: NOISE + /* glsl */`
    uniform float uTime, uOn, uSeed; varying vec2 vUv;
    void main(){
      vec2 p = vUv - vec2(0.5, 0.3);
      float fl = noise(vec2(uTime * 5.0 + uSeed, 0.0));
      p.x += (fl - 0.5) * 0.12 * vUv.y;
      p.y *= p.y > 0.0 ? 0.42 : 1.5;
      float d = length(p);
      float core = smoothstep(0.2, 0.0, d);
      float glow = smoothstep(0.5, 0.0, d) * 0.35;
      vec3 c = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.88, 0.66), core);
      float on = smoothstep(0.3, 0.6, uOn);
      gl_FragColor = vec4(c * (core * 3.0 + glow) * on, 1.0);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
});
const billboards = [...flames];
const candleGlows = [];
function candle(x, y, z, h, r) {
  mesh(new THREE.CylinderGeometry(r, r * 1.02, h, 24), std({ color: 0xf1e2c6, roughness: 0.55, emissive: 0xff9a50, emissiveIntensity: 0 }), x, y + h / 2, z);
  mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.018, 6), mIron, x, y + h + 0.008, z, { cast: false });
  const f = new THREE.Mesh(new THREE.PlaneGeometry(0.04, 0.09), candleFlameMat(R(0, 50)));
  f.position.set(x, y + h + 0.035, z);
  scene.add(f); billboards.push(f);
  candleGlows.push(glowSprite(0xffa050, 0.32, x, y + h + 0.03, z, 0));
}
candle(FX + 0.78, 1.6, -2.48, 0.22, 0.042);
candle(FX + 0.93, 1.6, -2.4, 0.14, 0.038);
candle(FX + 1.1, 1.6, -2.52, 0.3, 0.048);
candle(WX + 0.36, 0.95, -2.93, 0.08, 0.03); // window-sill candle
{
  const jar = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.11, 24, 1, true),
    std({ color: 0xffe6c8, transparent: true, opacity: 0.22, roughness: 0.1, side: THREE.DoubleSide }), WX + 0.36, 1.005, -2.93, { cast: false });
  jar.renderOrder = 3;
}
// books on mantel
mesh(new RoundedBoxGeometry(0.24, 0.045, 0.16, 2, 0.008), std({ color: 0x2e4a3a, roughness: 0.7 }), FX - 1.02, 1.623, -2.52).rotation.y = 0.12;
mesh(new RoundedBoxGeometry(0.21, 0.04, 0.15, 2, 0.008), std({ color: 0x7a2a22, roughness: 0.7 }), FX - 1.0, 1.665, -2.52).rotation.y = -0.1;
// ceramic jug with dry twigs
{
  const pts = [[0, 0], [0.05, 0], [0.065, 0.04], [0.07, 0.1], [0.05, 0.17], [0.035, 0.21], [0.04, 0.23], [0.036, 0.235]].map(([a, b]) => new THREE.Vector2(a, b));
  const jug = mesh(new THREE.LatheGeometry(pts, 28), new THREE.MeshPhysicalMaterial({ color: 0xcfb995, roughness: 0.35, clearcoat: 0.5 }), FX - 0.72, 1.6, -2.56);
  jug.scale.setScalar(1.1);
  for (let i = 0; i < 6; i++) {
    const tw = mesh(new THREE.CylinderGeometry(0.003, 0.005, R(0.3, 0.45), 5), std({ color: 0x4a3222, roughness: 1 }), FX - 0.72, 1.98, -2.56, { cast: false });
    tw.rotation.set(R(-0.35, 0.35), 0, R(-0.4, 0.4));
    tw.position.x += tw.rotation.z * -0.15; tw.position.z += tw.rotation.x * 0.15;
  }
}
// Garland with twinkle lights
const fairy = { mesh: null, base: [], phase: [] };
{
  const pts = [];
  const gx0 = FX - 1.3, gx1 = FX + 1.3, gz = -2.23;
  for (let i = 0; i <= 14; i++) pts.push(new THREE.Vector3(gx0 - 0.02, 1.56 - (14 - i) * 0.026, gz));
  for (let i = 0; i <= 150; i++) {
    const s = i / 150, k = s * 3, local = k - Math.floor(k);
    pts.push(new THREE.Vector3(lerp(gx0, gx1, s), 1.58 - Math.sin(local * Math.PI) * 0.13, gz));
  }
  for (let i = 0; i <= 14; i++) pts.push(new THREE.Vector3(gx1 + 0.02, 1.56 - i * 0.026, gz));

  const cg = new THREE.IcosahedronGeometry(0.05, 0);
  const cm = std({ roughness: 0.8 });
  const im = new THREE.InstancedMesh(cg, cm, pts.length * 2);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  let n = 0;
  for (const p of pts) {
    for (let j = 0; j < 2; j++) {
      e.set(R(0, 6), R(0, 6), R(0, 6));
      const s = R(0.6, 1.2);
      m4.compose(new THREE.Vector3(p.x + R(-0.025, 0.025), p.y + R(-0.025, 0.025), p.z + R(-0.03, 0.03)), q.setFromEuler(e), new THREE.Vector3(s, s, s));
      im.setMatrixAt(n, m4);
      c.setHSL(R(0.3, 0.4), R(0.35, 0.6), R(0.07, 0.16));
      im.setColorAt(n++, c);
    }
  }
  scene.add(im);

  const lights = pts.filter((_, i) => i % 6 === 3);
  const lm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.012, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffffff }), lights.length);
  lights.forEach((p, i) => {
    m4.makeTranslation(p.x + R(-0.02, 0.02), p.y + R(-0.02, 0.0), p.z + 0.045);
    lm.setMatrixAt(i, m4);
    fairy.base.push(new THREE.Color(1.0, 0.62, 0.28));
    fairy.phase.push(R(0, 100));
    lm.setColorAt(i, new THREE.Color(0, 0, 0));
  });
  scene.add(lm);
  fairy.mesh = lm;
}
// Wreath on the chimney breast
{
  const cx = FX, cy = 2.32, cz = -2.47;
  const N = 110;
  const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.05, 0), std({ roughness: 0.8 }), N);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, r = 0.25 + R(-0.045, 0.045);
    e.set(R(0, 6), R(0, 6), R(0, 6));
    const s = R(0.7, 1.25);
    m4.compose(new THREE.Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz + R(-0.03, 0.03)), q.setFromEuler(e), new THREE.Vector3(s, s, s));
    im.setMatrixAt(i, m4);
    c.setHSL(R(0.3, 0.4), R(0.35, 0.6), R(0.07, 0.17));
    im.setColorAt(i, c);
  }
  scene.add(im);
  const berryMat = new THREE.MeshPhysicalMaterial({ color: 0xa01818, roughness: 0.25, clearcoat: 1 });
  const bg = new THREE.SphereGeometry(0.017, 10, 8);
  for (let i = 0; i < 18; i++) {
    const a = R(0, Math.PI * 2), r = 0.25 + R(-0.05, 0.05);
    mesh(bg, berryMat, cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz + 0.045, { cast: false });
  }
  const bowMat = new THREE.MeshPhysicalMaterial({ color: 0x8c1c1c, roughness: 0.6, sheen: 1, sheenColor: new THREE.Color(0xff8080) });
  const loop = new THREE.SphereGeometry(0.05, 16, 12);
  const l1 = mesh(loop, bowMat, cx - 0.05, cy - 0.25, cz + 0.06); l1.scale.set(1.2, 0.7, 0.4); l1.rotation.z = 0.4;
  const l2 = mesh(loop, bowMat, cx + 0.05, cy - 0.25, cz + 0.06); l2.scale.set(1.2, 0.7, 0.4); l2.rotation.z = -0.4;
  mesh(new THREE.SphereGeometry(0.022, 12, 10), bowMat, cx, cy - 0.25, cz + 0.075);
  const tail = new THREE.BoxGeometry(0.035, 0.14, 0.006);
  const t1 = mesh(tail, bowMat, cx - 0.03, cy - 0.33, cz + 0.06); t1.rotation.z = -0.25;
  const t2 = mesh(tail, bowMat, cx + 0.03, cy - 0.33, cz + 0.06); t2.rotation.z = 0.25;
}

// Log basket by the fireplace
{
  const bx = FX + 1.62, bz = -2.15;
  const wick = TX.wicker(); wick.repeat.set(4, 1.2);
  mesh(new THREE.CylinderGeometry(0.27, 0.22, 0.34, 28, 1, true), std({ map: wick, roughness: 0.9, side: THREE.DoubleSide }), bx, 0.17, bz);
  mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.02, 28), std({ color: 0x3a2412 }), bx, 0.01, bz);
  const cold = std({ map: tBark, roughness: 0.95 });
  [[-0.08, 0.3, -0.05, 0.3, 0.1], [0.07, 0.32, 0.04, -0.25, 0.4], [0.0, 0.36, 0.08, 0.15, -0.3], [-0.05, 0.38, -0.08, -0.1, 0.8], [0.1, 0.3, -0.06, 0.4, -0.9]]
    .forEach(([dx, y, dz, rx, rz]) => {
      const l = mesh(new THREE.CylinderGeometry(R(0.045, 0.06), R(0.05, 0.065), R(0.5, 0.62), 12), cold, bx + dx, y, bz + dz);
      l.rotation.set(rx, R(0, 3), rz);
    });
  blobShadow(bx, bz, 0.9, 0.9, 0.6);
}

// ---------------------------------------------------------------------------
// Window, outside night & snow
// ---------------------------------------------------------------------------
{
  const mFrame = std({ color: 0x3e2a1c, roughness: 0.7 });
  const zf0 = WALL_Z - 0.16, zf1 = WALL_Z - 0.1, t = 0.06;
  boxMM(WIN.x0, WIN.x1, WIN.y0, WIN.y0 + t, zf0, zf1, mFrame);
  boxMM(WIN.x0, WIN.x1, WIN.y1 - t, WIN.y1, zf0, zf1, mFrame);
  boxMM(WIN.x0, WIN.x0 + t, WIN.y0, WIN.y1, zf0, zf1, mFrame);
  boxMM(WIN.x1 - t, WIN.x1, WIN.y0, WIN.y1, zf0, zf1, mFrame);
  boxMM(WX - 0.02, WX + 0.02, WIN.y0, WIN.y1, zf0, zf1, mFrame);
  boxMM(WIN.x0, WIN.x1, (WIN.y0 + WIN.y1) / 2 - 0.02, (WIN.y0 + WIN.y1) / 2 + 0.02, zf0, zf1, mFrame);
  // inner sill + outer sill
  boxMM(WIN.x0 - 0.1, WIN.x1 + 0.1, WIN.y0 - 0.05, WIN.y0, WALL_Z - 0.2, WALL_Z + 0.16, mMantel, { uv: [1.2, 0.3], swap: true });
  boxMM(WIN.x0 - 0.05, WIN.x1 + 0.05, WIN.y0 - 0.08, WIN.y0 - 0.02, WALL_Z - 0.38, WALL_Z - 0.2, mFrame);
  // snow piled on the outer sill and in the pane corners
  const snowMat = std({ color: 0xdfe8f5, roughness: 0.9 });
  const pile = mesh(new THREE.SphereGeometry(1, 24, 12), snowMat, WX, WIN.y0 - 0.01, WALL_Z - 0.3, { cast: false });
  pile.scale.set(0.64, 0.07, 0.11);
  const pile2 = mesh(new THREE.SphereGeometry(1, 16, 10), snowMat, WX - 0.3, WIN.y0 + 0.02, WALL_Z - 0.28, { cast: false });
  pile2.scale.set(0.26, 0.06, 0.08);

  // frosted glass
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(WIN.x1 - WIN.x0, WIN.y1 - WIN.y0), new THREE.ShaderMaterial({
    uniforms: { uWarm: warmU },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uWarm; varying vec2 vUv;
      void main(){
        vec2 g = fract(vUv * 2.0);
        vec2 e = min(g, 1.0 - g);
        float edge = min(e.x, e.y);
        float n = fbm(vUv * vec2(9.0, 12.0));
        float n2 = fbm(vUv * vec2(60.0, 45.0));
        float frost = smoothstep(0.2, 0.0, edge + (n - 0.5) * 0.2);
        frost += smoothstep(0.32, 0.0, g.y) * 0.35 * n;
        frost = clamp(frost + smoothstep(0.7, 0.95, n2) * 0.12, 0.0, 1.0);
        vec3 cold = vec3(0.55, 0.68, 0.9), warm = vec3(1.0, 0.62, 0.36);
        vec3 col = mix(cold, warm, uWarm * 0.55) * (0.18 + frost * 0.7);
        gl_FragColor = vec4(col, 0.05 + frost * 0.6);
      }`,
    transparent: true, depthWrite: false,
  }));
  glass.position.set(WX, (WIN.y0 + WIN.y1) / 2, WALL_Z - 0.13);
  glass.renderOrder = 5;
  scene.add(glass);

  // curtains
  const fab = TX.fabric(); fab.repeat.set(3, 6);
  const cMat = std({ map: fab, color: 0x6a4a34, roughness: 0.95, side: THREE.DoubleSide });
  const curtain = (x0, x1, phase) => {
    const w = x1 - x0, h = 2.55;
    const g = new THREE.PlaneGeometry(w, h, 48, 12);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i);
      const gather = 0.85 + 0.15 * ((py + h / 2) / h);
      p.setX(i, px * gather);
      p.setZ(i, Math.sin((px / w) * Math.PI * 7 + phase) * 0.022 + Math.sin((px / w) * Math.PI * 17) * 0.006);
    }
    g.computeVertexNormals();
    const m = mesh(g, cMat, (x0 + x1) / 2, 2.68 - h / 2, WALL_Z + 0.09, { cast: false });
    return m;
  };
  curtain(WIN.x0 - 0.44, WIN.x0 + 0.06, 0);
  curtain(WIN.x1 - 0.06, WIN.x1 + 0.44, 1.3);
  const rod = mesh(new THREE.CylinderGeometry(0.014, 0.014, WIN.x1 - WIN.x0 + 1.05, 10), mIron, WX, 2.7, WALL_Z + 0.09, { cast: false });
  rod.rotation.z = Math.PI / 2;
}

// Night sky with hills, pines, moon & stars (unlit)
{
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(22, 12), new THREE.ShaderMaterial({
    uniforms: { uTime: timeU },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uTime; varying vec2 vUv;
      float tree(float x, float y, float base, float freq, float seed, float hMin, float hMax){
        float tx = x * freq; float id = floor(tx); float h = hash(vec2(id, seed));
        float f = fract(tx) - 0.5;
        float th = hMin + (hMax - hMin) * hash(vec2(id, seed + 7.0));
        float ty = (y - base) / th;
        return (h > 0.3 && ty > 0.0 && ty < 1.0 && abs(f) < 0.42 * (1.0 - ty)) ? 1.0 : 0.0;
      }
      void main(){
        vec2 uv = vUv;
        vec3 col = mix(vec3(0.05, 0.075, 0.13), vec3(0.008, 0.014, 0.035), smoothstep(0.38, 0.95, uv.y));
        vec2 mp = vec2(0.36, 0.8);
        vec2 d2 = (uv - mp) * vec2(1.83, 1.0);
        float md = length(d2);
        col += vec3(0.35, 0.45, 0.7) * 0.3 * exp(-md * 7.0);
        col = mix(col, vec3(0.95, 0.96, 1.0), smoothstep(0.028, 0.024, md));
        vec2 sg = uv * vec2(220.0, 120.0);
        vec2 id = floor(sg); float h = hash(id);
        if (h > 0.986) {
          vec2 f = fract(sg) - 0.5;
          float tw = 0.55 + 0.45 * sin(uTime * (1.5 + h * 3.0) + h * 80.0);
          col += vec3(0.75, 0.82, 1.0) * smoothstep(0.14, 0.0, length(f)) * tw * smoothstep(0.42, 0.7, uv.y);
        }
        float x = uv.x;
        float far = 0.4 + 0.035 * sin(x * 7.0 + 1.0) + 0.02 * sin(x * 19.0 + 2.3);
        if (uv.y < far) col = vec3(0.11, 0.14, 0.22) + 0.03 * noise(uv * 80.0);
        if (tree(x, uv.y, far - 0.005, 70.0, 3.1, 0.02, 0.05) > 0.5) col = vec3(0.025, 0.04, 0.06);
        float near = 0.33 + 0.045 * sin(x * 4.0 + 0.4) + 0.015 * sin(x * 13.0);
        if (uv.y < near) col = vec3(0.2, 0.25, 0.36) * (0.9 + 0.1 * noise(uv * 50.0));
        if (tree(x, uv.y, near - 0.008, 34.0, 9.7, 0.04, 0.09) > 0.5) col = vec3(0.02, 0.035, 0.05);
        gl_FragColor = vec4(col, 1.0);
      }`,
  }));
  sky.position.set(-3, 2.5, -10.5);
  scene.add(sky);

  // snowy ground with warm window spill
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(16, 8), new THREE.ShaderMaterial({
    uniforms: { uWarm: warmU },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uWarm; varying vec3 vW;
      void main(){
        float far = smoothstep(-3.5, -10.0, vW.z);
        vec3 c = mix(vec3(0.26, 0.31, 0.44), vec3(0.11, 0.14, 0.22), far);
        c *= 0.9 + 0.12 * noise(vW.xz * 3.0);
        float spill = exp(-length((vW.xz - vec2(${WX.toFixed(2)}, -3.9)) * vec2(1.4, 0.75)) * 1.5);
        c += vec3(0.55, 0.26, 0.08) * spill * uWarm;
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(-3, 0, -7.2);
  scene.add(ground);

  // a few snowy pines just outside (unlit, vertex-colored)
  const pine = (x, z, h) => {
    const geos = [];
    const tiers = 4;
    for (let i = 0; i < tiers; i++) {
      const r = (0.55 - i * 0.11) * h / 2.6, th = h * 0.36;
      const g = new THREE.ConeGeometry(r, th, 9, 2);
      g.translate(0, h * 0.22 + i * h * 0.19 + th / 2, 0);
      geos.push(g);
    }
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true });
    geos.forEach((g) => {
      const p = g.attributes.position, col = [];
      for (let i = 0; i < p.count; i++) {
        const snowy = Math.random() < 0.4;
        col.push(...(snowy ? [0.08, 0.1, 0.16] : [0.008, 0.014, 0.02]));
      }
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const m = new THREE.Mesh(g, mat); m.position.set(x, 0, z); scene.add(m);
    });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, h * 0.3, 6), new THREE.MeshBasicMaterial({ color: 0x0a0806 }));
    trunk.position.set(x, h * 0.15, z); scene.add(trunk);
  };
  pine(-3.5, -6.8, 2.8);
  pine(-0.5, -7.6, 3.4);
  pine(-5.0, -8.4, 2.4);
  pine(-2.1, -9.4, 2.2);
}

const vPoint = /* glsl */`
  uniform float uScale;
`;
// Falling snow (GPU animated)
{
  const N = Q.snow, seeds = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) seeds[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uScale: pointScale, uMin: { value: new THREE.Vector3(-5.5, -0.2, -9.5) }, uSize: { value: new THREE.Vector3(6.2, 4.8, 6.2) } },
    vertexShader: vPoint + /* glsl */`
      uniform float uTime; uniform vec3 uMin, uSize;
      attribute vec3 aSeed; varying float vA;
      void main(){
        float speed = 0.3 + 0.5 * fract(aSeed.x * 7.13);
        vec3 p = uMin + aSeed * uSize;
        p.y = uMin.y + mod(aSeed.y * uSize.y - uTime * speed, uSize.y);
        p.x = uMin.x + mod(p.x - uMin.x + uTime * 0.22 + sin(uTime * 0.6 + aSeed.z * 40.0) * 0.25, uSize.x);
        p.z += sin(uTime * 0.45 + aSeed.x * 30.0) * 0.15;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float s = 0.012 + 0.022 * fract(aSeed.z * 13.1);
        gl_PointSize = s * uScale / -mv.z;
        vA = 0.45 + 0.55 * fract(aSeed.x * 31.7);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.1, d) * vA; gl_FragColor = vec4(vec3(0.8, 0.87, 1.0), a); }`,
    transparent: true, depthWrite: false,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false;
  scene.add(pts);
}

// Dust motes drifting in the firelight
{
  const N = Q.dust, seeds = new Float32Array(N * 3);
  for (let i = 0; i < N * 3; i++) seeds[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uScale: pointScale, uFire: fireU },
    vertexShader: vPoint + /* glsl */`
      uniform float uTime, uFire; attribute vec3 aSeed; varying float vA;
      void main(){
        vec3 p = vec3(${(FX - 2.0).toFixed(2)}, 0.2, -2.2) + aSeed * vec3(4.0, 2.4, 3.8);
        float t = uTime * 0.08;
        p += vec3(sin(t + aSeed.x * 40.0), sin(t * 0.7 + aSeed.y * 30.0) * 0.6, cos(t * 0.8 + aSeed.z * 50.0)) * 0.25;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (0.006 + 0.008 * aSeed.z) * uScale / -mv.z;
        float near = exp(-length(p - vec3(${FX.toFixed(2)}, 0.5, -2.4)) * 0.7);
        vA = near * uFire * (0.4 + 0.6 * sin(uTime * 0.7 + aSeed.y * 20.0) * 0.5 + 0.3);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vA;
      void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d) * vA; gl_FragColor = vec4(vec3(1.0, 0.7, 0.4) * 1.6, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false;
  scene.add(pts);
}

// Sparks (CPU simulated)
const sparks = (() => {
  const N = Q.sparks;
  const pos = new Float32Array(N * 3), life = new Float32Array(N), size = new Float32Array(N);
  const vel = new Float32Array(N * 3), age = new Float32Array(N), maxAge = new Float32Array(N);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aLife', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uScale: pointScale },
    vertexShader: vPoint + /* glsl */`
      attribute float aLife, aSize; varying float vLife;
      void main(){
        vLife = aLife;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aLife > 0.0 ? aSize * uScale / -mv.z : 0.0;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vLife;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.0, d);
        vec3 c = mix(vec3(1.0, 0.22, 0.02), vec3(1.0, 0.8, 0.45), vLife);
        gl_FragColor = vec4(c * 3.5 * vLife, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 3;
  scene.add(pts);
  let acc = 0, cursor = 0;
  function spawn(n, burst = false) {
    for (let k = 0; k < n; k++) {
      const i = cursor; cursor = (cursor + 1) % N;
      pos[i * 3] = FX + R(-0.3, 0.3); pos[i * 3 + 1] = R(0.28, 0.45); pos[i * 3 + 2] = R(-2.82, -2.6);
      vel[i * 3] = R(-0.2, 0.2) * (burst ? 2 : 1);
      vel[i * 3 + 1] = R(0.4, 1.1) * (burst ? 1.8 : 1);
      vel[i * 3 + 2] = burst ? R(0.0, 0.9) : R(-0.05, 0.12);
      age[i] = 0; maxAge[i] = R(0.7, 2.2); size[i] = R(0.008, 0.02);
      life[i] = 1;
    }
    g.attributes.aSize.needsUpdate = true;
  }
  function update(dt, t, rate) {
    acc += rate * dt;
    const n = Math.floor(acc); if (n > 0) { spawn(n); acc -= n; }
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) continue;
      age[i] += dt;
      const l = 1 - age[i] / maxAge[i];
      if (l <= 0) { life[i] = 0; continue; }
      life[i] = l;
      vel[i * 3] += (n1(t * 2 + i) - 0.5) * 1.6 * dt;
      vel[i * 3 + 1] += 0.25 * dt;
      vel[i * 3 + 2] *= 1 - 0.6 * dt;
      pos[i * 3] += vel[i * 3] * dt; pos[i * 3 + 1] += vel[i * 3 + 1] * dt; pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      if (pos[i * 3 + 1] < 0.19) { pos[i * 3 + 1] = 0.19; vel[i * 3 + 1] *= -0.3; }
    }
    g.attributes.position.needsUpdate = true;
    g.attributes.aLife.needsUpdate = true;
  }
  return { spawn, update };
})();

// ---------------------------------------------------------------------------
// Furniture
// ---------------------------------------------------------------------------
// Rug
{
  const rug = new THREE.Mesh(new THREE.CircleGeometry(1, 72), std({ map: TX.rug(), roughness: 0.98 }));
  rug.rotation.x = -Math.PI / 2; rug.scale.set(1.75, 1.15, 1); rug.position.set(FX - 0.1, 0.006, -0.75);
  rug.receiveShadow = true;
  scene.add(rug);
}

// Armchair with plaid throw
{
  const chair = new THREE.Group();
  chair.position.set(2.05, 0, 0.25); chair.rotation.y = 0.5;
  scene.add(chair);
  const fabTex = TX.fabric(); fabTex.repeat.set(4, 4);
  const mFab = new THREE.MeshPhysicalMaterial({ map: fabTex, color: 0x7d2a1e, roughness: 0.9, sheen: 1, sheenRoughness: 0.45, sheenColor: new THREE.Color(0xd98a6a) });
  const rb = (w, h, d, r) => new RoundedBoxGeometry(w, h, d, 3, r);
  mesh(rb(0.9, 0.3, 0.84, 0.05), mFab, 0, 0.23, 0, { parent: chair });
  mesh(rb(0.66, 0.14, 0.7, 0.06), mFab, 0, 0.44, -0.04, { parent: chair });
  mesh(rb(0.17, 0.34, 0.84, 0.07), mFab, -0.39, 0.54, 0, { parent: chair });
  mesh(rb(0.17, 0.34, 0.84, 0.07), mFab, 0.39, 0.54, 0, { parent: chair });
  const back = new THREE.Group(); back.position.set(0, 0.8, 0.34); back.rotation.x = 0.12; chair.add(back);
  mesh(rb(0.9, 0.8, 0.2, 0.08), mFab, 0, 0, 0, { parent: back });
  for (const [x, z] of [[-0.38, -0.34], [0.38, -0.34], [-0.38, 0.34], [0.38, 0.34]]) {
    mesh(new THREE.CylinderGeometry(0.022, 0.016, 0.08, 8), mDarkWood, x, 0.04, z, { parent: chair });
  }
  // draped throw
  const r = 0.115, a = 0.44, L = a + Math.PI * r + 0.5, W = 0.56;
  const g = new THREE.PlaneGeometry(W, L, 18, 80);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const px = p.getX(i), s = p.getY(i) + L / 2;
    let y, z, ny, nz;
    if (s < a) { y = -0.15 + s; z = -r; ny = 0; nz = -1; }
    else if (s < a + Math.PI * r) { const f = (s - a) / r; y = 0.29 + r * Math.sin(f); z = -r * Math.cos(f); ny = Math.sin(f); nz = -Math.cos(f); }
    else { y = 0.29 - (s - a - Math.PI * r); z = r; ny = 0; nz = 1; }
    const wr = 0.007 * Math.sin(px * 24 + s * 5) + 0.004 * Math.sin(px * 51 + 1.3);
    p.setXYZ(i, px - 0.14, y + ny * wr, z + nz * wr);
  }
  g.computeVertexNormals();
  mesh(g, std({ map: TX.plaid(), roughness: 0.95, side: THREE.DoubleSide }), 0, 0, 0, { parent: back });
  if (!Q.shadows) blobShadow(2.05, 0.25, 1.4, 1.3, 0.7);
}

// Side table, cocoa mug & books (position adapts to portrait)
const table = new THREE.Group();
scene.add(table);
const steam = [];
{
  mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.035, 40), mDarkWood, 0, 0.58, 0, { parent: table });
  mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.56, 12), mDarkWood, 0, 0.29, 0, { parent: table });
  mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.03, 32), mDarkWood, 0, 0.015, 0, { parent: table });
  // books
  const b1 = mesh(new RoundedBoxGeometry(0.24, 0.045, 0.17, 2, 0.006), std({ color: 0x2f4a3c, roughness: 0.7 }), 0.06, 0.62, 0.02, { parent: table });
  b1.rotation.y = 0.35;
  const b2 = mesh(new RoundedBoxGeometry(0.2, 0.035, 0.15, 2, 0.006), std({ color: 0xb8862e, roughness: 0.7 }), 0.06, 0.66, 0.02, { parent: table });
  b2.rotation.y = 0.15;
  // mug
  const mug = new THREE.Group(); mug.position.set(-0.11, 0.5975, -0.05); mug.scale.setScalar(1.35); table.add(mug);
  const prof = [[0, 0], [0.04, 0], [0.044, 0.004], [0.047, 0.095], [0.0455, 0.1], [0.041, 0.1], [0.04, 0.095], [0.037, 0.012], [0, 0.012]].map(([a, b]) => new THREE.Vector2(a, b));
  const glaze = new THREE.MeshPhysicalMaterial({ color: 0xb4452c, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.2 });
  mesh(new THREE.LatheGeometry(prof, 40), glaze, 0, 0, 0, { parent: mug });
  const handle = mesh(new THREE.TorusGeometry(0.026, 0.0075, 10, 24, Math.PI * 1.2), glaze, 0.049, 0.05, 0, { parent: mug });
  handle.rotation.z = -Math.PI * 0.6;
  const cocoa = mesh(new THREE.CircleGeometry(0.0395, 32), std({ color: 0x3b1d10, roughness: 0.35 }), 0, 0.083, 0, { parent: mug, cast: false });
  cocoa.rotation.x = -Math.PI / 2;
  const mm = std({ color: 0xf6efe4, roughness: 0.8 });
  [[0.012, 0.008, 0.3], [-0.014, -0.006, 1.1], [0.0, 0.016, 2.0]].forEach(([x, z, ry]) => {
    const m = mesh(new RoundedBoxGeometry(0.018, 0.014, 0.018, 2, 0.004), mm, x, 0.087, z, { parent: mug, cast: false }); m.rotation.y = ry;
  });
  // steam wisps
  const steamMat = (seed) => new THREE.ShaderMaterial({
    uniforms: { uTime: timeU, uOn: warmU, uSeed: { value: seed } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: NOISE + /* glsl */`
      uniform float uTime, uOn, uSeed; varying vec2 vUv;
      void main(){
        vec2 uv = vUv; float t = uTime * 0.35;
        float n = fbm(vec2(uv.x * 3.0 + uSeed, uv.y * 2.5 - t));
        float x = uv.x - 0.5 + (n - 0.5) * 0.5 * uv.y + sin(uv.y * 6.0 - t * 3.0 + uSeed) * 0.07 * uv.y;
        float w = 0.06 + 0.2 * uv.y;
        float a = smoothstep(w, 0.0, abs(x)) * smoothstep(0.0, 0.12, uv.y) * smoothstep(1.0, 0.35, uv.y);
        a *= smoothstep(0.3, 0.7, fbm(vec2(uv.x * 4.0, uv.y * 3.0 - t * 1.4) + uSeed));
        gl_FragColor = vec4(vec3(1.0, 0.9, 0.82), a * 0.35 * uOn);
      }`,
    transparent: true, depthWrite: false,
  });
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.48), steamMat(i * 13.7));
    s.position.set(-0.11 + (i - 1) * 0.02, 0.6 + 0.135 + 0.24, -0.05);
    s.renderOrder = 4;
    table.add(s); steam.push(s); billboards.push(s);
  }
  if (!Q.shadows) table.add(Object.assign(blobShadow(0, 0, 0.8, 0.8, 0.6), {}));
}

// Bookshelf on the right wall
{
  const sx0 = ROOM.x1 - 0.34, sx1 = ROOM.x1, sz0 = -2.9, sz1 = -1.3, top = 2.3;
  const mShelf = std({ map: tFloor, color: 0x5a3c2a, roughness: 0.6 });
  boxMM(sx0, sx1, 0, top, sz0, sz0 + 0.03, mShelf, { uv: FU });
  boxMM(sx0, sx1, 0, top, sz1 - 0.03, sz1, mShelf, { uv: FU });
  boxMM(sx1 - 0.02, sx1, 0, top, sz0, sz1, mShelf, { uv: FU });
  const levels = [0.08, 0.52, 0.96, 1.4, 1.84, 2.28];
  levels.forEach((y) => boxMM(sx0, sx1, y, y + 0.025, sz0, sz1, mShelf, { uv: FU, swap: true }));
  const books = [];
  levels.slice(0, 5).forEach((y) => {
    let z = sz0 + 0.04;
    while (z < sz1 - 0.08) {
      const w = R(0.025, 0.06), h = R(0.2, 0.36), d = R(0.17, 0.24);
      if (Math.random() < 0.08) { z += R(0.06, 0.15); continue; }
      books.push({ z: z + w / 2, y: y + 0.025 + h / 2, w, h, d, lean: Math.random() < 0.06 ? R(0.15, 0.3) : 0 });
      z += w + 0.003;
    }
  });
  const pal = [0x6b2a22, 0x2f4a3c, 0x23364a, 0xb8862e, 0xd8cdb4, 0x5a3a2a, 0x8a5a3c, 0x3f2a3a, 0x7a6a4a];
  const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), std({ roughness: 0.75 }), books.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  books.forEach((b, i) => {
    q.setFromEuler(new THREE.Euler(b.lean, 0, 0));
    m4.compose(new THREE.Vector3(sx1 - 0.02 - b.d / 2, b.y - (b.lean ? 0.02 : 0), b.z), q, new THREE.Vector3(b.d, b.h, b.w));
    im.setMatrixAt(i, m4);
    c.setHex(pal[(Math.random() * pal.length) | 0]).multiplyScalar(R(0.75, 1.1));
    im.setColorAt(i, c);
  });
  im.receiveShadow = true;
  scene.add(im);
}

// Painting on the left wall
{
  const x = ROOM.x0;
  boxMM(x, x + 0.035, 1.35, 2.05, -1.65, -0.75, std({ color: 0x3a2618, roughness: 0.6 }));
  const art = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 0.58), std({ map: TX.painting(), roughness: 0.8 }));
  art.rotation.y = Math.PI / 2; art.position.set(x + 0.037, 1.7, -1.2);
  scene.add(art);
}

// ---------------------------------------------------------------------------
// Lights
// ---------------------------------------------------------------------------
const hemi = new THREE.HemisphereLight(0x3a2c26, 0x0a0605, 0.35);
scene.add(hemi);
const moon = new THREE.DirectionalLight(0x7d9be0, 0.45);
moon.position.set(-3, 5, -9); moon.target.position.set(-0.5, 0, 1);
scene.add(moon, moon.target);
const fireLight = new THREE.PointLight(0xff7a2e, 0, 0, 2);
fireLight.position.set(FX, 0.6, -2.3);
if (Q.shadows) {
  fireLight.castShadow = true;
  fireLight.shadow.mapSize.set(1024, 1024);
  fireLight.shadow.bias = -0.004; fireLight.shadow.normalBias = 0.02;
  fireLight.shadow.camera.near = 0.1; fireLight.shadow.camera.far = 12;
}
scene.add(fireLight);
const innerLight = new THREE.PointLight(0xff5a14, 0, 1.6, 2);
innerLight.position.set(FX, 0.55, -2.7);
scene.add(innerLight);
const bounce = new THREE.PointLight(0xff9450, 0, 0, 2);
bounce.position.set(FX, 2.5, 0.4);
scene.add(bounce);
const candleLight = new THREE.PointLight(0xffa060, 0, 3.5, 2);
candleLight.position.set(FX + 0.95, 1.95, -2.2);
scene.add(candleLight);
const sillLight = new THREE.PointLight(0xffa060, 0, 1.6, 2);
sillLight.position.set(WX + 0.36, 1.1, -2.85);
scene.add(sillLight);

// ---------------------------------------------------------------------------
// Post-processing
// ---------------------------------------------------------------------------
const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: Q.msaa });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.6, 0.55, 0.92);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, uWarm: { value: 0 }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uWarm, uTime; uniform vec2 uRes; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      float l = dot(c, vec3(0.299, 0.587, 0.114));
      vec3 cold = mix(vec3(l), c, 0.3) * vec3(0.72, 0.86, 1.18) * 0.8;
      vec3 warm = c * vec3(1.05, 1.0, 0.92);
      c = mix(cold, warm, uWarm);
      vec2 p = vUv - 0.5;
      p.x *= mix(1.0, uRes.x / uRes.y, 0.5);
      float v = smoothstep(0.95, 0.2, length(p) * 1.15);
      c *= mix(0.42, 1.0, v);
      c += (h(vUv * uRes + fract(uTime) * 91.7) - 0.5) * 0.035;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(grade);

// ---------------------------------------------------------------------------
// Camera framing (adapts to aspect ratio)
// ---------------------------------------------------------------------------
const cam = {
  base: new THREE.Vector3(), target: new THREE.Vector3(), start: new THREE.Vector3(),
  look: { x: 0, y: 0 }, lookT: { x: 0, y: 0 }, par: { x: 0, y: 0 }, parT: { x: 0, y: 0 },
  intro: 0, dist: 6,
};
function frame() {
  const a = camera.aspect;
  const t = clamp((1.25 - a) / (1.25 - 0.5), 0, 1); // 0 = landscape, 1 = tall portrait
  const vfov = lerp(46, 64, t);
  const tan = Math.tan(THREE.MathUtils.degToRad(vfov / 2));
  const halfW = lerp(2.45, 1.85, t), halfH = 1.45;
  const cx = lerp(-0.05, 0.22, t), cy = lerp(1.2, 1.12, t);
  let d = Math.max(halfW / (tan * a), halfH / tan, 5.6);
  d = Math.min(d, 7.8);
  camera.fov = vfov;
  cam.dist = d;
  cam.target.set(cx, cy, -2.6);
  cam.base.set(cx, cy + lerp(0.32, 0.2, t), -2.6 + d);
  cam.start.copy(cam.base).add(new THREE.Vector3(0, 0.35, 0.9));
  // side table moves into view on narrow screens
  table.position.set(lerp(-1.05, -0.2, t), 0, lerp(0.65, 1.45, t));
}

// ---------------------------------------------------------------------------
// Resize & adaptive resolution
// ---------------------------------------------------------------------------
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(dpr);
  composer.setSize(w, h);
  camera.aspect = w / h;
  frame();
  camera.updateProjectionMatrix();
  grade.uniforms.uRes.value.set(w * dpr, h * dpr);
  pointScale.value = (h * dpr) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
}
window.addEventListener('resize', resize);
resize();

// ---------------------------------------------------------------------------
// State, UI & interaction
// ---------------------------------------------------------------------------
const audio = new HearthAudio();
const state = {
  lit: false, litAt: 0, fire: 0.0, fireT: 0.0, boost: 0, warm: 0, warmT: 0,
  temp: 6, tempT: 6, milestones: new Set(),
};
const ui = {
  intro: $('#intro'), go: $('#go'), hud: $('#hud'), tin: $('#tin'), fill: $('#fill'),
  hint: $('#hint'), toast: $('#toast'), sound: $('#sound'),
};

let toastTimer = 0;
function toast(msg, ms = 2600) {
  ui.toast.textContent = msg;
  ui.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ui.toast.classList.remove('show'), ms);
}

function syncSoundBtn() {
  ui.sound.classList.toggle('muted', audio.muted);
  ui.sound.setAttribute('aria-pressed', String(!audio.muted));
  ui.sound.setAttribute('aria-label', audio.muted ? '打开声音' : '关闭声音');
}

function ignite() {
  if (state.lit) return;
  state.lit = true; state.litAt = clock.elapsedTime;
  state.fireT = 1; state.warmT = 1; state.tempT = 22; state.boost = 0.9;
  sparks.spawn(70, true);
  audio.start(); audio.stoke();
  syncSoundBtn();
  ui.intro.classList.add('gone');
  ui.hud.hidden = false;
  requestAnimationFrame(() => ui.hud.classList.add('show'));
  setTimeout(() => ui.hint.classList.add('show'), 4200);
  setTimeout(() => ui.hint.classList.remove('show'), 14000);
  // iOS gyroscope parallax needs a permission prompt from a user gesture
  const DOE = window.DeviceOrientationEvent;
  if (isTouch && DOE && typeof DOE.requestPermission === 'function') DOE.requestPermission().then((r) => { if (r === 'granted') enableTilt(); }).catch(() => {});
  else if (isTouch) enableTilt();
}

function stoke() {
  if (!state.lit) return;
  state.boost = Math.min(state.boost + 0.55, 1.5);
  sparks.spawn(lowPower ? 40 : 70, true);
  audio.stoke();
  if (navigator.vibrate) navigator.vibrate(12);
  const before = state.tempT;
  state.tempT = Math.min(state.tempT + 0.8, 28);
  if (before >= 28) toast('再添就要出汗啦 ☺');
  else if (Math.random() < 0.35) toast(['噼啪——', '火苗窜起来了', '又暖了一点', '木头的香味'][(Math.random() * 4) | 0], 1600);
}

ui.go.addEventListener('click', ignite);
ui.sound.addEventListener('click', (e) => {
  e.stopPropagation();
  if (!audio.ctx) audio.start();
  audio.setMuted(!audio.muted);
  syncSoundBtn();
});
syncSoundBtn();
window.addEventListener('keydown', (e) => {
  if (e.key === ' ' || e.key === 'Enter') { if (!state.lit) ignite(); else stoke(); e.preventDefault(); }
});

// Pointer: tap = add a log, drag = look around
let down = null;
canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, t: performance.now(), lx: cam.lookT.x, ly: cam.lookT.y, moved: false };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', (e) => {
  if (down) {
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (Math.hypot(dx, dy) > 8) down.moved = true;
    const s = 1 / Math.min(window.innerWidth, 900);
    cam.lookT.x = clamp(down.lx - dx * s * 0.9, -0.45, 0.45);
    cam.lookT.y = clamp(down.ly + dy * s * 0.5, -0.18, 0.18);
  } else if (e.pointerType === 'mouse') {
    cam.parT.x = (e.clientX / window.innerWidth - 0.5) * 2;
    cam.parT.y = (e.clientY / window.innerHeight - 0.5) * 2;
  }
});
const endPointer = () => {
  if (down && !down.moved && performance.now() - down.t < 450) stoke();
  down = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', () => { down = null; });

function enableTilt() {
  window.addEventListener('deviceorientation', (e) => {
    if (e.gamma == null) return;
    cam.parT.x = clamp(e.gamma / 25, -1, 1);
    cam.parT.y = clamp((e.beta - 45) / 30, -1, 1);
  });
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();
const tmpV = new THREE.Vector3();
const perf = { frames: 0, time: 0, checks: 0 };
const milestones = [
  [12, '手指头回温了'],
  [17, '可以把围巾摘下来了'],
  [21.5, '嗯，暖和了。'],
];

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  timeU.value = t;

  // fire / warmth dynamics
  const k = (rate) => 1 - Math.exp(-dt * rate);
  state.fire += (state.fireT - state.fire) * k(state.fire < 0.5 ? 0.9 : 0.6);
  state.boost *= Math.exp(-dt * 0.7);
  state.warm += (state.warmT - state.warm) * k(0.35);
  state.temp += (state.tempT - state.temp) * k(state.lit ? 0.09 : 1);
  const idleEmber = 0.06;
  const F = Math.max(state.fire, idleEmber);
  fireU.value = F; boostU.value = state.boost; warmU.value = state.warm;

  const flick = 0.8 + 0.14 * n1(t * 7.3) + 0.1 * n1(t * 17.1 + 3.0) - 0.04;
  const Fb = F * (1 + state.boost * 0.55);
  fireLight.intensity = 26 * Fb * flick;
  fireLight.position.x = FX + (n1(t * 3.1) - 0.5) * 0.1;
  fireLight.position.y = 0.6 + (n1(t * 4.3 + 9) - 0.5) * 0.08;
  innerLight.intensity = 2.2 * Fb * flick;
  bounce.intensity = 3.2 * state.fire * (0.92 + 0.08 * flick);
  hemi.intensity = 0.25 + 0.3 * state.warm;
  const cflick = 0.88 + 0.12 * n1(t * 9.7);
  candleLight.intensity = 0.9 * state.warm * cflick;
  sillLight.intensity = 0.35 * state.warm * cflick;
  candleGlows.forEach((g, i) => { g.material.opacity = 0.55 * state.warm * (0.85 + 0.15 * n1(t * 8 + i * 5)); });
  logMat.emissiveIntensity = (0.3 + 1.4 * Fb) * (0.85 + 0.15 * n1(t * 2.1));
  fireGlow.material.opacity = 0.28 * Fb * flick;
  hearthGlow.material.opacity = 0.06 * Fb * flick;

  // fairy lights
  if (fairy.mesh) {
    const c = new THREE.Color();
    for (let i = 0; i < fairy.base.length; i++) {
      const tw = 0.6 + 0.4 * Math.sin(t * (0.8 + (i % 5) * 0.23) + fairy.phase[i]);
      c.copy(fairy.base[i]).multiplyScalar(5 * state.warm * tw);
      fairy.mesh.setColorAt(i, c);
    }
    fairy.mesh.instanceColor.needsUpdate = true;
  }

  sparks.update(dt, t, (state.lit ? 9 : 0.5) * F * (1 + state.boost * 3));
  audio.update(t, Math.min(1, F * (1 + state.boost * 0.5)));

  // camera
  if (state.lit) cam.intro = Math.min(1, cam.intro + dt / 5.5);
  const ci = ease(cam.intro);
  if (!down) { cam.lookT.x *= Math.exp(-dt * 0.12); cam.lookT.y *= Math.exp(-dt * 0.2); }
  const lk = k(4);
  cam.look.x += (cam.lookT.x - cam.look.x) * lk; cam.look.y += (cam.lookT.y - cam.look.y) * lk;
  cam.par.x += (cam.parT.x - cam.par.x) * k(2); cam.par.y += (cam.parT.y - cam.par.y) * k(2);
  const breathe = reduceMotion ? 0 : Math.sin(t * 0.25) * 0.04;
  camera.position.lerpVectors(cam.start, cam.base, ci);
  camera.position.x += cam.par.x * 0.18 + breathe;
  camera.position.y += -cam.par.y * 0.08 + Math.sin(t * 0.31) * (reduceMotion ? 0 : 0.015);
  tmpV.copy(cam.target);
  tmpV.x += cam.look.x * cam.dist + cam.par.x * 0.05;
  tmpV.y += cam.look.y * cam.dist;
  camera.lookAt(tmpV);

  // billboards face the camera around Y
  for (const b of billboards) {
    b.getWorldPosition(tmpV);
    b.rotation.y = Math.atan2(camera.position.x - tmpV.x, camera.position.z - tmpV.z) - (b.parent === scene ? 0 : b.parent.rotation.y);
  }

  // HUD
  if (state.lit) {
    ui.tin.textContent = state.temp.toFixed(1);
    ui.fill.style.transform = `scaleY(${clamp((state.temp + 12) / 42, 0, 1).toFixed(3)})`;
    for (const [v, msg] of milestones) {
      if (state.temp >= v && !state.milestones.has(v)) { state.milestones.add(v); toast(msg, 3200); }
    }
  }

  grade.uniforms.uWarm.value = state.warm;
  grade.uniforms.uTime.value = t;
  composer.render(dt);

  // adaptive resolution: drop DPR if we can't hold ~40fps
  if (state.lit && perf.checks < 3) {
    perf.frames++; perf.time += dt;
    if (perf.time > 2.5) {
      const fps = perf.frames / perf.time;
      if (fps < 40 && dpr > 1) { dpr = Math.max(1, dpr - 0.4); resize(); }
      perf.frames = 0; perf.time = 0; perf.checks++;
    }
  }
}

renderer.setAnimationLoop(tick);
document.body.classList.add('ready');
ui.go.disabled = false;
ui.go.querySelector('span').textContent = '生火';
