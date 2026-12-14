// Fully synthesized ambience: fire bed, crackles, muffled wind outside.
const R = (a, b) => a + Math.random() * (b - a);

function noiseBuffer(ctx, seconds, brown = false) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return buf;
}

export class HearthAudio {
  constructor() {
    this.ctx = null;
    this.level = 0;
    this.muted = localStorage.getItem('hearth-muted') === '1';
    this._lastUpdate = 0;
  }

  start() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    if (ctx.state === 'suspended') ctx.resume();

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 3;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(comp);

    this.white = noiseBuffer(ctx, 3);
    this.brown = noiseBuffer(ctx, 6, true);

    const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(0, Math.random() * buf.duration); return s; };

    // low rumble of the fire
    const bed = loop(this.brown);
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 420;
    this.bedGain = ctx.createGain(); this.bedGain.gain.value = 0;
    bed.connect(lp).connect(this.bedGain).connect(this.master);

    // airy flame hiss
    const hiss = loop(this.white);
    const hbp = ctx.createBiquadFilter(); hbp.type = 'bandpass'; hbp.frequency.value = 1100; hbp.Q.value = 0.4;
    this.hissGain = ctx.createGain(); this.hissGain.gain.value = 0;
    hiss.connect(hbp).connect(this.hissGain).connect(this.master);

    // wind behind the walls
    const wind = loop(this.white);
    this.windBP = ctx.createBiquadFilter(); this.windBP.type = 'bandpass'; this.windBP.frequency.value = 500; this.windBP.Q.value = 1.4;
    const wlp = ctx.createBiquadFilter(); wlp.type = 'lowpass'; wlp.frequency.value = 900;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    wind.connect(this.windBP).connect(wlp).connect(this.windGain).connect(this.master);

    this.setMuted(this.muted);
    this._crackleLoop();

    document.addEventListener('visibilitychange', () => {
      if (!this.ctx) return;
      if (document.hidden) this.ctx.suspend(); else this.ctx.resume();
    });
  }

  setMuted(m) {
    this.muted = m;
    localStorage.setItem('hearth-muted', m ? '1' : '0');
    if (!this.ctx) return;
    if (!m && this.ctx.state === 'suspended') this.ctx.resume();
    this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.35);
  }

  crackle(intensity = 1) {
    const ctx = this.ctx; if (!ctx || this.muted) return;
    const t = ctx.currentTime + 0.005;
    const src = ctx.createBufferSource(); src.buffer = this.white;
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass';
    bp.frequency.value = R(900, 5200); bp.Q.value = R(0.6, 3);
    const g = ctx.createGain();
    const dur = R(0.006, 0.035), peak = Math.min(0.9, R(0.05, 0.32) * intensity);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.0015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random() * 2.5, dur + 0.03);
  }

  _crackleLoop() {
    const step = () => {
      if (!this.ctx) return;
      const lvl = this.level;
      if (lvl > 0.05 && !document.hidden) {
        if (Math.random() < 0.12) {
          const n = 2 + Math.floor(Math.random() * 5);
          for (let i = 0; i < n; i++) setTimeout(() => this.crackle(lvl * 1.3), i * R(12, 45));
        } else this.crackle(lvl * 0.75);
      }
      setTimeout(step, R(45, 230) / (0.35 + lvl));
    };
    step();
  }

  stoke() {
    const ctx = this.ctx; if (!ctx || this.muted) return;
    for (let i = 0; i < 9; i++) setTimeout(() => this.crackle(1.6), i * R(15, 70));
    // whoosh as the new log catches
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.brown;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
    lp.frequency.setValueAtTime(180, t);
    lp.frequency.exponentialRampToValueAtTime(1400, t + 0.35);
    lp.frequency.exponentialRampToValueAtTime(250, t + 1.6);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.25);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.7);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random() * 3, 1.8);
  }

  update(t, fireLevel) {
    this.level = fireLevel;
    if (!this.ctx || t - this._lastUpdate < 0.1) return;
    this._lastUpdate = t;
    const now = this.ctx.currentTime;
    this.bedGain.gain.setTargetAtTime(0.5 * fireLevel * (0.85 + 0.3 * Math.random()), now, 0.15);
    this.hissGain.gain.setTargetAtTime(0.035 * fireLevel, now, 0.3);
    const gust = 0.5 + 0.5 * Math.sin(t * 0.21) * Math.sin(t * 0.077 + 1.3);
    this.windGain.gain.setTargetAtTime(0.05 + 0.09 * gust, now, 0.8);
    this.windBP.frequency.setTargetAtTime(330 + 380 * gust, now, 0.8);
  }
}
