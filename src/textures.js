// Procedural canvas textures — no external image assets needed
import * as THREE from 'three';

const R = (a, b) => a + Math.random() * (b - a);
const TAU = Math.PI * 2;

function mk(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

export function toTex(c, { srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

function drawPlank(x, x0, y0, pw, ph, H, S, L) {
  x.save();
  x.beginPath(); x.rect(x0, y0, pw, ph); x.clip();
  const g = x.createLinearGradient(x0, 0, x0 + pw, 0);
  g.addColorStop(0, `hsl(${H},${S}%,${L - 3}%)`);
  g.addColorStop(0.5, `hsl(${H},${S}%,${L + 1}%)`);
  g.addColorStop(1, `hsl(${H},${S}%,${L - 4}%)`);
  x.fillStyle = g; x.fillRect(x0, y0, pw, ph);
  for (let k = 0; k < 60; k++) {
    const gx = x0 + Math.random() * pw;
    const amp = R(1, 7), fr = R(0.002, 0.012), p0 = R(0, TAU);
    x.strokeStyle = `hsla(${H},${S}%,${L + R(-13, 9)}%,${R(0.08, 0.35)})`;
    x.lineWidth = R(0.6, 2.4);
    x.beginPath();
    for (let y = y0; y <= y0 + ph + 12; y += 12) {
      const xx = gx + Math.sin(y * fr + p0) * amp;
      if (y === y0) x.moveTo(xx, y); else x.lineTo(xx, y);
    }
    x.stroke();
  }
  if (Math.random() < 0.55) {
    const kx = x0 + R(0.25, 0.75) * pw, ky = y0 + R(0.1, 0.9) * ph, kr = R(6, 14);
    const rg = x.createRadialGradient(kx, ky, 0, kx, ky, kr * 3);
    rg.addColorStop(0, `hsla(${H},${S}%,${L - 15}%,0.95)`);
    rg.addColorStop(0.35, `hsla(${H},${S}%,${L - 8}%,0.5)`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = rg;
    x.beginPath(); x.ellipse(kx, ky, kr * 1.6, kr * 3.2, 0, 0, TAU); x.fill();
  }
  x.restore();
}

// Wood planks running along the canvas Y axis
export function planks({ w = 1024, h = 2048, count = 6, hue = [24, 32], sat = [35, 50], light = [20, 30], joints = false } = {}) {
  const [c, x] = mk(w, h);
  const pw = w / count;
  for (let i = 0; i < count; i++) {
    const x0 = i * pw;
    const H = R(...hue), S = R(...sat), L = R(...light);
    drawPlank(x, x0, 0, pw, h, H, S, L);
    if (joints) {
      const jy = R(0.2, 0.8) * h;
      drawPlank(x, x0, jy, pw, h - jy, H + R(-3, 3), S, L + R(-4, 4));
      x.fillStyle = 'rgba(10,5,2,0.75)'; x.fillRect(x0, jy - 1.5, pw, 3);
    }
    x.fillStyle = 'rgba(8,4,2,0.85)'; x.fillRect(x0, 0, 3, h);
    x.fillStyle = 'rgba(255,230,200,0.06)'; x.fillRect(x0 + 3, 0, 2, h);
  }
  return toTex(c);
}

export function stone() {
  const [c, x] = mk(256, 256);
  x.fillStyle = '#d9d3cb'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) {
    const v = R(120, 255) | 0;
    x.fillStyle = `rgba(${v},${v - 6},${v - 14},${R(0.1, 0.5)})`;
    x.fillRect(Math.random() * 256, Math.random() * 256, R(1, 3), R(1, 3));
  }
  for (let i = 0; i < 12; i++) {
    x.strokeStyle = `rgba(60,50,40,${R(0.08, 0.2)})`; x.lineWidth = R(1, 3);
    x.beginPath(); let px = R(0, 256), py = R(0, 256); x.moveTo(px, py);
    for (let k = 0; k < 6; k++) { px += R(-30, 30); py += R(-30, 30); x.lineTo(px, py); }
    x.stroke();
  }
  return toTex(c);
}

export function firebrick() {
  const [c, x] = mk(512, 512);
  x.fillStyle = '#120a07'; x.fillRect(0, 0, 512, 512);
  const rows = 9, bh = 512 / rows, bw = 128;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * bw / 2;
    for (let i = -1; i < 5; i++) {
      const L = R(14, 26);
      x.fillStyle = `hsl(${R(8, 18)},${R(35, 50)}%,${L}%)`;
      x.fillRect(i * bw + off + 3, r * bh + 3, bw - 6, bh - 6);
    }
  }
  // soot: darker towards the top
  const g = x.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, 'rgba(0,0,0,0.85)'); g.addColorStop(0.6, 'rgba(0,0,0,0.35)'); g.addColorStop(1, 'rgba(0,0,0,0.1)');
  x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  return toTex(c);
}

export function bark() {
  const [c, x] = mk(256, 256);
  x.fillStyle = '#3b2617'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 140; i++) {
    const px = R(0, 256), L = R(8, 32);
    x.strokeStyle = `hsla(${R(20, 30)},${R(20, 40)}%,${L}%,${R(0.3, 0.8)})`;
    x.lineWidth = R(1, 5);
    x.beginPath(); x.moveTo(px, 0);
    for (let y = 0; y <= 256; y += 16) x.lineTo(px + R(-3, 3), y);
    x.stroke();
  }
  return toTex(c);
}

