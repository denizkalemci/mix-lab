// Mix Lab video export (laptop only): the mix audio plus generated visuals (Pulse or Tunnel) as an MP4.
// Audio is rendered exactly like the MP3 export; each video frame is drawn from the music around it
// (bass, level, highs, drops) and encoded with the browser's own encoders (WebCodecs), muxed by mp4-muxer.
'use strict';
(() => {
  const $ = (q) => document.querySelector(q);
  const M = () => window.__mix;
  const W = 1920, H = 1080, FPS = 30, SR = 44100;
  const ok = typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const phone = matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;

  // ---------- features: the same code for the live preview and the export ----------
  function newFeat() {
    return { lp: 0, lp2: 0, bass: 0, lvl: 0, hi: 0, pk: { bass: 1e-3, lvl: 1e-3, hi: 1e-3 }, slow: 0, burst: 0, cool: 0, avg: 0, kick: 0 };
  }
  // mono samples of one frame -> smoothed, self-normalising 0..1 values, plus a burst on drops
  function feed(F, x, sr) {
    const a1 = 1 - Math.exp(-2 * Math.PI * 120 / sr), a2 = 1 - Math.exp(-2 * Math.PI * 2500 / sr);
    let b = 0, l = 0, h = 0;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]; F.lp += a1 * (v - F.lp); F.lp2 += a2 * (v - F.lp2);
      b += F.lp * F.lp; l += v * v; const hv = v - F.lp2; h += hv * hv;
    }
    const n = Math.max(1, x.length); b = Math.sqrt(b / n); l = Math.sqrt(l / n); h = Math.sqrt(h / n);
    const dt = x.length / sr, dec = Math.exp(-dt / 20);
    const norm = (k, v) => { F.pk[k] = Math.max(v, F.pk[k] * dec, 1e-3); return Math.min(1, v / F.pk[k]); };
    const nb = norm('bass', b), nl = norm('lvl', l), nh = norm('hi', h);
    const att = (o, v, up, dn) => o + (v - o) * (1 - Math.exp(-dt / (v > o ? up : dn)));
    F.avg = att(F.avg, nb, 0.35, 0.35); F.kick = att(F.kick, Math.min(1, Math.max(0, nb - F.avg) * 4), 0.004, 0.11);
    F.bass = att(F.bass, nb, 0.01, 0.14); F.lvl = att(F.lvl, nl, 0.03, 0.3); F.hi = att(F.hi, nh, 0.02, 0.15);
    // drop: bass jumps well above its slow average after a quieter stretch
    F.slow = att(F.slow, nb, 2.5, 2.5); F.cool = Math.max(0, F.cool - dt); F.burst = Math.max(0, F.burst - dt * 1.4);
    if (F.cool <= 0 && nb > 0.75 && F.slow < 0.45) { F.burst = 1; F.cool = 6; }
    return F;
  }

  // ---------- song info at a mix time (bars) ----------
  function songAt(bars, info) {
    let cur = 0;
    info.forEach((s, k) => { if (s.start <= bars) cur = k; });
    return cur;
  }
  function info() {
    const S = M().S(), st = M().starts();
    return S.songs.map((s, k) => ({ name: s.name, start: st[k], mid: st[k] + (k ? Math.min(s.tlen || 0, 32) / 2 : 0), hue: (k * 67 + 200) % 360 }));
  }

  // ---------- drawing ----------
  const P = []; // particles
  const INT = () => { const el = document.getElementById('vidInt'); return el ? +el.value / 100 : 0.5; };
  function draw(c, w, h, style, F0, t, bars, inf, titles, rnd) {
    const I = INT(), F = Object.assign({}, F0, { bass: F0.bass * (0.55 + 0.45 * I), kick: F0.kick * I, burst: F0.burst * Math.min(1, I * 1.2) });
    const ki = songAt(bars, inf), hue = inf.length ? inf[ki].hue : 210;
    const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w * 0.7);
    g.addColorStop(0, `hsl(${hue},45%,${8 + F.lvl * 8 + F.burst * 10}%)`); g.addColorStop(1, '#05060a');
    c.fillStyle = g; c.fillRect(0, 0, w, h);
    const s = w / 1920;
    if (style === 'tunnel') drawTunnel(c, w, h, s, F, t, hue);
    else drawPulse(c, w, h, s, F, t, hue, rnd);
    if (F.burst > 0.01) { c.fillStyle = `rgba(255,255,255,${F.burst * F.burst * 0.25})`; c.fillRect(0, 0, w, h); }
    if (titles && inf.length) {
      inf.forEach((sg) => {
        const age = bars - sg.mid, sec = age * M().spb();
        if (sec < 0 || sec > 6) return;
        const al = Math.min(1, sec / 0.6, (6 - sec) / 1);
        c.globalAlpha = al; c.fillStyle = '#fff'; c.font = `600 ${Math.round(44 * s)}px Inter, system-ui, sans-serif`;
        c.textBaseline = 'bottom'; c.shadowColor = 'rgba(0,0,0,.7)'; c.shadowBlur = 12 * s;
        c.fillText(sg.name, 70 * s, h - 70 * s); c.shadowBlur = 0; c.globalAlpha = 1;
      });
    }
  }
  function drawPulse(c, w, h, s, F, t, hue, rnd) {
    const sh = F.kick * 8 * s, cx = w / 2 + (rnd() - 0.5) * sh, cy = h / 2 + (rnd() - 0.5) * sh, hb = Math.pow(F.bass, 1.6), r = (150 + hb * 190 + F.kick * 170 + F.burst * 60) * s;
    // glow
    const gl = c.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 2.4);
    gl.addColorStop(0, `hsla(${hue},90%,65%,${0.25 + hb * 0.45 + F.kick * 0.3})`); gl.addColorStop(1, 'hsla(0,0%,0%,0)');
    c.fillStyle = gl; c.fillRect(0, 0, w, h);
    // spiky ring
    const n = 120; c.beginPath();
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2 + t * 0.15, wob = Math.sin(a * 6 + t * 3) * 0.5 + Math.sin(a * 13 - t * 5) * 0.5;
      const rr = r * (1 + 0.08 * F.hi * wob + 0.04 * F.lvl);
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; i ? c.lineTo(x, y) : c.moveTo(x, y);
    }
    c.closePath(); c.lineWidth = (4 + F.hi * 5 + F.kick * 10) * s; c.strokeStyle = `hsl(${hue},95%,${60 + F.bass * 25}%)`; c.shadowColor = c.strokeStyle; c.shadowBlur = 30 * s; c.stroke(); c.shadowBlur = 0;
    c.fillStyle = `hsla(${hue},80%,12%,0.85)`; c.beginPath(); c.arc(cx, cy, r * 0.82, 0, Math.PI * 2); c.fill();
    // particles: a steady trickle that follows the highs, a big burst on drops
    const spawn = Math.floor(F.hi * 3 + F.kick * 12) + (F.burst > 0.95 ? 160 : 0);
    for (let i = 0; i < spawn; i++) { const a = rnd() * Math.PI * 2, v = (2 + rnd() * 10 * (F.burst > 0.95 ? 1.6 : 0.6)) * s; P.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, vx: Math.cos(a) * v, vy: Math.sin(a) * v, l: 1 }); }
    c.fillStyle = `hsl(${(hue + 30) % 360},100%,80%)`;
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; p.x += p.vx; p.y += p.vy; p.l -= 0.012; if (p.l <= 0 || p.x < 0 || p.x > w || p.y < 0 || p.y > h) { P.splice(i, 1); continue; } c.globalAlpha = p.l; c.fillRect(p.x, p.y, 3 * s, 3 * s); }
    c.globalAlpha = 1; if (P.length > 1500) P.splice(0, P.length - 1500);
  }
  let TZ = 0;
  // a winding round tunnel: the path bends, rings pump outward on every kick, speed and brightness follow the bass
  function drawTunnel(c, w, h, s, F, t, hue) {
    TZ += 0.01 + F.lvl * 0.02 + F.kick * 0.05 + F.burst * 0.06;
    const hb = Math.pow(F.bass, 1.5), bend = (z) => [Math.sin(t * 0.5 + z * 2.2) * 260 * s * z, Math.cos(t * 0.37 + z * 1.7) * 150 * s * z];
    const cx = w / 2, cy = h / 2, n = 34, pts = [];
    for (let i = n; i >= 1; i--) {
      const z = (i - (TZ % 1)) / n; if (z <= 0.01) continue;
      const sc = 1 / (z * z * 2.6 + 0.03), [bx, by] = bend(z), rad = (70 + hb * 30 + F.kick * 45 * (1 - z)) * s * sc;
      if (rad > w * 1.6) continue;
      const light = Math.max(0, 1 - z) * (0.25 + hb * 0.55 + F.kick * 0.4);
      const x = cx + bx, y = cy + by; pts.push([x, y, rad, z]);
      c.beginPath();
      for (let k = 0; k <= 48; k++) { const a = k / 48 * Math.PI * 2, wob = 1 + Math.sin(a * 5 + t * 2 + i) * 0.05 * (0.4 + F.hi), rr = rad * wob;
        const px = x + Math.cos(a) * rr * 1.25, py = y + Math.sin(a) * rr; k ? c.lineTo(px, py) : c.moveTo(px, py); }
      c.strokeStyle = `hsla(${(hue + i * 5) % 360},95%,${40 + light * 45}%,${Math.min(1, 0.1 + light)})`;
      c.lineWidth = Math.max(1, (1.5 + hb * 5 + F.kick * 8) * s * Math.min(sc, 6) * 0.35);
      c.shadowColor = c.strokeStyle; c.shadowBlur = (8 + F.kick * 25) * s; c.stroke();
    }
    c.shadowBlur = 0;
    // a glowing core at the far end, brighter on the kick
    const far = pts[0] || [cx, cy, 40 * s];
    const cg = c.createRadialGradient(far[0], far[1], 0, far[0], far[1], (60 + F.kick * 120) * s);
    cg.addColorStop(0, `hsla(${hue},100%,85%,${0.3 + F.kick * 0.6})`); cg.addColorStop(1, 'hsla(0,0%,0%,0)'); c.fillStyle = cg; c.fillRect(0, 0, w, h);
  }
  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  // ---------- UI ----------
  function ui() {
    const sec = $('#vidsec'); if (!sec) return;
    if (!ok || phone) { $('#vidBody').innerHTML = '<p class="hint">Video export works on the laptop in Chrome or Edge. It is turned off on phones.</p>'; return; }
    const cv = $('#vidPrev'), c = cv.getContext('2d');
    const F = newFeat(), R = rng(7); let an = null, anCtx = null, anNode = null, buf = null, t0 = performance.now();
    const loop = () => {
      requestAnimationFrame(loop);
      if (sec.classList.contains('folded') || document.hidden) return;
      const tap = M() && M().liveTap && M().liveTap();
      if (tap) {
        if (!an || anCtx !== tap.ctx) { an = tap.ctx.createAnalyser(); an.fftSize = 2048; anCtx = tap.ctx; buf = new Float32Array(an.fftSize); anNode = null; }
        if (anNode !== tap.node) { try { tap.node.connect(an); } catch (e) { } anNode = tap.node; } // every play builds a new graph: hook the new one
        an.getFloatTimeDomainData(buf); feed(F, buf.subarray(buf.length - Math.round(tap.ctx.sampleRate / 60)), tap.ctx.sampleRate);
      } else { an = null; feed(F, new Float32Array(735), SR); }
      const t = (performance.now() - t0) / 1000, bars = M() ? M().livePos() : 0;
      draw(c, cv.width, cv.height, $('#vidStyle').value, F, t, bars, M() ? info() : [], $('#vidTitles').checked, R);
    };
    requestAnimationFrame(loop);
    $('#vidGo').onclick = exportVideo;
  }

  // ---------- export ----------
  async function exportVideo() {
    const m = M(), msg = $('#vidMsg'), bar = $('#vidProg'), btn = $('#vidGo');
    if (!m.S().songs.length) return (msg.textContent = 'Add songs to the mix first.');
    const style = $('#vidStyle').value, titles = $('#vidTitles').checked, q = $('#vidQ').value;
    const w = q === '720' ? 1280 : W, h = q === '720' ? 720 : H, vbr = q === '720' ? 3e6 : 6e6;
    const name = m.fileName($('#exName').value, (m.mixName() || 'mix') + ' video ' + new Date().toISOString().slice(0, 10), '.mp4');
    let vc = { codec: 'avc1.640028', width: w, height: h, bitrate: vbr, framerate: FPS };
    if (!(await VideoEncoder.isConfigSupported(vc)).supported) { vc.codec = 'avc1.4d0028'; if (!(await VideoEncoder.isConfigSupported(vc)).supported) return (msg.textContent = 'This browser cannot make H.264 video. Try Chrome or Edge.'); }
    // AAC plays everywhere; Opus is the fallback for browsers without an AAC encoder
    let ac = { codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: 192000 }, acodec = 'aac';
    if (!(await AudioEncoder.isConfigSupported(ac)).supported) { ac = { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 }; acodec = 'opus';
      if (!(await AudioEncoder.isConfigSupported(ac)).supported) return (msg.textContent = 'This browser cannot encode audio for video. Try Chrome or Edge.'); }
    // write straight to a file when the browser allows it (no memory limit), else keep it in memory
    let fh = null, ws = null, target;
    if (window.showSaveFilePicker) {
      try { fh = await showSaveFilePicker({ suggestedName: name, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] }); }
      catch (e) { if (e && e.name === 'AbortError') return; fh = null; }
    }
    if (fh) { ws = await fh.createWritable(); target = new Mp4Muxer.FileSystemWritableFileStreamTarget(ws); }
    else target = new Mp4Muxer.ArrayBufferTarget();
    const mux = new Mp4Muxer.Muxer({ target, video: { codec: 'avc', width: w, height: h, frameRate: FPS }, audio: { codec: acodec, sampleRate: ac.sampleRate, numberOfChannels: 2 }, fastStart: fh ? false : 'in-memory', firstTimestampBehavior: 'offset' });
    let err = null;
    const venc = new VideoEncoder({ output: (ch, meta) => mux.addVideoChunk(ch, meta), error: (e) => { err = e; } });
    const aenc = new AudioEncoder({ output: (ch, meta) => mux.addAudioChunk(ch, meta), error: (e) => { err = e; } });
    venc.configure(vc); aenc.configure(ac);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const c = cv.getContext('2d');
    const F = newFeat(), R = rng(1), inf = info(), k2 = m.spb(), spf = SR / FPS;
    const to = m.soundEnd() + 2; let aPos = 0, oPos = 0, fIdx = 0, rs = { pos: 0, have: 0, l: 0, r: 0 }, mono = new Float32Array(0), monoAt = 0; P.length = 0; TZ = 0;
    btn.disabled = true; const t0 = performance.now();
    try {
      await m.renderRange(0, to, async ([L, R2]) => {
        if (err) throw err;
        // audio, in 1-second pieces (resampled first if the encoder needs another rate)
        let AL = L, AR = R2; const OR = ac.sampleRate;
        if (OR !== SR) { const r = SR / OR, n = Math.floor((rs.have + L.length - 1 - rs.pos) / r) + 1, oL = new Float32Array(Math.max(0, n)), oR = new Float32Array(Math.max(0, n));
          const at = (A, prev, i) => i < 0 ? prev : A[i];
          for (let j = 0; j < n; j++) { const x = rs.pos + j * r - rs.have, i0 = Math.floor(x), f = x - i0; oL[j] = at(L, rs.l, i0) * (1 - f) + at(L, rs.l, i0 + 1 < L.length ? i0 + 1 : L.length - 1) * f; oR[j] = at(R2, rs.r, i0) * (1 - f) + at(R2, rs.r, i0 + 1 < L.length ? i0 + 1 : L.length - 1) * f; }
          rs.pos += n * r; rs.have += L.length; rs.l = L[L.length - 1]; rs.r = R2[R2.length - 1]; AL = oL; AR = oR; }
        for (let i = 0; i < AL.length; i += OR) {
          const n = Math.min(OR, AL.length - i), d = new Float32Array(n * 2); d.set(AL.subarray(i, i + n), 0); d.set(AR.subarray(i, i + n), n);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: OR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((oPos + i) / OR * 1e6), data: d });
          aenc.encode(ad); ad.close();
        }
        oPos += AL.length;
        // mono copy for the visuals (left over samples from the last chunk carry over)
        const mm = new Float32Array(mono.length - monoAt + L.length); mm.set(mono.subarray(monoAt), 0);
        for (let i = 0; i < L.length; i++) mm[mono.length - monoAt + i] = (L[i] + R2[i]) * 0.5;
        const base = aPos - (mono.length - monoAt); mono = mm; monoAt = 0; aPos += L.length;
        // every frame whose samples are all here
        while ((fIdx + 1) * spf <= aPos) {
          const s0 = Math.round(fIdx * spf) - base, s1 = Math.round((fIdx + 1) * spf) - base;
          feed(F, mono.subarray(s0, s1), SR); monoAt = s1;
          const sec = fIdx / FPS;
          draw(c, w, h, style, F, sec, sec / k2, inf, titles, R);
          const vf = new VideoFrame(cv, { timestamp: Math.round(sec * 1e6), duration: Math.round(1e6 / FPS) });
          venc.encode(vf, { keyFrame: fIdx % (FPS * 2) === 0 }); vf.close(); fIdx++;
          while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 2));
          if (fIdx % 15 === 0) await new Promise((r) => setTimeout(r, 0));
        }
      }, (v) => {
        bar.style.width = (v * 100).toFixed(1) + '%';
        const el = (performance.now() - t0) / 1000, left = v > 0.02 ? el / v - el : 0;
        msg.textContent = 'Making the video… ' + Math.round(v * 100) + '%' + (left ? ' · about ' + Math.ceil(left / 60) + ' min left' : '') + '. Keep this tab open.';
      });
      await venc.flush(); await aenc.flush(); if (err) throw err; mux.finalize();
      if (ws) { await ws.close(); msg.textContent = 'Done: saved ' + fh.name + ' (' + (fIdx / FPS / 60).toFixed(1) + ' min).'; }
      else {
        const blob = new Blob([target.buffer], { type: 'video/mp4' }), u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
        msg.textContent = 'Done: ' + (fIdx / FPS / 60).toFixed(1) + ' min, ' + (blob.size / 1048576).toFixed(0) + ' MB, downloaded as ' + name + '.';
      }
      bar.style.width = '100%';
    } catch (e) {
      msg.textContent = 'Video export failed: ' + (e && e.message || e);
      try { if (ws) await ws.abort(); } catch (e2) { }
    }
    try { venc.close(); aenc.close(); } catch (e) { }
    btn.disabled = false;
  }
  window.__vid = { feed, newFeat, draw, exportVideo, ok, phone };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ui); else ui();
})();
