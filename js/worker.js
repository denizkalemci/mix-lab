// Mix Lab analysis worker: BPM + beat grid, Camelot key, loudness (LUFS), waveform peaks, and pitch-locked tempo change (WSOLA).
'use strict';

self.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'analyze') {
      const [L, R] = m.ch;
      const grid = beatGrid(L, R, m.sr);
      const key = detectKey(m.ds, m.dsr);
      const loud = lufs(L, R, m.sr);
      self.postMessage({ type: 'analyzed', id: m.id, result: { ...grid, key, lufs: loud.lufs, peak: loud.peak } },
        [grid.peaks.f.buffer, grid.peaks.l.buffer]);
    } else if (m.type === 'key') {
      self.postMessage({ type: 'keyed', id: m.id, result: detectKey(m.ds, m.dsr, true) });
    } else if (m.type === 'stretch') {
      const out = wsola(m.ch, m.ratio, (p) => self.postMessage({ type: 'progress', id: m.id, p }));
      self.postMessage({ type: 'stretched', id: m.id, ch: out }, out.map((a) => a.buffer));
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) });
  }
};

// ---------- BPM, beat grid and waveform peaks ----------
function beatGrid(c0, c1, sr) {
  const n = c0.length, ER = 200, eh = sr / ER, PR = 100, ph = sr / PR;
  const NE = Math.floor(n / eh), eL = new Float32Array(NE), eF = new Float32Array(NE);
  const NP = Math.ceil(n / ph), pF = new Float32Array(NP), pL = new Float32Array(NP);
  const a = Math.exp(-2 * Math.PI * 150 / sr), sm = Math.exp(-2 * Math.PI * 12 / sr);
  let lp = 0, lp2 = 0, vL = 0, vF = 0, ei = 0, nextE = eh;
  for (let i = 0; i < n; i++) {
    const x = (c0[i] + c1[i]) * 0.5;
    lp = lp * a + (1 - a) * x; lp2 = lp2 * a + (1 - a) * lp;
    vL = vL * sm + (1 - sm) * lp2 * lp2; const hx = x - lp2; vF = vF * sm + (1 - sm) * hx * hx;
    const pi = (i / ph) | 0, ax = x < 0 ? -x : x, al = lp2 < 0 ? -lp2 : lp2;
    if (ax > pF[pi]) pF[pi] = ax; if (al > pL[pi]) pL[pi] = al;
    if (i + 1 >= nextE && ei < NE) { eL[ei] = Math.log(1 + 1000 * Math.sqrt(vL)); eF[ei] = Math.log(1 + 1000 * Math.sqrt(vF)); ei++; nextE += eh; }
  }
  const o = new Float32Array(NE), oL = new Float32Array(NE);
  for (let k = 2; k < NE; k++) { oL[k] = Math.max(0, eL[k] - eL[k - 2]); o[k] = oL[k] + Math.max(0, eF[k] - eF[k - 2]); }
  const st = Math.floor(NE * 0.1), en = Math.min(NE, st + ER * 150);
  const at = (arr, x) => { const i = x | 0, f = x - i; return i + 1 < arr.length ? arr[i] * (1 - f) + arr[i + 1] * f : 0; };
  let mu = 0; for (let k = st; k < en; k++) mu += o[k]; mu /= Math.max(1, en - st);
  const oc = new Float32Array(NE); for (let k = 0; k < NE; k++) oc[k] = o[k] - mu;
  const score = (bpm) => { const L = 60 / bpm * ER; let s = 0; for (let k = st; k < en - 4 * L; k++) s += oc[k] * (at(oc, k + L) + 0.6 * at(oc, k + 2 * L) + 0.4 * at(oc, k + 4 * L)); return s; };
  let best = -1e18, bb = 174;
  for (let b = 80; b <= 190; b += 0.5) { const s = score(b); if (s > best) { best = s; bb = b; } }
  // A slow pick is usually a fraction of the real tempo (half, or two-thirds from 1.5-beat kick patterns): keep the best related tempo in range.
  if (bb < 120) { let bs2 = -1e18, pick = bb * 2; for (const r of [2, 1.5, 4 / 3]) { const c2 = bb * r; if (c2 < 120 || c2 > 195) continue; const s = score(c2); if (s > bs2) { bs2 = s; pick = c2; } } bb = pick; }
  const fine = (bpm) => { const L = 60 / bpm * ER; let s = 0; for (let k = st; k < en - 32 * L; k++) s += oc[k] * (at(oc, k + L) + at(oc, k + 4 * L) + at(oc, k + 16 * L) + at(oc, k + 32 * L)); return s; };
  let fb = -1e18; const c = bb; for (let b = c - 0.6; b <= c + 0.6; b += 0.02) { const s = fine(b); if (s > fb) { fb = s; bb = b; } }
  bb = Math.abs(bb - Math.round(bb)) < 0.15 ? Math.round(bb) : Math.round(bb * 100) / 100;
  const P = 60 / bb * ER; let bp = 0, bs = -1;
  for (let p = 0; p < P; p += 0.5) { let s = 0; for (let x = p; x < NE; x += P) s += at(o, x); if (s > bs) { bs = s; bp = p; } }
  const sums = [0, 0, 0, 0]; let j = 0; for (let x = bp; x < NE; x += P, j++) sums[j % 4] += at(oL, x) + at(oL, x + 1);
  const bi = sums.indexOf(Math.max(...sums));
  const barS = 240 / bb; const offset = ((bp + bi * P) / ER) % barS;
  return { bpm: bb, offset, peaks: { f: pF, l: pL, rate: PR } };
}