// Emissive glow cracks on the burning logs
export function cracks() {
  const [c, x] = mk(256, 256);
  x.fillStyle = '#000'; x.fillRect(0, 0, 256, 256);
  // charred glowing band on one side of the log
  const g = x.createLinearGradient(0, 0, 256, 0);
  g.addColorStop(0.0, 'rgba(255,90,20,0)');
  g.addColorStop(0.35, 'rgba(255,90,20,0.35)');
  g.addColorStop(0.5, 'rgba(255,110,30,0.55)');
  g.addColorStop(0.65, 'rgba(255,90,20,0.35)');
  g.addColorStop(1.0, 'rgba(255,90,20,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  x.shadowColor = '#ff7a20'; x.shadowBlur = 6;
  for (let i = 0; i < 46; i++) {
    x.strokeStyle = `rgba(255,${R(120, 200) | 0},${R(40, 90) | 0},${R(0.5, 1)})`;
    x.lineWidth = R(0.8, 2.5);
    x.beginPath();
    let px = R(40, 216), py = R(0, 256); x.moveTo(px, py);
    for (let k = 0; k < 5; k++) { px += R(-14, 14); py += R(-24, 24); x.lineTo(px, py); }
    x.stroke();
  }
  return toTex(c);
}

export function radial({ inner = 'rgba(255,255,255,1)', mid = 'rgba(255,255,255,0.25)', size = 128 } = {}) {
  const [c, x] = mk(size, size);
  const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner); g.addColorStop(0.35, mid); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  return toTex(c, { srgb: false });
}

