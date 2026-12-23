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
    } else if (m.type === 'render') {
      // final buffer for a tempo/pitch: time-stretch by q (Signalsmith Stretch, keeps drum timing), then resample by P (pitch); played at rate 1
      renderTP(m.ch, m.q, m.P, m.sr, (p) => self.postMessage({ type: 'progress', id: m.id, p })).then((out) => {
        self.postMessage({ type: 'rendered', id: m.id, ch: out }, out.map((a) => a.buffer));
      }).catch((err) => self.postMessage({ type: 'error', id: m.id, message: String(err && err.message || err) }));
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
// v2 (Dec 2026), tuned on 41 DnB tracks with known keys: tuning-corrected note profile from bass, low-mid and mid bands,
// electronic-music key shapes (Faraldo's EDMA), a lean towards minor. Unsure results (small gap to the runner-up) are flagged.
const MAJ = [0.16519551, 0.04749026, 0.08293076, 0.06687112, 0.09994645, 0.09274123, 0.05294487, 0.13159476, 0.05218986, 0.07443653, 0.06940723, 0.0642515];
const MIN = [0.17235348, 0.04, 0.0761009, 0.12924156, 0.05305753, 0.09207431, 0.05257713, 0.13544541, 0.0794455, 0.05411675, 0.07733641, 0.05440679];
const KEY_VER = 3, MINOR_LEAN = 0.1, UNSURE = 0.05;
const NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
function camelot(pc, minor) { const rel = minor ? (pc + 3) % 12 : pc; return ((rel * 7 + 7) % 12 + 1) + (minor ? 'A' : 'B'); }
const nrm = (a) => { let m = 0; for (const v of a) m = Math.max(m, v); return Array.from(a, (v) => +(v / (m || 1)).toFixed(4)); };
function detectKey(x, sr, extra) {
  const N = Math.round(4096 * sr / 11025) >= 6000 ? 8192 : 4096, hop = N / 2, win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const k0 = Math.ceil(40 * N / sr), k1 = Math.floor(2500 * N / sr), nb = k1 - k0 + 1;
  const nf = Math.max(0, Math.floor((x.length - N) / hop) + 1), S = new Float32Array(nf * nb);
  const re = new Float64Array(N), im = new Float64Array(N);
  let tr = 0, ti = 0;
  for (let f = 0; f < nf; f++) {
    const s = f * hop;
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    let mx = 0; const o = f * nb;
    for (let b = 0; b < nb; b++) { const k = k0 + b, m = Math.sqrt(re[k] * re[k] + im[k] * im[k]); S[o + b] = m; if (m > mx) mx = m; }
    // tuning: strong spectral peaks, interpolated, and how far they sit from the 440 Hz grid
    for (let b = 1; b < nb - 1; b++) { const a = S[o + b - 1], c = S[o + b], d = S[o + b + 1];
      if (c > a && c > d && c > 0.25 * mx) { const dl = 0.5 * (a - d) / (a - 2 * c + d || 1e-12), fq = (k0 + b + dl) * sr / N;
        if (fq < 80) continue; const cents = 1200 * Math.log2(fq / 440), dev = ((cents + 50) % 100 + 100) % 100 - 50;
        tr += c * Math.cos(2 * Math.PI * dev / 100); ti += c * Math.sin(2 * Math.PI * dev / 100); } }
  }
  const tune = Math.atan2(ti, tr) / (2 * Math.PI) * 100;
  // each bin feeds its nearest note, weighted by how close it is to the note's centre (after the tuning shift)
  const pc = new Int8Array(nb), cw = new Float32Array(nb), band = new Int8Array(nb);
  for (let b = 0; b < nb; b++) { const fq = (k0 + b) * sr / N, md = 69 + 12 * Math.log2(fq / 440) - tune / 100, r = Math.round(md);
    pc[b] = ((r % 12) + 12) % 12; cw[b] = Math.max(0, 1 - Math.abs(md - r) * 2.5); band[b] = fq < 160 ? 0 : fq < 500 ? 1 : 2; }
  const BW = [1, 1.5, 1], chroma = new Float64Array(12), chB = new Float64Array(12), chT = new Float64Array(12), fr = new Float64Array(36);
  for (let f = 0; f < nf; f++) {
    fr.fill(0); const o = f * nb;
    for (let b = 0; b < nb; b++) fr[band[b] * 12 + pc[b]] += S[o + b] * cw[b];
    for (let g = 0; g < 3; g++) { let mx = 0; for (let p = 0; p < 12; p++) mx = Math.max(mx, fr[g * 12 + p]); if (mx < 1e-9) continue;
      for (let p = 0; p < 12; p++) { const v = fr[g * 12 + p] / mx; chroma[p] += BW[g] * v; if (g === 0) chB[p] += v; else chT[p] += v; } }
  }
  const corr = (a, b) => { const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db || 1); };
  const scores = [];
  for (let t = 0; t < 12; t++) for (const minor of [false, true]) {
    const prof = minor ? MIN : MAJ, rot = new Array(12); for (let i = 0; i < 12; i++) rot[(i + t) % 12] = prof[i];
    scores.push({ pc: t, minor, s: corr(Array.from(chroma), rot) + (minor ? MINOR_LEAN : 0) });
  }
  scores.sort((a, b) => b.s - a.s);
  const b = scores[0], margin = b.s - scores[1].s;
  return { camelot: camelot(b.pc, b.minor), name: NAMES[b.pc] + (b.minor ? ' minor' : ' major'), conf: Math.max(0, Math.min(1, margin / 0.2)), margin: +margin.toFixed(3), unsure: margin < UNSURE, v: KEY_VER, tune: +tune.toFixed(1),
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

// ---------- tempo/pitch render: Signalsmith Stretch (MIT) + windowed-sinc resampler ----------
let SSM = null;
async function ssMod() {
  if (!SSM) { importScripts('stretch-wasm.js?v=1'); SSM = await SignalsmithStretch(); }
  return SSM;
}
// ratio = input samples per output sample (>1 = faster); output length ceil(len/ratio), sample-accurate timing
async function ssStretch(ch, ratio, sr, prog) {
  const M = await ssMod(), C = ch.length, inLen = ch[0].length, outLen = Math.ceil(inLen / ratio);
  M._presetDefault(C, sr);
  const iL = M._inputLatency(), oL = M._outputLatency(), B = 8192, ptr = M._setBuffers(C, B);
  const view = (c) => new Float32Array(M.HEAP8.buffer, ptr + B * 4 * c, B);
  const out = ch.map(() => new Float32Array(outLen));
  const feed = (a, n) => { for (let c = 0; c < C; c++) { const v = view(c); v.fill(0, 0, n); const e = Math.min(inLen, a + n); if (e > a) v.set(ch[c].subarray(a, e), 0); } };
  feed(0, iL); M._seek(iL, ratio);
  let ip = iL, op = 0, lastP = 0;
  const OB = 1024, end = outLen + oL;
  while (op < end) {
    const on = Math.min(OB, end - op), target = iL + Math.round((op + on) * ratio), inN = Math.max(0, Math.min(B, target - ip));
    feed(ip, inN); M._process(inN, on); ip += inN;
    for (let c = 0; c < C; c++) { const v = view(c + C), o = out[c]; for (let i = 0; i < on; i++) { const j = op + i - oL; if (j >= 0 && j < outLen) o[j] = v[i]; } }
    op += on;
    if (prog && op - lastP > sr * 5) { lastP = op; prog(op / end); }
  }
  return out;
}
// windowed-sinc (Kaiser) resampler: f = input samples per output sample; anti-aliased when f > 1
function resample(ch, f, prog) {
  const A = 10, RES = 256, fc = Math.min(1, 1 / f) * 0.97, W = Math.ceil(A / fc);
  const beta = 7.5, I0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; }, i0b = I0(beta);
  const TL = Math.ceil(W * fc * RES) + 2, T = new Float32Array(TL), D = new Float32Array(TL);
  for (let i = 0; i < TL; i++) { const u = i / RES, w = u >= A ? 0 : I0(beta * Math.sqrt(1 - (u / A) ** 2)) / i0b; T[i] = (u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * w * fc; }
  for (let i = 0; i < TL - 1; i++) D[i] = T[i + 1] - T[i];
  const inLen = ch[0].length, outLen = Math.ceil(inLen / f), step = fc * RES;
  return ch.map((x, ci) => {
    const y = new Float32Array(outLen);
    for (let j = 0; j < outLen; j++) {
      const t = j * f, i0 = Math.floor(t);
      let s = 0;
      // left side: i <= i0, distance (t - i); right side: i > i0, distance (i - t)
      let u = (t - i0) * step;
      for (let i = i0; i > i0 - W && i >= 0; i--, u += step) { const k = u | 0; if (k >= TL - 1) break; s += x[i] * (T[k] + D[k] * (u - k)); }
      u = (i0 + 1 - t) * step;
      for (let i = i0 + 1; i <= i0 + W && i < inLen; i++, u += step) { const k = u | 0; if (k >= TL - 1) break; s += x[i] * (T[k] + D[k] * (u - k)); }
      y[j] = s;
      if (prog && (j & 262143) === 0) prog((ci + j / outLen) / ch.length);
    }
    return y;
  });
}
async function renderTP(ch, q, P, sr, prog) {
  const doQ = Math.abs(q - 1) > 1e-4, doP = Math.abs(P - 1) > 1e-4, sq = doP ? 0.75 : 1;
  let out = ch;
  if (doQ) {
    try { out = await ssStretch(ch, q, sr, (p) => prog(p * sq)); }
    catch (e) { out = wsola(ch, q, (p) => prog(p * sq)); } // fallback if WASM can't load
  }
  if (doP) out = resample(out, P, (p) => prog(sq + p * (1 - sq)));
  return out;
}