// ---------- Key detection (chromagram + key profiles) ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const KEY_VER = 1;
const NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
function camelot(pc, minor) { const rel = minor ? (pc + 3) % 12 : pc; return ((rel * 7 + 7) % 12 + 1) + (minor ? 'A' : 'B'); }
const nrm = (a) => { let m = 0; for (const v of a) m = Math.max(m, v); return Array.from(a, (v) => +(v / (m || 1)).toFixed(4)); };
function detectKey(x, sr, extra) {
  const N = 4096, hop = 2048, win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const bins = []; for (let k = 1; k < N / 2; k++) { const f = k * sr / N; if (f < 55 || f > 2000) continue; bins.push([k, ((Math.round(12 * Math.log2(f / 440)) + 9) % 12 + 12) % 12]); }
  const chroma = new Float64Array(12), re = new Float64Array(N), im = new Float64Array(N);
  const chB = new Float64Array(12), chT = new Float64Array(12);
  for (let s = 0; s + N <= x.length; s += hop) {
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const fr = new Float64Array(12);
    for (const [k, pc] of bins) fr[pc] += Math.sqrt(re[k] * re[k] + im[k] * im[k]);
    let mx = 0; for (const v of fr) mx = Math.max(mx, v);
    if (mx > 1e-6) for (let p = 0; p < 12; p++) chroma[p] += fr[p] / mx;
    if (extra) { const fb = new Float64Array(12), ft = new Float64Array(12);
      for (const [k, pc] of bins) { const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]), f = k * sr / N; if (f < 220) fb[pc] += m; else ft[pc] += m; }
      let mb = 0, mt = 0; for (let p = 0; p < 12; p++) { mb = Math.max(mb, fb[p]); mt = Math.max(mt, ft[p]); }
      for (let p = 0; p < 12; p++) { if (mb > 1e-6) chB[p] += fb[p] / mb; if (mt > 1e-6) chT[p] += ft[p] / mt; } }
  }
  const corr = (a, b) => { const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db || 1); };
  const scores = [];
  for (let t = 0; t < 12; t++) for (const minor of [false, true]) {
    const prof = minor ? MIN : MAJ, rot = new Array(12); for (let i = 0; i < 12; i++) rot[(i + t) % 12] = prof[i];
    scores.push({ pc: t, minor, s: corr(Array.from(chroma), rot) + (minor ? 0.04 : 0) });
  }
  scores.sort((a, b) => b.s - a.s);
  const b = scores[0];
  return { camelot: camelot(b.pc, b.minor), name: NAMES[b.pc] + (b.minor ? ' minor' : ' major'), conf: Math.max(0, Math.min(1, (b.s - scores[1].s) / 0.12)), v: KEY_VER,
    alt: scores.slice(1, 3).map((x) => camelot(x.pc, x.minor)),
    ...(extra ? { ch: nrm(chroma), chB: nrm(chB), chT: nrm(chT) } : {}) };
}