export function blob() {
  const [c, x] = mk(128, 128);
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(0,0,0,0.9)'); g.addColorStop(0.5, 'rgba(0,0,0,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return toTex(c, { srgb: false });
}

// Braided oval rug
export function rug() {
  const S = 1024, [c, x] = mk(S, S), cx = S / 2;
  x.fillStyle = '#2a120c'; x.fillRect(0, 0, S, S);
  const pal = ['#8c2f1c', '#c7843a', '#e8d6b5', '#5a2418', '#3e5563', '#b65a2b', '#d9b98a', '#7a3322', '#a86a2e'];
  let r = S / 2 - 6, k = 0;
  while (r > 8) {
    const bw = R(14, 20);
    const col = pal[(k * 3 + (Math.random() < 0.25 ? 1 : 0)) % pal.length];
    const n = Math.max(6, Math.floor((TAU * r) / (bw * 0.85)));
    for (let j = 0; j < n; j++) {
      const a = (j / n) * TAU;
      x.save();
      x.translate(cx + Math.cos(a) * r, cx + Math.sin(a) * r);
      x.rotate(a + Math.PI / 2 + (j % 2 ? 0.55 : -0.55));
      x.fillStyle = col;
      x.beginPath(); x.ellipse(0, 0, bw * 0.62, bw * 0.34, 0, 0, TAU); x.fill();
      x.strokeStyle = 'rgba(20,8,4,0.35)'; x.lineWidth = 1.2; x.stroke();
      x.fillStyle = 'rgba(255,240,220,0.12)';
      x.beginPath(); x.ellipse(-bw * 0.12, -bw * 0.08, bw * 0.3, bw * 0.12, 0, 0, TAU); x.fill();
      x.restore();
    }
    r -= bw * 0.8; k++;
  }
  return toTex(c);
}

// Wool plaid throw
export function plaid() {
  const S = 512, [c, x] = mk(S, S);
  x.fillStyle = '#e6d6bb'; x.fillRect(0, 0, S, S);
  const bands = [
    [0, 90, 'rgba(163,64,42,0.75)'], [110, 18, 'rgba(47,74,56,0.8)'], [150, 8, 'rgba(201,154,58,0.9)'],
    [256, 90, 'rgba(163,64,42,0.75)'], [366, 18, 'rgba(47,74,56,0.8)'], [406, 8, 'rgba(201,154,58,0.9)'],
    [200, 4, 'rgba(60,30,20,0.6)'], [456, 4, 'rgba(60,30,20,0.6)'],
  ];
  for (const [p, w, col] of bands) { x.fillStyle = col; x.fillRect(p, 0, w, S); }
  x.globalCompositeOperation = 'multiply';
  for (const [p, w, col] of bands) { x.fillStyle = col; x.fillRect(0, p, S, w); }
  x.globalCompositeOperation = 'source-over';
  // knit texture
  for (let y = 0; y < S; y += 4) {
    for (let xx = 0; xx < S; xx += 4) {
      x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${R(0.02, 0.09)})`;
      x.fillRect(xx, y, 3, 2);
    }
  }
  return toTex(c);
}

export function fabric() {
  const S = 256, [c, x] = mk(S, S);
  x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) { x.fillStyle = `rgba(0,0,0,${R(0.02, 0.08)})`; x.fillRect(0, y, S, 1); }
  for (let xx = 0; xx < S; xx += 2) { x.fillStyle = `rgba(0,0,0,${R(0.02, 0.07)})`; x.fillRect(xx, 0, 1, S); }
  for (let i = 0; i < 1500; i++) { x.fillStyle = `rgba(0,0,0,${R(0.02, 0.06)})`; x.fillRect(R(0, S), R(0, S), R(1, 4), 1); }
  return toTex(c);
}

export function wicker() {
  const S = 256, [c, x] = mk(S, S);
  x.fillStyle = '#5a3a1e'; x.fillRect(0, 0, S, S);
  const bh = 16, bw = 32;
  for (let r = 0; r < S / bh; r++) {
    for (let i = 0; i < S / bw + 1; i++) {
      const off = (r % 2) * bw / 2;
      const g = x.createLinearGradient(0, r * bh, 0, r * bh + bh);
      g.addColorStop(0, '#6e4a26'); g.addColorStop(0.5, `hsl(${R(30, 36)},${R(40, 55)}%,${R(42, 52)}%)`); g.addColorStop(1, '#5a3a1e');
      x.fillStyle = g;
      x.beginPath(); x.ellipse(i * bw + off, r * bh + bh / 2, bw * 0.5, bh * 0.46, 0, 0, TAU); x.fill();
    }
  }
  return toTex(c);
}

// A tiny impressionist sunset for the wall frame
export function painting() {
  const W = 512, H = 380, [c, x] = mk(W, H);
  const g = x.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#2b2a4a'); g.addColorStop(0.35, '#b4563a'); g.addColorStop(0.6, '#f0a24c'); g.addColorStop(1, '#5c2a1e');
  x.fillStyle = g; x.fillRect(0, 0, W, H);
  const sg = x.createRadialGradient(330, 205, 0, 330, 205, 90);
  sg.addColorStop(0, 'rgba(255,236,190,1)'); sg.addColorStop(0.25, 'rgba(255,200,120,0.85)'); sg.addColorStop(1, 'rgba(255,160,80,0)');
  x.fillStyle = sg; x.fillRect(0, 0, W, H);
  const layers = [['#6a2c22', 230, 30], ['#45201a', 270, 22], ['#26120e', 310, 18]];
  for (const [col, base, amp] of layers) {
    x.fillStyle = col; x.beginPath(); x.moveTo(0, H);
    const ph = R(0, 6);
    for (let xx = 0; xx <= W; xx += 8) x.lineTo(xx, base + Math.sin(xx * 0.012 + ph) * amp + Math.sin(xx * 0.04 + ph) * amp * 0.3);
    x.lineTo(W, H); x.fill();
  }
  for (let i = 0; i < 900; i++) {
    x.fillStyle = `rgba(${R(180, 255) | 0},${R(100, 200) | 0},${R(60, 140) | 0},${R(0.03, 0.12)})`;
    x.save(); x.translate(R(0, W), R(0, H)); x.rotate(R(-0.4, 0.4)); x.fillRect(0, 0, R(6, 18), R(2, 4)); x.restore();
  }
  return toTex(c);
}