// ---------- Loudness (ITU BS.1770 integrated LUFS) ----------
function biquad(x, c) {
  const [b0, b1, b2, a1, a2] = c, y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i], o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o; }
  return y;
}
function kCoeffs(sr) {
  let G = 3.999843853973347, Q = 0.7071752369554196, fc = 1681.974450955533;
  let A = Math.pow(10, G / 40), w = 2 * Math.PI * fc / sr, al = Math.sin(w) / (2 * Q), cs = Math.cos(w), sA = Math.sqrt(A);
  let a0 = (A + 1) - (A - 1) * cs + 2 * sA * al;
  const shelf = [A * ((A + 1) + (A - 1) * cs + 2 * sA * al) / a0, -2 * A * ((A - 1) + (A + 1) * cs) / a0, A * ((A + 1) + (A - 1) * cs - 2 * sA * al) / a0, 2 * ((A - 1) - (A + 1) * cs) / a0, ((A + 1) - (A - 1) * cs - 2 * sA * al) / a0];
  Q = 0.5003270373238773; fc = 38.13547087602444; w = 2 * Math.PI * fc / sr; al = Math.sin(w) / (2 * Q); cs = Math.cos(w); a0 = 1 + al;
  const hp = [(1 + cs) / 2 / a0, -(1 + cs) / a0, (1 + cs) / 2 / a0, -2 * cs / a0, (1 - al) / a0];
  return [shelf, hp];
}
function lufs(L, R, sr) {
  const [sh, hp] = kCoeffs(sr), chs = [L, R].map((c) => biquad(biquad(c, sh), hp));
  const blk = Math.round(0.4 * sr), step = Math.round(0.1 * sr), z = [];
  let peak = 0; for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > peak) peak = a; }
  for (let s = 0; s + blk <= L.length; s += step) { let sum = 0; for (const c of chs) { let q = 0; for (let i = s; i < s + blk; i++) q += c[i] * c[i]; sum += q / blk; } z.push(sum); }
  const ld = (v) => -0.691 + 10 * Math.log10(v);
  let g = z.filter((v) => ld(v) > -70); if (!g.length) return { lufs: -70, peak };
  const rel = ld(g.reduce((a, b) => a + b, 0) / g.length) - 10;
  g = g.filter((v) => ld(v) > rel);
  return { lufs: Math.round(ld(g.reduce((a, b) => a + b, 0) / g.length) * 10) / 10, peak };
}

// ---------- Pitch-locked tempo change (WSOLA) ----------
// ratio > 1 plays faster (shorter output) without changing pitch.
function wsola(ch, ratio, prog) {
  const N = 2048, Hs = 1024, tol = 512, D = 8, inLen = ch[0].length;
  const outLen = Math.ceil(inLen / ratio) + N, out = ch.map(() => new Float32Array(outLen));
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const mono = new Float32Array(inLen); for (let i = 0; i < inLen; i++) { let s = 0; for (const c of ch) s += c[i]; mono[i] = s / ch.length; }
  const dl = Math.floor(inLen / D), dec = new Float32Array(dl); for (let i = 0; i < dl; i++) { let s = 0; for (let j = 0; j < D; j++) s += mono[i * D + j]; dec[i] = s / D; }
  const m = (i) => (i >= 0 && i < inLen ? mono[i] : 0), dd = (i) => (i >= 0 && i < dl ? dec[i] : 0);
  const frames = Math.ceil((outLen - N) / Hs); let prev = 0, lastP = 0;
  for (let k = 0; k <= frames; k++) {
    const outPos = k * Hs, ideal = Math.round(k * Hs * ratio);
    let pos = ideal;
    if (k > 0) {
      const nat = prev + Hs;
      let best = -Infinity, bd = 0; const nd = Math.round(nat / D), Ld = Hs / D;
      for (let d = -tol / D; d <= tol / D; d++) { const c0 = Math.round(ideal / D) + d; let s = 0; for (let i = 0; i < Ld; i++) s += dd(c0 + i) * dd(nd + i); if (s > best) { best = s; bd = c0 * D; } }
      best = -Infinity; let bf = bd;
      for (let d = -D; d <= D; d++) { const c0 = bd + d; let s = 0; for (let i = 0; i < Hs; i += 2) s += m(c0 + i) * m(nat + i); if (s > best) { best = s; bf = c0; } }
      pos = bf;
    }
    for (let c = 0; c < ch.length; c++) { const src = ch[c], dst = out[c]; for (let i = 0; i < N; i++) { const si = pos + i; if (si >= 0 && si < inLen && outPos + i < outLen) dst[outPos + i] += src[si] * win[i]; } }
    prev = pos;
    const p = k / frames; if (p - lastP > 0.05) { lastP = p; prog(p); }
  }
  const len = Math.ceil(inLen / ratio);
  return out.map((a) => a.slice(0, len));
}
