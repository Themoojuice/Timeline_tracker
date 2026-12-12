/* Time on Site · day replay
   Replays one work day from Google Timeline fixes as an inked, top-down map.
   Everything is worked out on this device. The only network request is an optional one to
   OpenStreetMap (Overpass API) for the streets and buildings of the area: it sends the map area,
   never the timeline. Saying the oath out loud is optional too: it uses the browser's own speech
   recognition (in Chrome that sends a few seconds of audio to Google's speech service). */
(function () {
  'use strict';

  const FONT = '"IM Fell English", "Iowan Old Style", "Palatino Linotype", Georgia, serif';
  const ink = a => `rgba(52,36,20,${a})`;
  const red = a => `rgba(152,38,24,${a})`;
  const FLOOR_H = 4.2;              // metres per storey, for reading floors from Wi-Fi altitude
  const INTRO = 2.8, OUTRO = 4.2;   // seconds
  const APPROACH_M = 1500;          // the trail in and out is cut off this far from work
  const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = t => t * t * (3 - 2 * t);
  const pad = n => String(n).padStart(2, '0');
  const hyp = Math.hypot;
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const clockOf = (t, off) => { const d = new Date(t + off * 60000); return [d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()]; };
  const hm = (t, off) => { const [h, m] = clockOf(t, off); return `${pad(h)}:${pad(m)}`; };
  const dur = ms => { const m = Math.max(0, Math.round(ms / 60000)); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
  const floorName = f => (f === 0 ? 'Level G' : `Level ${f}`);
  // "the MHU", "the Mental Health Unit", "the work area", but "Ward 4B"
  const NOUN_END = /\b(unit|ward|department|centre|center|clinic|area|office|block|building|wing|floor|room|suite|service|team|hub)$/i;
  const the = n => (/^the\s/i.test(n) ? n : (/^[A-Z0-9&]{2,}$/.test(n) || /^[a-z]/.test(n) || NOUN_END.test(n)) ? `the ${n}` : n);

  /* ---------- turning fixes into a track ---------- */
  function build(D) {
    const lat0 = D.site.lat, lng0 = D.site.lng;
    const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
    const P = (lat, lng) => [(lng - lng0) * kx, (lat - lat0) * ky];
    const fx = D.fixes.map(p => { const [x, y] = P(p[1], p[2]); return { t: p[0], x, y, acc: p[3] || 99, alt: p[4], src: p[5] || '', spd: p[6] }; })
      .filter(f => f.acc <= 60 && f.t >= D.t0 && f.t <= D.t1).sort((a, b) => a.t - b.t);
    // Wi-Fi fixes carry the access point's surveyed altitude, which is steady enough to tell floors apart.
    // Each altitude is snapped to the nearest common level first, so a stray reading doesn't invent a floor.
    const modes = D.floorModes || [];
    const floorOf = alt => {
      let best = null, bd = 2.2;
      for (const m of modes) { const d = Math.abs(m.alt - alt); if (d < bd) { bd = d; best = m; } }
      return best ? best.floor : clamp(Math.round((alt - D.floorBase) / FLOOR_H), 0, 6);
    };
    for (const f of fx) f.floor = f.src === 'W' && f.alt != null && D.floorBase != null ? floorOf(f.alt) : null;
    const stints = D.stints;
    const stintOf = t => stints.findIndex(([a, b]) => t >= a && t <= b);

    // indoor fixes snap to a handful of access points: cluster them into spots
    const inFx = fx.filter(f => stintOf(f.t) >= 0 && f.acc <= (f.src === 'G' ? 25 : 40));
    const spots = [];
    for (const f of [...inFx].sort((a, b) => a.acc - b.acc)) {
      let best = null, bd = Infinity;
      for (const s of spots) {
        if (f.floor != null && s.floor != null && f.floor !== s.floor) continue;
        const d = hyp(s.x - f.x, s.y - f.y); if (d < bd) { bd = d; best = s; }
      }
      const w = 1 / Math.max(f.acc, 6) ** 2;
      if (best && bd <= 11) {
        best.x = (best.x * best.w + f.x * w) / (best.w + w); best.y = (best.y * best.w + f.y * w) / (best.w + w);
        best.w += w; best.n++; if (best.floor == null && f.floor != null) best.floor = f.floor; f.spot = best;
      } else { const s = { x: f.x, y: f.y, w, n: 1, floor: f.floor, acc: f.acc, dwell: 0, live: 0 }; spots.push(s); f.spot = s; }
    }
    for (const s of spots) if (s.floor == null) {
      let best = null, bd = Infinity;
      for (const o of spots) if (o.floor != null) { const d = hyp(o.x - s.x, o.y - s.y); if (d < bd) { bd = d; best = o; } }
      s.floor = best && bd <= 15 ? best.floor : 0;
    }
    // a lone, loose fix is usually noise rather than a trip
    for (const s of spots) {
      if (s.n > 1 || s.acc <= 18) continue;
      const nearest = Math.min(...spots.filter(o => o !== s).map(o => hyp(o.x - s.x, o.y - s.y)), Infinity);
      s.noise = !(nearest > 40 && s.acc <= 30);
    }
    // where most of the day was spent
    const stays = stints.map(() => []);
    for (const f of inFx) {
      if (!f.spot || f.spot.noise) continue;
      const j = stintOf(f.t), L = stays[j], last = L[L.length - 1];
      if (last && last.spot === f.spot) { last.tb = f.t; last.n++; } else L.push({ spot: f.spot, ta: f.t, tb: f.t, n: 1 });
    }
    // Phones hop between nearby access points, including ones on the floor above or below. A short visit that
    // comes straight back, or a short stay on another floor between two on the same floor, is treated as that hop.
    for (const L of stays) {
      for (;;) {
        let pick = -1, pd = Infinity;
        for (let i = 1; i + 1 < L.length; i++) {
          const a = L[i - 1], b = L[i], c = L[i + 1], d = b.tb - b.ta;
          const back = a.spot === c.spot && d < 4 * 60000 && b.n <= 2;
          // a fix or two from an access point in another building is more often a stray reading than a trip
          const outHop = b.spot.out && !a.spot.out && !c.spot.out && d < 10 * 60000 && b.n <= 2;
          const floorHop = a.spot.floor === c.spot.floor && b.spot.floor !== a.spot.floor && d < 7 * 60000 && b.n <= 3;
          // passing a floor on the way up or down (the stairs or lift)
          const transit = ((a.spot.floor < b.spot.floor && b.spot.floor < c.spot.floor) || (a.spot.floor > b.spot.floor && b.spot.floor > c.spot.floor)) && d < 4 * 60000 && b.n <= 2;
          if ((back || floorHop || outHop || transit) && d < pd) { pd = d; pick = i; }
        }
        if (pick < 0) break;
        L.splice(pick, 1);
        const a = L[pick - 1], c = L[pick];
        if (a && c && a.spot === c.spot) { a.tb = c.tb; a.n += c.n; L.splice(pick, 1); }
      }
    }
    let cx = 0, cy = 0, cw = 0;
    for (const L of stays) for (const s of L) { const w = Math.max(60000, s.tb - s.ta); cx += s.spot.x * w; cy += s.spot.y * w; cw += w; }
    const centre = cw ? { x: cx / cw, y: cy / cw } : { x: 0, y: 0 };
    for (const s of spots) s.out = hyp(s.x - centre.x, s.y - centre.y) > 45;
    // floors that only turn up for a moment are folded into the nearest real one
    const fTime = new Map();
    for (const L of stays) for (const st of L) if (!st.spot.out) fTime.set(st.spot.floor, (fTime.get(st.spot.floor) || 0) + Math.max(60000, st.tb - st.ta));
    const realFloors = [...fTime].filter(([, v]) => v >= 8 * 60000).map(([f]) => f).sort((a, b) => a - b);
    if (!realFloors.length) realFloors.push(0);
    for (const sp of spots) {
      if (sp.out) { sp.z = 0; continue; }
      sp.z = realFloors.reduce((b, f) => (Math.abs(f - sp.floor) < Math.abs(b - sp.floor) ? f : b), realFloors[0]);
    }

    // keyframes: where you were at each moment
    const K = [], moves = [];
    const near = f => hyp(f.x - centre.x, f.y - centre.y) <= APPROACH_M;
    const rawKf = f => K.push({ t: f.t, x: f.x, y: f.y, z: 0, raw: true });
    stints.forEach(([a, b], j) => {
      const L = stays[j];
      const from = j === 0 ? D.t0 : stints[j - 1][1];
      for (const f of fx) if (f.t > from && f.t < a && near(f)) rawKf(f);
      const first = L.length ? L[0].spot : { x: centre.x, y: centre.y, floor: 0, z: 0 };
      K.push({ t: a, x: first.x, y: first.y, z: first.z, mode: 'still', spot: L.length ? first : null });
      for (let i = 0; i + 1 < L.length; i++) {
        const A = L[i].spot, B = L[i + 1].spot, gap = L[i + 1].ta - L[i].tb;
        const d = hyp(B.x - A.x, B.y - A.y), fl = A.z !== B.z && !A.out && !B.out;
        const w = Math.min(gap * 0.9, (d / 1.1 + (fl ? 45 : 0) + 15) * 1000);
        const m0 = L[i].tb + (gap - w) / 2, m1 = m0 + w;
        K.push({ t: m0, x: A.x, y: A.y, z: A.z, mode: 'walk', spot: null });
        if (fl) {
          K.push({ t: m0 + w * 0.38, x: lerp(A.x, B.x, 0.45), y: lerp(A.y, B.y, 0.45), z: A.z, mode: 'lift' });
          K.push({ t: m0 + w * 0.62, x: lerp(A.x, B.x, 0.55), y: lerp(A.y, B.y, 0.55), z: B.z, mode: 'walk' });
        }
        K.push({ t: m1, x: B.x, y: B.y, z: B.z, mode: 'still', spot: B });
        moves.push({ m0, m1, d, fl, from: A, to: B });
      }
      const last = L.length ? L[L.length - 1].spot : first;
      K.push({ t: b, x: last.x, y: last.y, z: last.z, raw: true, spot: null, end: true });
    });
    for (const f of fx) if (f.t > stints[stints.length - 1][1] && near(f)) rawKf(f);
    K.sort((p, q) => p.t - q.t);
    for (let i = 0; i < K.length; i++) {
      const k = K[i], n = K[i + 1];
      if (!n) { k.mode = k.mode || 'still'; continue; }
      if (!k.raw) continue;
      const d = hyp(n.x - k.x, n.y - k.y), dt = Math.max(1, (n.t - k.t) / 1000), v = d / dt;
      k.mode = (dt > 1200 && d > 250) ? 'away' : v > 2.2 ? 'wheel' : d < 12 ? 'still' : 'walk';
    }
    if (!K.length) K.push({ t: D.t0, x: 0, y: 0, z: 0, mode: 'still' });

    function posAt(t) {
      if (t <= K[0].t) return { x: K[0].x, y: K[0].y, z: K[0].z, mode: K[0].raw ? 'walk' : K[0].mode, h: 0, spot: K[0].spot, i: 0 };
      let lo = 0, hi = K.length - 1;
      if (t >= K[hi].t) { const k = K[hi]; return { x: k.x, y: k.y, z: k.z, mode: 'end', h: 0, spot: null, i: hi }; }
      while (lo < hi - 1) { const m = (lo + hi) >> 1; if (K[m].t <= t) lo = m; else hi = m; }
      const a = K[lo], b = K[hi], u = (t - a.t) / Math.max(1, b.t - a.t);
      const zu = a.mode === 'lift' ? smooth(u) : smooth(clamp((u - 0.55) / 0.4, 0, 1));
      return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), z: lerp(a.z, b.z, zu), mode: a.mode, h: Math.atan2(b.y - a.y, b.x - a.x), spot: a.mode === 'still' ? a.spot : null, i: lo };
    }

    /* time warp: about DAY seconds for the day, slow for moves, fast for long stays */
    const DAY = D.seconds || 38;
    const S0 = stints[0][0], E1 = stints[stints.length - 1][1];
    const hasIn = K.some(k => k.raw && k.t < S0 && k.mode !== 'still'), hasOut = K.some(k => k.raw && k.t > E1);
    const segs = [{ a: D.t0, b: S0, fixed: hasIn ? 4.2 : 1.2 }];
    const re = D.re;
    stints.forEach(([a, b], j) => {
      const pts = new Set([a, b]);
      const mv = moves.filter(m => m.m0 >= a && m.m1 <= b);
      mv.forEach(m => { pts.add(m.m0); pts.add(m.m1); m.sec = Math.min(2.2, 0.75 + m.d / 70 + (m.fl ? 0.5 : 0)); });
      let hold = null;
      if (re != null && re > a + 120000 && re < b - 120000 && !mv.some(m => re >= m.m0 - 90000 && re <= m.m1 + 90000)) { hold = [re - 90000, re + 90000]; pts.add(hold[0]); pts.add(hold[1]); }
      const P2 = [...pts].sort((x, y) => x - y);
      for (let i = 0; i + 1 < P2.length; i++) {
        const u = P2[i], v = P2[i + 1]; if (v <= u) continue;
        const m = mv.find(q => u >= q.m0 && v <= q.m1);
        if (m) segs.push({ a: u, b: v, fixed: m.sec * (v - u) / (m.m1 - m.m0), move: true });
        else if (hold && u >= hold[0] && v <= hold[1]) segs.push({ a: u, b: v, fixed: 1.1 });
        else segs.push({ a: u, b: v, weight: Math.pow((v - u) / 60000, 0.55) });
      }
      if (j + 1 < stints.length) segs.push({ a: b, b: stints[j + 1][0], fixed: 2.4 });
    });
    segs.push({ a: E1, b: D.t1, fixed: hasOut ? 3.4 : 1.2 });
    let fixed = segs.reduce((s, g) => s + (g.fixed || 0), 0);
    const moveSec = segs.reduce((s, g) => s + (g.move ? g.fixed : 0), 0);
    if (fixed > DAY * 0.72 && moveSec > 0) { const k = Math.max(0.25, (DAY * 0.72 - (fixed - moveSec)) / moveSec); segs.forEach(g => { if (g.move) g.fixed *= k; }); fixed = segs.reduce((s, g) => s + (g.fixed || 0), 0); }
    const wsum = segs.reduce((s, g) => s + (g.weight || 0), 0), rest = Math.max(DAY * 0.2, DAY - fixed);
    const realA = [D.t0], playA = [0];
    for (const g of segs) {
      if (g.b <= g.a) continue;
      const sec = g.fixed != null ? g.fixed : (wsum ? rest * g.weight / wsum : 0);
      realA.push(g.b); playA.push(playA[playA.length - 1] + Math.max(0.0001, sec));
    }
    const total = playA[playA.length - 1];
    const search = (arr, v) => { let lo = 0, hi = arr.length - 1; while (lo < hi - 1) { const m = (lo + hi) >> 1; if (arr[m] <= v) lo = m; else hi = m; } return lo; };
    const warp = p => { if (p <= 0) return realA[0]; if (p >= total) return realA[realA.length - 1]; const i = search(playA, p); return lerp(realA[i], realA[i + 1], (p - playA[i]) / (playA[i + 1] - playA[i])); };
    const unwarp = t => { if (t <= realA[0]) return 0; if (t >= realA[realA.length - 1]) return total; const i = search(realA, t); return lerp(playA[i], playA[i + 1], (t - realA[i]) / (realA[i + 1] - realA[i])); };
    const rate = p => { const i = search(playA, clamp(p, 0, total - 1e-6)); return (realA[i + 1] - realA[i]) / 1000 / (playA[i + 1] - playA[i]); };

    /* the times the form uses: first in and last out of the work area when one is marked, else of the site */
    const work = D.work && D.work.length === stints.length ? D.work.map(w => [w[0], w[1], !!w[2], w[3] == null ? null : w[3]]) : stints.map(([a, b]) => [a, b, false, null]);
    const W0 = work[0][0], W1 = work[work.length - 1][1];
    const zoneXY = D.zone && Array.isArray(D.zone.poly) && D.zone.poly.length >= 3 ? D.zone.poly.map(([la, ln]) => P(la, ln)) : null;
    const zn = D.zone ? the(D.zone.name || 'work area') : '';

    /* moments worth a caption */
    const off = D.off, ev = [];
    const firstIn = K.find(k => k.raw && k.t < S0 && k.mode && k.mode !== 'still');
    if (hasIn) ev.push({ t: D.t0 + 1, text: firstIn && firstIn.mode === 'wheel' ? 'Rolling in' : 'On the way in' });
    const w0 = work[0];
    if (w0[2] && w0[0] - S0 < 15 * 60000) ev.push({ t: w0[0], text: `${hm(w0[0], off)} · into ${zn}` });
    else { ev.push({ t: S0, text: `${hm(S0, off)} · arrived` }); if (w0[2]) ev.push({ t: w0[0], text: `${hm(w0[0], off)} · into ${zn}` }); }
    const edgeOf = t => stints.some(([a, b]) => t >= a && t <= b && (t - a < 12 * 60000 || b - t < 12 * 60000));
    for (const m of moves) {
      const tm = (m.m0 + m.m1) / 2;
      if (m.fl) ev.push({ t: tm, text: `${hm(tm, off)} · ${m.to.z > m.from.z ? 'up' : 'down'} to ${floorName(m.to.z)}` });
      else if (edgeOf(tm)) continue;
      else if (m.to.out && !m.from.out) ev.push({ t: tm, text: `${hm(tm, off)} · out of the building`, spot: m.to, tm });
      else if (!m.to.out && m.from.out) ev.push({ t: tm, text: `${hm(tm, off)} · back inside` });
    }
    stints.forEach(([a, b], j) => { if (j > 0) ev.push({ t: a, text: `${hm(a, off)} · back on site` }); if (j + 1 < stints.length) ev.push({ t: b, text: `${hm(b, off)} · left` }); });
    if (re != null && re > S0 && re < E1) ev.push({ t: re, text: `${hm(re, off)} · rostered finish`, red: true, bell: true });
    const wl = work[work.length - 1], otTxt = D.otMins ? ` · ${dur(D.otMins * 60000)} overtime` : '';
    if (wl[2] && wl[3] != null && wl[1] - wl[3] >= 3 * 60000) {
      // left the unit, then elsewhere on site: that still counts, so the day ends at the site's door
      ev.push({ t: wl[3], text: `${hm(wl[3], off)} · left ${zn}` });
      ev.push({ t: wl[1], text: `${hm(wl[1], off)} · left${otTxt}`, red: !!D.otMins });
    } else if (wl[2]) ev.push({ t: wl[1], text: `${hm(wl[1], off)} · left ${zn}${otTxt}`, red: !!D.otMins });
    else ev.push({ t: E1, text: `${hm(E1, off)} · left${otTxt}`, red: !!D.otMins });
    if (wl[1] < E1 - 15 * 60000) ev.push({ t: E1, text: `${hm(E1, off)} · off site` });
    ev.sort((p, q) => p.t - q.t);
    ev.forEach(e => { e.p = unwarp(e.t); });

    // per-floor time, from the stays
    const floorTime = new Map(); let outTime = 0;
    for (let i = 0; i + 1 < K.length; i++) {
      const k = K[i]; if (k.mode !== 'still' || !k.spot) continue;
      const d = K[i + 1].t - k.t; if (k.spot.out) outTime += d; else floorTime.set(k.spot.z, (floorTime.get(k.spot.z) || 0) + d);
    }
    const maxFloor = Math.max(0, ...realFloors);
    // time actually spent inside the work area
    let zoneTime = 0;
    if (zoneXY) for (let i = 0; i + 1 < K.length; i++) { const k = K[i]; if (k.mode === 'still' && k.spot && !k.spot.out && inside([k.spot.x, k.spot.y], zoneXY)) zoneTime += K[i + 1].t - k.t; }
    const otSoFar = t => {
      let m = 0;
      for (const [a, b] of work) {
        if (re != null) m += Math.max(0, Math.min(b, t) - Math.max(a, re));
        if (D.countEarly && D.rs != null) m += Math.max(0, Math.min(b, t, D.rs) - a);
      }
      return m;
    };
    return { P, fx, spots: spots.filter(s => !s.noise), stays, centre, K, moves, posAt, warp, unwarp, rate, total, ev, floorTime, outTime,
      floors: maxFloor + 1, hasFloors: D.floorBase != null && maxFloor > 0, otSoFar, S0, E1, edgeOf, work, W0, W1, zoneXY, zoneTime, zn };
  }

  /* ---------- the map of the area, from OpenStreetMap ---------- */
  async function fetchOSM(lat, lng) {
    const q = `[out:json][timeout:25];(way["building"](around:420,${lat},${lng});relation["building"](around:420,${lat},${lng});` +
      `way["highway"](around:480,${lat},${lng});way["natural"~"^(coastline|water|beach|wetland|wood|scrub)$"](around:900,${lat},${lng});` +
      `relation["natural"="water"](around:900,${lat},${lng});way["leisure"~"^(park|pitch|garden|playground)$"](around:480,${lat},${lng});` +
      `way["landuse"~"^(grass|recreation_ground)$"](around:480,${lat},${lng});way["amenity"="parking"](around:420,${lat},${lng});` +
      `way["amenity"~"^(hospital|clinic|university|college|school)$"](around:300,${lat},${lng});relation["amenity"~"^(hospital|clinic|university|college|school)$"](around:300,${lat},${lng}););out geom qt;`;
    let lastErr;
    for (const url of OVERPASS) {
      const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 20000);
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctl.signal });
        clearTimeout(timer);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const j = await res.json();
        if (!j || !Array.isArray(j.elements)) throw new Error('bad reply');
        return slimOSM(j.elements);
      } catch (e) { clearTimeout(timer); lastErr = e; }
    }
    throw lastErr || new Error('no map');
  }
  // keep only what gets drawn, as [lat, lng] lists
  // a multipolygon's outline can come in several pieces: join them end to end into rings
  function rings(parts) {
    const same = (a, b) => a[0] === b[0] && a[1] === b[1], out = [], left = parts.filter(p => p.length > 1).map(p => p.slice());
    while (left.length) {
      let ring = left.shift(), grew = true;
      while (!same(ring[0], ring[ring.length - 1]) && grew) {
        grew = false;
        for (let i = 0; i < left.length; i++) {
          const q = left[i], end = ring[ring.length - 1];
          if (same(q[0], end)) ring = ring.concat(q.slice(1));
          else if (same(q[q.length - 1], end)) ring = ring.concat(q.slice(0, -1).reverse());
          else continue;
          left.splice(i, 1); grew = true; break;
        }
      }
      out.push(ring);
    }
    return out;
  }
  function slimOSM(els) {
    const out = { b: [], r: [], w: [], c: [], g: [], s: [], a: [] };
    const pts = geom => (geom || []).filter(Boolean).map(p => [+p.lat.toFixed(6), +p.lon.toFixed(6)]);
    for (const e of els) {
      const t = e.tags || {};
      const lines = e.type === 'way' ? [pts(e.geometry)] : rings((e.members || []).filter(m => m.type === 'way' && m.role !== 'inner').map(m => pts(m.geometry)));
      for (const L of lines) {
        if (L.length < 2) continue;
        if (/^(hospital|clinic|university|college|school)$/.test(t.amenity || '') && !t.building) { if (t.name) out.a.push({ p: L, n: t.name }); }
        else if (t.building && t.building !== 'no') out.b.push({ p: L, n: t.name || '', l: +t['building:levels'] || 0 });
        else if (t.highway) {
          const h = t.highway; if (/^(proposed|construction|corridor|elevator|platform|bus_stop|raceway|abandoned)$/.test(h)) continue;
          const kind = /^(motorway|trunk|primary|secondary)/.test(h) ? 3 : /^(tertiary|residential|unclassified|living_street)/.test(h) ? 2 : h === 'service' ? 1 : 0;
          out.r.push({ p: L, k: kind, n: kind ? (t.name || '') : '' });
        } else if (t.natural === 'coastline') out.c.push({ p: L });
        else if (t.natural === 'water' || t.natural === 'wetland') out.w.push({ p: L, n: t.name || '' });
        else if (t.natural === 'beach') out.s.push({ p: L });
        else out.g.push({ p: L, n: (t.leisure === 'park' && t.name) || '' });
      }
    }
    return out;
  }

  /* ---------- buildings OpenStreetMap only has as part of a whole campus ----------
     Outside walls only, traced from aerial imagery (Esri World Imagery, checked against the Queensland
     Government's 2021 aerial photos, which show the lot still empty). What anyone can see from above: no interiors. */
  const KNOWN_BUILDINGS = [
    { n: 'Jugarrbaajing · Mental Health Unit', l: 4, p: [[-16.913442, 145.768704], [-16.913359, 145.768803], [-16.913331, 145.7688], [-16.913332, 145.768831], [-16.913383, 145.768845], [-16.913396, 145.768944], [-16.913377, 145.768966], [-16.913398, 145.769006], [-16.913395, 145.769031], [-16.91338, 145.769101], [-16.913308, 145.769105], [-16.913263, 145.769107], [-16.913258, 145.769243], [-16.913243, 145.769286], [-16.913243, 145.76933], [-16.913226, 145.769411], [-16.913213, 145.769515], [-16.913203, 145.769536], [-16.913205, 145.76958], [-16.913246, 145.769601], [-16.913279, 145.769578], [-16.913319, 145.769545], [-16.913378, 145.769489], [-16.913396, 145.769432], [-16.913431, 145.76937], [-16.913473, 145.76932], [-16.913511, 145.769269], [-16.913546, 145.769238], [-16.91357, 145.769201], [-16.913634, 145.769119], [-16.913609, 145.769081], [-16.913636, 145.769071], [-16.913666, 145.769064], [-16.913675, 145.769001], [-16.91369, 145.768985], [-16.913681, 145.768905], [-16.913666, 145.768898], [-16.913652, 145.768859], [-16.913632, 145.768842], [-16.913592, 145.768853], [-16.913577, 145.768838], [-16.913594, 145.768806], [-16.913539, 145.768757], [-16.913521, 145.768732], [-16.913488, 145.76875], [-16.913463, 145.768737], [-16.913453, 145.768712]] }
  ];

  /* ---------- small storage helpers (private browsing can refuse storage) ---------- */
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage refused: fine, it just isn't remembered */ } };

  /* ---------- sound, made from noise and sine waves: no audio files ---------- */
  const Sound = (() => {
    let ac = null, out = null, dest = null, noise = null;
    const last = {}, count = {};
    function ensure() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
        try {
          ac = new AC();
          // everything goes through a gentle compressor, then a little make-up gain, so phone speakers carry it
          const comp = ac.createDynamicsCompressor(); comp.threshold.value = -18; comp.knee.value = 10; comp.ratio.value = 5;
          const lift = ac.createGain(); lift.gain.value = 1.3;
          out = ac.createGain(); out.gain.value = 1.5; out.connect(comp); comp.connect(lift); lift.connect(ac.destination);
          if (ac.createMediaStreamDestination) { dest = ac.createMediaStreamDestination(); lift.connect(dest); }
          const n = Math.floor(ac.sampleRate * 2), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
          for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
          noise = buf;
        } catch (e) { ac = null; return null; }
      }
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      return ac;
    }
    // each kind of sound has a minimum gap, so a burst of footprints is a patter rather than a roar
    const due = (k, ms) => { const t = performance.now(); if (last[k] && t - last[k] < ms) return false; last[k] = t; count[k] = (count[k] || 0) + 1; return true; };
    const ready = () => !!(ac && noise && ac.state !== 'closed');
    function hiss(o) {
      const { f = 1000, q = 1, type = 'bandpass', g = 0.05, a = 0.003, d = 0.06, pan = 0, at = 0, to = null } = o;
      const t0 = ac.currentTime + at + 0.005, src = ac.createBufferSource(); src.buffer = noise;
      const flt = ac.createBiquadFilter(); flt.type = type; flt.Q.value = q; flt.frequency.setValueAtTime(f, t0);
      if (to) flt.frequency.exponentialRampToValueAtTime(to, t0 + a + d);
      const env = ac.createGain(); env.gain.setValueAtTime(0.0001, t0); env.gain.exponentialRampToValueAtTime(g, t0 + a); env.gain.exponentialRampToValueAtTime(0.0001, t0 + a + d);
      src.connect(flt); flt.connect(env);
      let node = env;
      if (pan && ac.createStereoPanner) { const pn = ac.createStereoPanner(); pn.pan.value = pan; env.connect(pn); node = pn; }
      node.connect(out);
      src.start(t0, Math.random() * 1.6); src.stop(t0 + a + d + 0.05);
    }
    function ring(parts, o = {}) {
      const { g = 0.05, at = 0, type = 'sine' } = o, t0 = ac.currentTime + at + 0.005;
      for (const [f, amp, dec] of parts) {
        const osc = ac.createOscillator(); osc.type = type; osc.frequency.value = f;
        const env = ac.createGain(); env.gain.setValueAtTime(0.0001, t0); env.gain.exponentialRampToValueAtTime(g * amp, t0 + 0.006); env.gain.exponentialRampToValueAtTime(0.0001, t0 + dec);
        osc.connect(env); env.connect(out); osc.start(t0); osc.stop(t0 + dec + 0.05);
      }
    }
    const R = Math.random;
    return {
      ensure, count, state: () => (ac ? ac.state : 'none'),
      stream: () => (dest ? dest.stream : null),
      // a footprint landing on paper
      pat(side) { if (!ready() || !due('pat', 75)) return; hiss({ type: 'bandpass', f: 900 + R() * 500, q: 1.1, g: 0.2, a: 0.002, d: 0.045 + R() * 0.02, pan: side * 0.3 }); },
      // the quill writing a letter
      scratch() { if (!ready() || !due('scratch', 38)) return; hiss({ type: 'bandpass', f: 2800 + R() * 2400, q: 2.2, g: 0.05 + R() * 0.025, a: 0.002, d: 0.02 + R() * 0.035 }); },
      // stairs or lift: two soft notes, rising or falling
      chime(up) { if (!ready() || !due('chime', 400)) return; const [a, b] = up ? [659.3, 987.8] : [987.8, 659.3]; ring([[a, 1, 0.9], [a * 2, 0.25, 0.5]], { g: 0.05 }); ring([[b, 1, 1.1], [b * 2, 0.2, 0.6]], { g: 0.05, at: 0.14 }); },
      // rostered finish: a slow, low bell
      bell() { if (!ready() || !due('bell', 1500)) return; const f = 174.6; ring([[f, 1, 3.6], [f * 2, 0.55, 2.6], [f * 2.4, 0.4, 2.0], [f * 3, 0.28, 1.6], [f * 4.2, 0.18, 1.1], [f * 5.4, 0.1, 0.8]], { g: 0.085 }); hiss({ type: 'bandpass', f: 1800, q: 1.2, g: 0.04, a: 0.001, d: 0.05 }); },
      // wheels on the street
      whoosh() { if (!ready() || !due('whoosh', 900)) return; hiss({ type: 'bandpass', f: 280, to: 1300, q: 0.9, g: 0.05, a: 0.22, d: 0.7 }); },
      // a page turning
      rustle() { if (!ready() || !due('rustle', 500)) return; for (let i = 0; i < 7; i++) hiss({ type: 'bandpass', f: 2200 + R() * 2600, q: 0.7, g: 0.025 + R() * 0.035, a: 0.004, d: 0.05 + R() * 0.07, at: i * 0.055 + R() * 0.03, pan: (R() - 0.5) * 0.6 }); },
      // the summary card landing like a stamp
      stamp() { if (!ready() || !due('stamp', 800)) return; hiss({ type: 'lowpass', f: 260, q: 0.9, g: 0.3, a: 0.002, d: 0.14 }); ring([[92, 1, 0.3]], { g: 0.12 }); },
      // the oath accepted
      spark() { if (!ready() || !due('spark', 800)) return; [1046.5, 1318.5, 1568, 2093].forEach((f, i) => ring([[f, 1, 0.7]], { g: 0.03, at: i * 0.07 })); }
    };
  })();

  const SPEAKER = '<path d="M4 9h3l5-4v14l-5-4H4z" fill="currentColor" stroke="none"/>';
  const iconSound = on => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">${SPEAKER}${on ? '<path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>' : '<path d="M16 9.5l5 5M21 9.5l-5 5"/>'}</svg>`;
  const ICON_TILT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8.5" y="3.5" width="7" height="17" rx="2" transform="rotate(-20 12 12)"/><path d="M3.5 14.5a9 9 0 0 0 3.5 5M20.5 9.5a9 9 0 0 0-3.5-5"/></svg>';

  /* ---------- drawing helpers ---------- */
  // hand-drawn wobble: subdivide, then nudge each point sideways with smooth noise
  function wobble(pts, seed, amp = 0.45, step = 3) {
    const R = rng(seed), ph = [R() * 6.3, R() * 6.3, R() * 6.3], out = [];
    let s = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], L = hyp(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(L / step));
      const nx = -(y1 - y0) / (L || 1), ny = (x1 - x0) / (L || 1);
      for (let k = 0; k < n; k++) {
        const u = k / n, d = amp * (Math.sin(s * 0.21 + ph[0]) * 0.6 + Math.sin(s * 0.53 + ph[1]) * 0.3 + Math.sin(s * 1.7 + ph[2]) * 0.1);
        out.push([lerp(x0, x1, u) + nx * d, lerp(y0, y1, u) + ny * d]); s += L / n;
      }
    }
    out.push(pts[pts.length - 1].slice());
    return out;
  }
  const area = p => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] + p[i][0]) * (p[j][1] - p[i][1]); return Math.abs(a / 2); };
  function inside(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi) c = !c;
    }
    return c;
  }
  function edgeDist(pt, poly) {
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [x0, y0] = poly[j], [x1, y1] = poly[i], dx = x1 - x0, dy = y1 - y0, L = dx * dx + dy * dy || 1;
      const u = clamp(((pt[0] - x0) * dx + (pt[1] - y0) * dy) / L, 0, 1);
      best = Math.min(best, hyp(pt[0] - x0 - u * dx, pt[1] - y0 - u * dy));
    }
    return best;
  }
  function clipRect(poly, x0, y0, x1, y1) {
    let out = poly.slice();
    if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
    const sides = [
      [q => q[0] >= x0, (a, b) => [x0, a[1] + (b[1] - a[1]) * (x0 - a[0]) / (b[0] - a[0])]],
      [q => q[0] <= x1, (a, b) => [x1, a[1] + (b[1] - a[1]) * (x1 - a[0]) / (b[0] - a[0])]],
      [q => q[1] >= y0, (a, b) => [a[0] + (b[0] - a[0]) * (y0 - a[1]) / (b[1] - a[1]), y0]],
      [q => q[1] <= y1, (a, b) => [a[0] + (b[0] - a[0]) * (y1 - a[1]) / (b[1] - a[1]), y1]]];
    for (const [ins, cut] of sides) {
      const inp = out; out = [];
      for (let i = 0; i < inp.length; i++) {
        const cur = inp[i], prev = inp[(i + inp.length - 1) % inp.length];
        if (ins(cur)) { if (!ins(prev)) out.push(cut(prev, cur)); out.push(cur); } else if (ins(prev)) out.push(cut(prev, cur));
      }
      if (!out.length) break;
    }
    return out;
  }
  function hull(points) {
    const p = points.map(q => q.slice()).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (p.length < 3) return p;
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  // principal axis of a shape, so the long side of the building lies across the screen
  function axisAngle(poly) {
    let mx = 0, my = 0; for (const [x, y] of poly) { mx += x; my += y; } mx /= poly.length; my /= poly.length;
    let a = 0, b = 0, c = 0; for (const [x, y] of poly) { a += (x - mx) ** 2; b += (x - mx) * (y - my); c += (y - my) ** 2; }
    return 0.5 * Math.atan2(2 * b, a - c);
  }

  function parchment(w, h, dpr) {
    const cv = document.createElement('canvas'); cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const R = rng(7);
    let grd = g.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.1, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    grd.addColorStop(0, '#f1e5c8'); grd.addColorStop(0.6, '#e7d6b0'); grd.addColorStop(1, '#c9ae7c');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9; i++) {
      const x = R() * w, y = R() * h, r = 40 + R() * 160;
      grd = g.createRadialGradient(x, y, 0, x, y, r); grd.addColorStop(0, `rgba(140,100,50,${0.04 + R() * 0.05})`); grd.addColorStop(1, 'rgba(140,100,50,0)');
      g.fillStyle = grd; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const n = document.createElement('canvas'); n.width = n.height = 160; const ng = n.getContext('2d'), id = ng.createImageData(160, 160);
    for (let i = 0; i < id.data.length; i += 4) { const v = R(); id.data[i] = 90; id.data[i + 1] = 60; id.data[i + 2] = 30; id.data[i + 3] = v < 0.5 ? v * 34 : 0; }
    ng.putImageData(id, 0, 0); g.fillStyle = g.createPattern(n, 'repeat'); g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(120,85,45,0.10)'; g.lineWidth = 1.2;
    for (const fx of [0.34, 0.67]) { g.beginPath(); g.moveTo(w * fx + R() * 4, 0); g.lineTo(w * fx + R() * 4, h); g.stroke(); }
    g.beginPath(); g.moveTo(0, h * 0.5); g.lineTo(w, h * 0.5 + R() * 4); g.stroke();
    grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, 'rgba(90,60,25,0.22)'); grd.addColorStop(0.08, 'rgba(90,60,25,0)'); grd.addColorStop(0.92, 'rgba(90,60,25,0)'); grd.addColorStop(1, 'rgba(90,60,25,0.25)');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    return cv;
  }

  let cssDone = false;
  function addCSS() {
    if (cssDone) return; cssDone = true;
    const s = document.createElement('style');
    s.textContent = `
.dm { position: fixed; inset: 0; z-index: 60; background: #e7d6b0; touch-action: none; -webkit-user-select: none; user-select: none; overscroll-behavior: contain; }
.dm canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.dm button { font: 600 15px/1 system-ui, sans-serif; border-radius: 999px; border: 1.5px solid rgba(52,36,20,.55); background: rgba(246,236,212,.92); color: #34240f; min-height: 44px; padding: 0 16px; cursor: pointer; }
.dm button.primary { background: #34240f !important; color: #f4e8cc !important; border-color: #34240f !important; }
.dm .dm-x { position: absolute; top: calc(10px + env(safe-area-inset-top)); left: 10px; width: 44px; padding: 0; font-size: 20px; }
.dm .dm-bar { position: absolute; left: 0; right: 0; bottom: 0; padding: 10px 14px calc(12px + env(safe-area-inset-bottom)); display: flex; align-items: center; gap: 12px; }
.dm .dm-bar input[type=range] { flex: 1; accent-color: #8f2a1b; height: 32px; }
.dm .dm-play { width: 48px; padding: 0; font-size: 17px; }
.dm .dm-card { position: absolute; left: 50%; top: 50%; transform: translate(-50%,-50%); width: min(88vw, 360px); background: rgba(246,236,212,.97); border: 1.5px solid rgba(52,36,20,.5); border-radius: 14px; padding: 18px; color: #34240f; font: 15px/1.45 system-ui, sans-serif; box-shadow: 0 10px 40px rgba(60,40,10,.25); }
.dm .dm-card h3 { margin: 0 0 6px; font: italic 22px/1.2 ${FONT}; }
.dm .dm-card p { margin: 0 0 14px; }
.dm .dm-card .row { display: flex; gap: 10px; flex-wrap: wrap; }
.dm .dm-end { position: absolute; left: 0; right: 0; bottom: calc(76px + env(safe-area-inset-bottom)); display: flex; justify-content: center; gap: 10px; flex-wrap: wrap; padding: 0 14px; }
.dm .dm-note { position: absolute; left: 0; right: 0; bottom: calc(132px + env(safe-area-inset-bottom)); text-align: center; font: 13px/1.3 system-ui, sans-serif; color: rgba(52,36,20,.8); padding: 0 20px; }
.dm .dm-icon { width: 44px; padding: 0; display: inline-flex; align-items: center; justify-content: center; flex: none; }
.dm .dm-icon svg { width: 22px; height: 22px; }
.dm .dm-icon[aria-pressed="true"] { background: #34240f; color: #f4e8cc; border-color: #34240f; }
.dm .dm-gate { position: absolute; left: 0; right: 0; bottom: calc(86px + env(safe-area-inset-bottom)); display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 0 20px; text-align: center; }
.dm .dm-gate p { margin: 0; font: italic 17px/1.35 ${FONT}; color: rgba(52,36,20,.8); max-width: 34em; }
.dm .dm-gate .row { display: flex; gap: 10px; flex-wrap: wrap; justify-content: center; }
.dm .dm-mic, .dm .dm-open { min-height: 50px; padding: 0 22px; font-size: 16px; }
.dm .dm-mic.listening { animation: dmPulse 1.3s ease-in-out infinite; }
@keyframes dmPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(143,42,27,.45); } 60% { box-shadow: 0 0 0 12px rgba(143,42,27,0); } }
.dm.gated .dm-play, .dm.gated .dm-bar input { visibility: hidden; }
.dm.draining .dm-bar, .dm.draining .dm-end, .dm.draining .dm-x, .dm.draining .dm-note, .dm.draining .dm-gate { opacity: 0; transition: opacity .2s; pointer-events: none; }
@media (prefers-reduced-motion: reduce) { .dm .dm-mic.listening { animation: none; outline: 3px solid rgba(143,42,27,.6); } }
.dm input[type=text] { -webkit-user-select: text; user-select: text; }
.dm button:disabled { opacity: .45; cursor: default; }
.dm.zone .dm-bar, .dm.zone .dm-end, .dm.zone .dm-gate { display: none !important; }
.dm .dm-zone { position: absolute; left: 0; right: 0; bottom: 0; padding: 14px 16px calc(14px + env(safe-area-inset-bottom)); background: rgba(246,236,212,.97); border-top: 1.5px solid rgba(52,36,20,.3); display: flex; flex-direction: column; gap: 10px; font: 15px/1.4 system-ui, sans-serif; color: #34240f; }
.dm .dm-zone > * { max-width: 560px; width: 100%; margin: 0 auto; }
.dm .dm-ztip { margin: 0; font-size: 14px; }
.dm .dm-zname { display: flex; align-items: center; gap: 10px; font-weight: 600; }
.dm .dm-zname input { flex: 1; min-width: 0; min-height: 44px; border-radius: 10px; border: 1.5px solid rgba(52,36,20,.45); background: #fffaf0; padding: 0 12px; font: 16px system-ui, sans-serif; color: #34240f; }
.dm .dm-zone .row { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; }
.dm.draining .dm-zone { opacity: 0; transition: opacity .2s; pointer-events: none; }
.dm [hidden] { display: none !important; }`;
    document.head.appendChild(s);
    if (!document.querySelector('link[data-dm-font]')) {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.dataset.dmFont = '1';
      l.href = 'https://fonts.googleapis.com/css2?family=IM+Fell+English:ital@0;1&display=swap';
      document.head.appendChild(l);
    }
  }

  /* ---------- the player ---------- */
  function open(D, opts = {}) {
    addCSS();
    const T = build(D);
    const root = document.createElement('div'); root.className = 'dm'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-label', `Replay of ${D.title}`);
    root.innerHTML = `<canvas aria-hidden="true"></canvas>
      <button class="dm-x" type="button" aria-label="Close the replay">✕</button>
      <div class="dm-note" hidden></div>
      <div class="dm-end" hidden><button type="button" class="dm-replay">↺ Replay</button><button type="button" class="dm-save">Save video</button><button type="button" class="primary dm-done"></button></div>
      <div class="dm-gate" hidden><div class="row"><button type="button" class="primary dm-mic" hidden></button><button type="button" class="dm-open">Open the map</button></div><p class="dm-hint" aria-live="polite"></p></div>
      <div class="dm-bar"><button class="dm-play" type="button" aria-label="Pause">❚❚</button><input type="range" min="0" max="1000" value="0" aria-label="Replay position"><button class="dm-icon dm-snd" type="button" aria-pressed="false" aria-label="Sound"></button><button class="dm-icon dm-tilt" type="button" aria-pressed="false" aria-label="Tilt the phone to look around" hidden>${ICON_TILT}</button></div>
      <div class="dm-card" hidden></div>
      <div class="dm-zone" hidden><p class="dm-ztip" aria-live="polite"></p><label class="dm-zname">Name <input type="text" maxlength="28" placeholder="e.g. MHU" autocomplete="off" spellcheck="false"></label><div class="row"><button type="button" class="dm-zclear" hidden>Remove</button><button type="button" class="dm-zredo" hidden>Redraw</button><button type="button" class="primary dm-zsave" disabled>Save</button></div></div>`;
    root.querySelector('.dm-done').textContent = opts.doneText || 'Done';
    document.body.appendChild(root);
    const cv = root.querySelector('canvas'), ctx = cv.getContext('2d');
    const $ = s => root.querySelector(s);
    const TOTAL = INTRO + T.total + OUTRO;
    let W = 0, H = 0, dpr = 1, paper = null;
    let playing = false, p = 0, raf = 0, last = 0, closed = false, recorder = null;
    let endH = 44;                // height of the row of buttons at the end, measured on resize
    let geo = null;               // map geometry in metres
    let bld = null;               // the work building (polygon in metres), real or guessed
    const NAME = (D.name || 'You').trim();
    const reduceMotion = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
    // sound: off unless switched on (it remembers); "live" is true only while playing forward, never while seeking
    let soundOn = lsGet('tos.sound') === 'on', live = false, lastCap = null, lastCapN = 0, lastIntroN = 0, sndShown = null;
    // the oath at the start, and the ink draining away at the end
    let gated = false, drainAt = 0, afterClose = null, speech = null, listenTimer = 0;
    const OATH = D.otMins ? 'I solemnly swear I was working late' : 'I solemnly swear I was at work', OATH_W = OATH.split(' ');
    const oath = { inked: 0, done: false };
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    // looking around: the phone's tilt (dev) plus a finger or mouse drag, eased into look
    const look = { yaw: 0, pitch: 0 }, dev = { yaw: 0, pitch: 0 }, drag = { on: false, id: null, x: 0, y: 0, yaw: 0, pitch: 0, y0: 0, p0: 0, moved: false };
    let tiltOn = false, tiltBase = null;
    // marking the work area: a flat plan of the building with every ink pool from the day, and a loop drawn round the unit
    const zoneMode = opts.mode === 'zone';
    const toXY = L => L.map(([la, ln]) => T.P(la, ln));
    const zEdit = { poly: zoneMode && opts.zone && opts.zone.poly ? toXY(opts.zone.poly) : null, stroke: null, id: null, panelH: 0 };
    let zoneW = null;   // the saved work area, wobbled, for drawing on every floor of the replay
    const spotTime = new Map();
    for (let i = 0; i + 1 < T.K.length; i++) { const k = T.K[i]; if (k.mode === 'still' && k.spot) spotTime.set(k.spot, (spotTime.get(k.spot) || 0) + T.K[i + 1].t - k.t); }

    function resize() {
      W = root.clientWidth; H = root.clientHeight; dpr = Math.min(2.5, window.devicePixelRatio || 1);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      paper = parchment(W, H, dpr); fitCache = null;
      const e = $('.dm-end'), was = e.hidden; e.style.visibility = 'hidden'; e.hidden = false; endH = e.offsetHeight || 44; e.hidden = was; e.style.visibility = '';
      if (zoneMode) zEdit.panelH = $('.dm-zone').offsetHeight || 170;
      seek(p, true); draw();
    }

    /* geometry of the area, in metres from work */
    function setGeo(osm) {
      const toM = L => L.map(([la, ln]) => T.P(la, ln));
      let seed = 11;
      const g = { b: [], r: [], w: [], c: [], g: [], s: [], a: [] };
      if (osm) {
        for (const b of osm.b) { const p = toM(b.p); if (p.length > 2) g.b.push({ p, wob: wobble(p, seed++, 0.35, 2.5), n: b.n, l: b.l, a: area(p) }); }
        for (const r of osm.r) { const p = toM(r.p); g.r.push({ p: wobble(p, seed++, 0.6, 4), k: r.k, n: r.n, len: p.reduce((s, q, i) => s + (i ? hyp(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0), 0) }); }
        for (const w of osm.w) g.w.push({ p: wobble(toM(w.p), seed++, 0.8, 5), n: w.n });
        for (const c of osm.c) g.c.push({ p: wobble(toM(c.p), seed++, 0.8, 5) });
        for (const x of osm.g) g.g.push({ p: wobble(toM(x.p), seed++, 0.5, 4), n: x.n });
        for (const x of osm.s) g.s.push({ p: wobble(toM(x.p), seed++, 0.5, 4) });
        for (const x of osm.a || []) g.a.push({ p: toM(x.p), n: x.n, a: area(toM(x.p)) });
      }
      // traced buildings nearby (these work even without the OpenStreetMap request)
      for (const k of KNOWN_BUILDINGS) {
        const p = toM(k.p); if (Math.min(...p.map(([x, y]) => hyp(x - T.centre.x, y - T.centre.y))) > 600) continue;
        g.b.push({ p, wob: wobble(p.concat([p[0]]), seed++, 0.3, 2.5), n: k.n, l: k.l, a: area(p), known: true });
      }
      geo = g;
      // the work building: the smallest one around where the day was spent
      const c = [T.centre.x, T.centre.y];
      bld = null;
      let best = null;
      for (const b of g.b) if (b.known && (inside(c, b.p) || edgeDist(c, b.p) < 12) && (!best || b.a < best.a)) best = b;
      if (!best) for (const b of g.b) if (inside(c, b.p) && (!best || b.a < best.a)) best = b;
      if (!best) { let bd = 30; for (const b of g.b) { const d = edgeDist(c, b.p); if (d < bd) { bd = d; best = b; } } }
      // the named site you were on (a hospital campus, say), for the title and captions
      let site = null; for (const a of g.a) if (inside(c, a.p) && (!site || a.a < site.a)) site = a;
      g.siteName = site ? site.n : '';
      const inPts = T.spots.filter(s => !s.out).map(s => [s.x, s.y]);
      if (best) {
        // A whole hospital is often drawn as one huge outline. Then keep just the part around where you were.
        const ang = axisAngle(best.p), ca = Math.cos(-ang), sa = Math.sin(-ang);
        const rot = ([x, y]) => [x * ca - y * sa, x * sa + y * ca], unrot = ([x, y]) => [x * ca + y * sa, -x * sa + y * ca];
        const bp = best.p.map(rot), sp = (inPts.length ? inPts : [c]).map(rot);
        const bx = [Math.min(...bp.map(q => q[0])), Math.max(...bp.map(q => q[0]))], by = [Math.min(...bp.map(q => q[1])), Math.max(...bp.map(q => q[1]))];
        const sx = [Math.min(...sp.map(q => q[0])), Math.max(...sp.map(q => q[0]))], sy = [Math.min(...sp.map(q => q[1])), Math.max(...sp.map(q => q[1]))];
        const spotSize = Math.max(sx[1] - sx[0], sy[1] - sy[0]);
        if (Math.max(bx[1] - bx[0], by[1] - by[0]) > Math.max(120, spotSize * 2.5 + 60)) {
          const mx = (sx[0] + sx[1]) / 2, my = (sy[0] + sy[1]) / 2, hx = Math.max(30, (sx[1] - sx[0]) / 2 + 24), hy = Math.max(22, (sy[1] - sy[0]) / 2 + 20);
          const box = [mx - hx, my - hy, mx + hx, my + hy];
          const cut = clipRect(bp, ...box);
          if (cut.length >= 3 && area(cut) > 300) {
            const onEdge = (q, r) => (Math.abs(q[0] - box[0]) < 0.6 && Math.abs(r[0] - box[0]) < 0.6) || (Math.abs(q[0] - box[2]) < 0.6 && Math.abs(r[0] - box[2]) < 0.6) ||
              (Math.abs(q[1] - box[1]) < 0.6 && Math.abs(r[1] - box[1]) < 0.6) || (Math.abs(q[1] - box[3]) < 0.6 && Math.abs(r[1] - box[3]) < 0.6);
            const P2 = cut.map(unrot), edges = cut.map((q, i) => onEdge(q, cut[(i + 1) % cut.length]));
            bld = { p: P2, wob: wobble(P2.concat([P2[0]]), 77, 0.35, 2.5), name: best.n, guessed: false, src: null, part: true, cut: edges };
          }
        }
        if (!bld) bld = { p: best.p, wob: best.wob, name: best.n, guessed: false, src: best };
      }
      if (!bld) {
        const pts = inPts.slice();
        if (!pts.length) pts.push(c);
        let H2 = hull(pts.flatMap(([x, y]) => [[x - 14, y - 12], [x + 14, y - 12], [x + 14, y + 12], [x - 14, y + 12]]));
        if (H2.length < 3) H2 = [[c[0] - 25, c[1] - 18], [c[0] + 25, c[1] - 18], [c[0] + 25, c[1] + 18], [c[0] - 25, c[1] + 18]];
        bld = { p: H2, wob: wobble(H2.concat([H2[0]]), 99, 0.4, 2.5), name: '', guessed: true };
      }
      if (bld.wob.length && (bld.wob[0][0] !== bld.wob[bld.wob.length - 1][0])) bld.wob.push(bld.wob[0].slice());
      const ang = axisAngle(bld.p);
      bld.rot = -ang + 0.32;
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
      const c2 = Math.cos(bld.rot), s2 = Math.sin(bld.rot);
      for (const [x, y] of bld.p) { const rx = x * c2 - y * s2, ry = x * s2 + y * c2; minx = Math.min(minx, rx); maxx = Math.max(maxx, rx); miny = Math.min(miny, ry); maxy = Math.max(maxy, ry); }
      for (const s of T.spots) if (!s.out && (!best || inside([s.x, s.y], bld.p) || edgeDist([s.x, s.y], bld.p) < 12)) { const rx = s.x * c2 - s.y * s2, ry = s.x * s2 + s.y * c2; minx = Math.min(minx, rx - 6); maxx = Math.max(maxx, rx + 6); miny = Math.min(miny, ry - 6); maxy = Math.max(maxy, ry + 6); }
      bld.w = maxx - minx; bld.d = maxy - miny;
      const mx = (minx + maxx) / 2, my = (miny + maxy) / 2;
      bld.cx = mx * c2 + my * s2; bld.cy = -mx * s2 + my * c2;   // centre, rotated back
      bld.r = Math.max(bld.w, bld.d) / 2;
      for (const e of T.ev) {
        if (!e.spot) continue;
        const q = [e.spot.x, e.spot.y];
        let nb = null; for (const b of g.b) if (b !== best && b.n && (inside(q, b.p) || edgeDist(q, b.p) < 10)) { nb = b; break; }
        e.text = `${hm(e.tm, D.off)} · ${nb ? `over to ${nb.n}` : bld.part && site && inside(q, site.p) ? `elsewhere in ${site.n}` : 'out of the building'}`;
      }
      fitCache = null;
    }

    /* camera */
    const NF = Math.max(1, T.floors);
    const cam = { x: 0, y: 0, s: 1, tilt: 0, rot: 0 };
    let fitCache = null;
    let outroLift = 0;
    const top = () => 96, bottom = () => (zoneMode ? zEdit.panelH + 14 : 150 + outroLift);
    function view(tilt) {
      // the building, stacked into floors when tilted, filling the space between the header and the controls
      const sq = 1 - 0.48 * tilt, stack = NF > 1 ? 1 + 0.62 * (NF - 1) * tilt : 1;
      const availH = H - top() - bottom() - 30, availW = W - 36 - (NF > 1 ? 64 * tilt : 0);
      const s = Math.min(availW / Math.max(30, bld.w), availH / Math.max(20, bld.d * sq * stack));
      return { x: bld.cx, y: bld.cy, s: clamp(s, 0.05, 14), tilt };
    }
    function target(pos, r) {
      const on = D.stints.some(([a, b]) => r >= a && r <= b);
      const tiltOn = T.hasFloors ? 1 : 0.55;
      if (simP >= T.total - 1e-6 && p > INTRO + T.total) return view(tiltOn);
      if (on && pos.mode !== 'away') {
        const v = view(tiltOn);
        const far = hyp(pos.x - bld.cx, pos.y - bld.cy) - bld.r;
        if (far > 15) {
          const need = (bld.r + far + 20) * 2;
          return { x: lerp(bld.cx, pos.x, 0.5), y: lerp(bld.cy, pos.y, 0.5), s: Math.min(v.s, (W * 0.8) / need, (H - top() - bottom()) / need), tilt: tiltOn };
        }
        return v;
      }
      const v = view(0);
      const dx = Math.abs(pos.x - bld.cx), dy = Math.abs(pos.y - bld.cy);
      const s = Math.min(v.s, (W * 0.72) / (dx * 2 + 80), (H - top() - bottom() - 40) / (dy * 2 + 80));
      return { x: lerp(bld.cx, pos.x, 0.5), y: lerp(bld.cy, pos.y, 0.5), s: clamp(s, 0.04, 14), tilt: 0 };
    }
    function camStep(tg, dt, snap) {
      const k = snap ? 1 : 1 - Math.exp(-dt * 2.4), kt = snap ? 1 : 1 - Math.exp(-dt * 1.7);
      cam.x = lerp(cam.x, tg.x, k); cam.y = lerp(cam.y, tg.y, k);
      cam.s = Math.exp(lerp(Math.log(cam.s), Math.log(tg.s), k));
      cam.tilt = lerp(cam.tilt, tg.tilt, kt);
      cam.rot = bld.rot * cam.tilt;
    }
    let pc = 1, ps = 0, sq = 1, gap = 0, cyS = 0;
    function prep() {
      pc = Math.cos(cam.rot); ps = Math.sin(cam.rot); sq = 1 - 0.48 * cam.tilt;
      gap = bld.d * cam.s * sq * 0.62 * cam.tilt;
      cyS = top() + (H - top() - bottom()) / 2 + (NF - 1) * gap / 2;
    }
    const X = (x, y) => W / 2 + (NF > 1 ? 30 * cam.tilt : 0) + ((x - cam.x) * pc - (y - cam.y) * ps) * cam.s;
    const Y = (x, y, z) => cyS - ((x - cam.x) * ps + (y - cam.y) * pc) * cam.s * sq - z * gap;

    /* simulation: what has been drawn so far (footprints, tracks, ink pools) */
    let feet = [], tracks = [], links = [], lastFoot = null, side = 1, simP = 0, prevPos = null, curTrack = null;
    function reset() {
      feet = []; tracks = []; links = []; lastFoot = null; side = 1; simP = 0; prevPos = null; curTrack = null;
      for (const s of T.spots) s.live = 0;
      const pos0 = T.posAt(T.warp(0));
      camStep(target(pos0, T.warp(0)), 0, true);
    }
    function step(dt) {
      const p0 = simP, p1 = Math.min(T.total, simP + dt);
      const r0 = T.warp(p0), r1 = T.warp(p1), pos = T.posAt(r1);
      camStep(target(pos, r1), dt, false);
      if (pos.mode === 'still' && pos.spot) pos.spot.live += (r1 - r0);
      const moving = pos.mode === 'walk' || pos.mode === 'lift';
      if (moving) {
        curTrack = null;
        const stride = 12 / cam.s;
        if (!lastFoot) lastFoot = { x: pos.x, y: pos.y, z: pos.z };
        let d = hyp(pos.x - lastFoot.x, pos.y - lastFoot.y), guard = 0;
        if (d < 0.01 && Math.abs(pos.z - lastFoot.z) > 0.15) { feet.push({ x: pos.x, y: pos.y, z: pos.z, h: pos.h, side: side = -side, p: p1, lift: true }); lastFoot = { x: pos.x, y: pos.y, z: pos.z }; if (live && soundOn) Sound.pat(side); }
        while (d >= stride && guard++ < 30) {
          const u = stride / d, nx = lerp(lastFoot.x, pos.x, u), ny = lerp(lastFoot.y, pos.y, u), nz = lerp(lastFoot.z, pos.z, u);
          side = -side; feet.push({ x: nx, y: ny, z: nz, h: Math.atan2(pos.y - lastFoot.y, pos.x - lastFoot.x), side, p: p1 });
          lastFoot = { x: nx, y: ny, z: nz }; d = hyp(pos.x - lastFoot.x, pos.y - lastFoot.y);
          if (live && soundOn) Sound.pat(side);
        }
        if (prevPos && Math.round(prevPos.z) !== Math.round(pos.z)) {
          links.push({ x: pos.x, y: pos.y, z0: Math.round(prevPos.z), z1: Math.round(pos.z), p: p1 });
          if (live && soundOn) Sound.chime(Math.round(pos.z) > Math.round(prevPos.z));
        }
        if (feet.length > 900) feet.splice(0, feet.length - 900);
      } else if (pos.mode === 'wheel') {
        lastFoot = null;
        if (!curTrack) { curTrack = { pts: [], p: p1 }; tracks.push(curTrack); if (prevPos) curTrack.pts.push([prevPos.x, prevPos.y]); if (live && soundOn) Sound.whoosh(); }
        const lp = curTrack.pts[curTrack.pts.length - 1];
        if (!lp || hyp(pos.x - lp[0], pos.y - lp[1]) * cam.s > 3) curTrack.pts.push([pos.x, pos.y]);
      } else { lastFoot = null; curTrack = null; }
      prevPos = pos; simP = p1;
    }
    function seek(to, quiet) {
      const target2 = clamp(to - INTRO, 0, T.total);
      if (target2 < simP - 1e-6 || !prevPos) reset();
      while (simP < target2 - 1e-6) step(Math.min(1 / 30, target2 - simP));
      outroLift = 0;
      const end = INTRO + T.total;
      if (to > end) { for (let q = end; q < to; q += 1 / 30) { p = Math.min(to, q + 1 / 30); outroCam(1 / 30); } }
      p = to; lastIntroN = Math.floor(p * 30) + 1; lastCap = null;
      if (!quiet) syncUI();
    }
    // after the day: lift the camera back over the building, leaving room for the summary card
    function outroCam(dt) {
      const end = INTRO + T.total;
      if (p <= end) { outroLift = 0; return; }
      const u = clamp((p - end) / 1.1, 0, 1);
      outroLift = smooth(u) * (cardH() - 10 + Math.max(0, endH - 44));
      camStep(view(T.hasFloors ? 1 : 0.55), dt, false);
    }

    /* drawing */
    function poly(pts, z, close) {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) { const [x, y] = pts[i], sx = X(x, y), sy = Y(x, y, z); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); }
      if (close) ctx.closePath();
    }
    function ground(alpha) {
      if (!geo) return;
      ctx.save(); ctx.globalAlpha = alpha; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      for (const g of geo.g) { poly(g.p, 0, true); ctx.fillStyle = 'rgba(120,130,60,0.10)'; ctx.fill(); ctx.strokeStyle = ink(0.25); ctx.lineWidth = 0.8; ctx.stroke(); }
      for (const g of geo.s) { poly(g.p, 0, true); ctx.fillStyle = 'rgba(200,170,90,0.18)'; ctx.fill(); }
      for (const g of geo.w) { poly(g.p, 0, true); ctx.fillStyle = 'rgba(70,90,110,0.12)'; ctx.fill(); ctx.strokeStyle = ink(0.35); ctx.lineWidth = 1; ctx.stroke(); }
      for (const c of geo.c) {
        // shoreline with the old map-maker's ripples on the water side (OpenStreetMap keeps water on the right)
        ctx.strokeStyle = ink(0.6); ctx.lineWidth = 1.4; poly(c.p, 0, false); ctx.stroke();
        for (let k = 1; k <= 3; k++) {
          ctx.strokeStyle = ink(0.28 / k); ctx.lineWidth = 0.9; ctx.beginPath();
          const o = k * 7 / Math.max(cam.s, 0.2);
          for (let i = 0; i < c.p.length - 1; i++) {
            const [x0, y0] = c.p[i], [x1, y1] = c.p[i + 1], L = hyp(x1 - x0, y1 - y0) || 1, nx = (y1 - y0) / L, ny = -(x1 - x0) / L;
            const sx = X(x0 + nx * o, y0 + ny * o), sy = Y(x0 + nx * o, y0 + ny * o, 0);
            if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy);
          }
          ctx.stroke();
        }
      }
      const widths = [0, 4, 6.5, 9];
      for (const pass of [0, 1]) for (const r of geo.r) {
        if (!r.k) continue;
        const w = Math.max(1.4, widths[r.k] * cam.s);
        poly(r.p, 0, false);
        if (pass === 0) { ctx.strokeStyle = ink(0.55); ctx.lineWidth = w + 2; } else { ctx.strokeStyle = '#ecdfc0'; ctx.lineWidth = w; }
        ctx.stroke();
      }
      ctx.setLineDash([2, 3]); ctx.strokeStyle = ink(0.45); ctx.lineWidth = 1;
      for (const r of geo.r) if (!r.k) { poly(r.p, 0, false); ctx.stroke(); }
      ctx.setLineDash([]);
      for (const b of geo.b) {
        if (bld && b === bld.src) continue;
        poly(b.wob, 0, true); ctx.fillStyle = 'rgba(150,115,70,0.16)'; ctx.fill();
        ctx.strokeStyle = ink(0.6); ctx.lineWidth = 1; ctx.stroke();
      }
      // names: streets along their longest stretch, parks and buildings at their middle
      ctx.fillStyle = ink(0.7); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (cam.s > 0.6) {
        ctx.font = `italic ${clamp(cam.s * 3.2, 10, 13)}px ${FONT}`;
        const seen = new Set();
        for (const r of geo.r) {
          if (!r.n || r.len < 70 || seen.has(r.n)) continue;
          let bi = 0, bl = 0;
          for (let i = 0; i < r.p.length - 1; i++) { const l = hyp(r.p[i + 1][0] - r.p[i][0], r.p[i + 1][1] - r.p[i][1]); if (l > bl) { bl = l; bi = i; } }
          let j = bi, acc = 0; while (j < r.p.length - 1 && acc < 35) { acc += hyp(r.p[j + 1][0] - r.p[j][0], r.p[j + 1][1] - r.p[j][1]); j++; }
          const a = r.p[Math.max(0, Math.floor((bi + j) / 2) - 1)], b2 = r.p[Math.min(r.p.length - 1, Math.floor((bi + j) / 2) + 1)];
          const ax = X(a[0], a[1]), ay = Y(a[0], a[1], 0), bx = X(b2[0], b2[1]), by = Y(b2[0], b2[1], 0);
          const mx = (ax + bx) / 2, my = (ay + by) / 2; if (mx < 0 || mx > W || my < top() || my > H - bottom()) continue;
          let ang = Math.atan2(by - ay, bx - ax); if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
          ctx.save(); ctx.translate(mx, my); ctx.rotate(ang); ctx.fillText(r.n, 0, -Math.max(6, widths[r.k] * cam.s / 2 + 5)); ctx.restore();
          seen.add(r.n);
        }
      }
      ctx.restore();
    }
    function plate(f, active, a) {
      const z = f;
      if (cam.tilt > 0.05) { ctx.save(); ctx.translate(0, 3.5 * cam.tilt); poly(bld.wob, z, true); ctx.fillStyle = ink(0.22 * a); ctx.fill(); ctx.restore(); }
      poly(bld.wob, z, true);
      ctx.fillStyle = `rgba(243,232,206,${(0.62 + (active ? 0.2 : 0)) * a})`; ctx.fill();
      // hatching on the ground floor footprint
      ctx.strokeStyle = ink((active ? 0.9 : 0.55) * Math.max(a, 0.35)); ctx.lineWidth = active ? 2 : 1.2; ctx.stroke();
      if (bld.guessed) { ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = ink(0.3 * a); poly(bld.wob, z, true); ctx.stroke(); ctx.restore(); }
      if (bld.cut) {
        // where the outline was cut out of a bigger building, show a dashed edge rather than a wall
        ctx.save(); ctx.lineCap = 'round';
        bld.cut.forEach((isCut, i) => {
          if (!isCut) return;
          const q = bld.p[i], r = bld.p[(i + 1) % bld.p.length];
          ctx.beginPath(); ctx.moveTo(X(q[0], q[1]), Y(q[0], q[1], z)); ctx.lineTo(X(r[0], r[1]), Y(r[0], r[1], z));
          ctx.strokeStyle = 'rgba(240,229,203,1)'; ctx.lineWidth = (active ? 2 : 1.2) + 2.5; ctx.stroke();
          ctx.setLineDash([3, 5]); ctx.strokeStyle = ink(0.45 * Math.max(a, 0.35)); ctx.lineWidth = 1; ctx.stroke(); ctx.setLineDash([]);
        });
        ctx.restore();
      }
      if (zoneW && !zoneMode) {
        // the work area, the same footprint on every floor
        ctx.save(); poly(zoneW, z, true); ctx.fillStyle = red(0.09 * a); ctx.fill();
        ctx.setLineDash([6, 4]); ctx.strokeStyle = red((active ? 0.85 : 0.6) * Math.max(a, 0.4)); ctx.lineWidth = active ? 1.9 : 1.4; ctx.stroke(); ctx.restore();
        if (f === NF - 1) {
          let tx = 0, ty = Infinity; for (const [x, y] of T.zoneXY) { const sy = Y(x, y, z); if (sy < ty) { ty = sy; tx = X(x, y); } }
          ctx.save(); ctx.globalAlpha = Math.max(a, 0.5); ctx.font = `italic 14px ${FONT}`; ctx.fillStyle = red(0.9); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
          const label = D.zone.name || 'Work area', lw = ctx.measureText(label).width;
          ctx.fillText(label, clamp(tx, lw / 2 + 8, W - lw / 2 - 8), clamp(ty - 7, top() + 8, H));
          ctx.restore();
        }
      }
      if (cam.tilt > 0.3 && NF > 1) {
        // label at the left-most corner
        let lx = Infinity, ly = 0;
        for (const [x, y] of bld.p) { const sx = X(x, y); if (sx < lx) { lx = sx; ly = Y(x, y, z); } }
        ctx.save(); ctx.globalAlpha = a; ctx.font = `${active ? 'italic ' : ''}${active ? 17 : 14}px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillStyle = active ? red(0.95) : ink(0.7); ctx.fillText(floorName(f), lx - 8, ly);
        ctx.restore();
      }
    }
    function foot(x, y, z, h, s, alpha, size) {
      const sx = X(x, y), sy = Y(x, y, z);
      const hx = X(x + Math.cos(h), y + Math.sin(h)) - sx, hy = Y(x + Math.cos(h), y + Math.sin(h), z) - sy;
      const ang = Math.atan2(hy, hx);
      ctx.save(); ctx.translate(sx, sy); ctx.rotate(ang); ctx.translate(0, s * size * 0.45);
      ctx.fillStyle = ink(alpha);
      ctx.beginPath(); ctx.ellipse(size * 0.18, 0, size * 0.42, size * 0.2, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-size * 0.42, 0, size * 0.2, size * 0.16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    function pools(f, a, ended) {
      for (const s of T.spots) {
        if (s.z !== f || s.live < 60000) continue;
        const mins = s.live / 60000, r = clamp(Math.sqrt(mins) * 2.1, 3, 46);
        const sx = X(s.x, s.y), sy = Y(s.x, s.y, s.z);
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g.addColorStop(0, ink(0.32 * a)); g.addColorStop(0.55, ink(0.14 * a)); g.addColorStop(1, ink(0));
        ctx.save(); ctx.translate(sx, sy); ctx.scale(1, sq); ctx.translate(-sx, -sy);
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        if (ended && mins >= 30) {
          ctx.font = `italic 13px ${FONT}`; ctx.fillStyle = ink(0.85 * a); ctx.textBaseline = 'middle';
          const label = dur(s.live), tw = ctx.measureText(label).width, right = sx + r * 0.75 + 3;
          if (right + tw < W - 6) { ctx.textAlign = 'left'; ctx.fillText(label, right, sy - 2); } else { ctx.textAlign = 'right'; ctx.fillText(label, sx - r * 0.75 - 3, sy - 2); }
        }
      }
    }
    function layerItems(f, now, ended) {
      const zOf = q => Math.round(q);
      pools(f, 1, ended);
      for (const k of feet) {
        if (zOf(k.z) !== f) continue;
        const age = now - k.p, a = age < 2.5 ? lerp(0.95, 0.5, age / 2.5) : Math.max(0.22, 0.5 - (age - 2.5) * 0.04);
        foot(k.x, k.y, k.z, k.h, k.side, a, 7);
      }
      for (const l of links) {
        if (Math.max(l.z0, l.z1) !== f) continue;
        const sx = X(l.x, l.y), y0 = Y(l.x, l.y, l.z0), y1 = Y(l.x, l.y, l.z1), age = now - l.p;
        ctx.save(); ctx.setLineDash([3, 4]); ctx.strokeStyle = red(age < 2 ? 0.9 : 0.4); ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(sx, y0); ctx.lineTo(sx, y1); ctx.stroke(); ctx.restore();
      }
    }
    function trackDraw(now) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const t of tracks) {
        if (t.pts.length < 2) continue;
        const a = Math.max(0.35, 0.9 - (now - t.p) * 0.02);
        poly(t.pts, 0, false); ctx.strokeStyle = ink(a * 0.35); ctx.lineWidth = 5; ctx.stroke();
        poly(t.pts, 0, false); ctx.strokeStyle = ink(a); ctx.lineWidth = 1.3; ctx.setLineDash([5, 3]); ctx.stroke(); ctx.setLineDash([]);
      }
      ctx.restore();
    }
    function marker(pos, now) {
      if (pos.mode === 'away' || pos.mode === 'end' && p > INTRO + T.total + 0.6) return;
      const sx = X(pos.x, pos.y), sy = Y(pos.x, pos.y, pos.z);
      if (pos.mode === 'still' || pos.mode === 'end') {
        const h = lastHeading;
        foot(pos.x + Math.cos(h + Math.PI / 2) * 0.01, pos.y + Math.sin(h + Math.PI / 2) * 0.01, pos.z, h, 1, 0.95, 7.5);
        foot(pos.x, pos.y, pos.z, h, -1, 0.95, 7.5);
      } else if (pos.mode === 'wheel') {
        ctx.fillStyle = ink(0.95); ctx.beginPath(); ctx.ellipse(sx, sy, 5.5, 3.2, Math.atan2(Y(pos.x + Math.cos(pos.h), pos.y + Math.sin(pos.h), 0) - sy, X(pos.x + Math.cos(pos.h), pos.y + Math.sin(pos.h)) - sx), 0, Math.PI * 2); ctx.fill();
      }
      // the name on a ribbon, bobbing slightly
      const bob = Math.sin(now * 3) * 1.2, ty = sy - 22 + bob;
      ctx.save(); ctx.font = `italic 15px ${FONT}`;
      const tw = ctx.measureText(NAME).width + 18, th = 22;
      ctx.strokeStyle = ink(0.6); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(sx, sy - 4); ctx.lineTo(sx, ty + th / 2); ctx.stroke();
      ctx.fillStyle = 'rgba(247,238,214,0.96)'; ctx.strokeStyle = ink(0.8);
      ctx.beginPath();
      const rx = clamp(sx, tw / 2 + 10, W - tw / 2 - 10), x0 = rx - tw / 2, y0 = ty - th / 2;
      ctx.moveTo(x0 - 6, y0 + 2); ctx.lineTo(x0 + tw + 6, y0 + 2); ctx.lineTo(x0 + tw, y0 + th / 2 + 1); ctx.lineTo(x0 + tw + 6, y0 + th); ctx.lineTo(x0 - 6, y0 + th); ctx.lineTo(x0, y0 + th / 2 + 1); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.fillStyle = ink(0.95); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(NAME, rx, ty + 1.5);
      ctx.restore();
    }
    let lastHeading = Math.PI / 2;
    function hud(r, now, pos) {
      const off = D.off;
      // title block
      ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = ink(0.92); ctx.font = `italic 21px ${FONT}`; ctx.fillText(D.title, 64, 34);
      ctx.font = `15px ${FONT}`; ctx.fillStyle = ink(0.75); ctx.fillText((bld && bld.name) || (geo && geo.siteName) || 'Where the day went', 64, 54);
      const ot = T.otSoFar(r);
      if (D.re != null && r >= D.re && ot >= 60000) { ctx.font = `italic 20px ${FONT}`; ctx.fillStyle = red(0.95); ctx.fillText(`Overtime ${dur(Math.floor(ot / 60000) * 60000 - 30000)}`, 64, 80); }
      else if (D.rs != null && D.re != null) { ctx.font = `14px ${FONT}`; ctx.fillStyle = ink(0.7); ctx.fillText(`Rostered ${hm(D.rs, off)}–${hm(D.re, off)}`, 64, 78); }
      ctx.restore();
      // clock
      const R = 30, cx = W - R - 16, cy = R + 16;
      const [h, m, s] = clockOf(r, off), ang = t => (t / 720) * Math.PI * 2 - Math.PI / 2;
      ctx.save();
      ctx.fillStyle = 'rgba(247,238,214,0.9)'; ctx.strokeStyle = ink(0.8); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      const minsOf = t => { const [a, b] = clockOf(t, off); return a * 60 + b; };
      if (D.rs != null && D.re != null) {
        ctx.strokeStyle = ink(0.25); ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(cx, cy, R - 4, ang(minsOf(D.rs)), ang(minsOf(D.re))); ctx.stroke();
        if (r > D.re && T.W1 > D.re) { ctx.strokeStyle = red(0.85); ctx.beginPath(); ctx.arc(cx, cy, R - 4, ang(minsOf(D.re)), ang(minsOf(Math.min(r, T.W1)))); ctx.stroke(); }
      }
      ctx.strokeStyle = ink(0.6); ctx.lineWidth = 1;
      for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * (R - 9), cy + Math.sin(a) * (R - 9)); ctx.lineTo(cx + Math.cos(a) * (R - 12), cy + Math.sin(a) * (R - 12)); ctx.stroke(); }
      const hh = (h % 12) * 60 + m + s / 60, mm = m * 12 + s / 5;
      ctx.lineCap = 'round'; ctx.strokeStyle = ink(0.95);
      ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang(hh)) * (R * 0.5), cy + Math.sin(ang(hh)) * (R * 0.5)); ctx.stroke();
      ctx.lineWidth = 1.8; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang(mm)) * (R * 0.78), cy + Math.sin(ang(mm)) * (R * 0.78)); ctx.stroke();
      ctx.textAlign = 'center'; ctx.fillStyle = ink(0.95); ctx.font = `20px ${FONT}`; ctx.fillText(hm(r, off), cx, cy + R + 21);
      const rt = T.rate(clamp(p - INTRO, 0, T.total));
      ctx.font = `italic 12px ${FONT}`; ctx.fillStyle = ink(0.6);
      ctx.fillText(!playing ? 'paused' : rt > 1.5 ? `×${rt >= 100 ? Math.round(rt / 10) * 10 : Math.round(rt)}` : 'real time', cx, cy + R + 37);
      ctx.restore();
      // caption, written out letter by letter
      const pp = p - INTRO;
      let cur = null; for (const e of T.ev) if (e.p <= pp + 1e-3) cur = e;
      if (cur && pp - cur.p < 5.5 && p < INTRO + T.total + 0.2) {
        const age = pp - cur.p, n = Math.min(cur.text.length, Math.floor(age * 34) + 1), fade = age > 4.5 ? 1 - (age - 4.5) : 1;
        ctx.save(); ctx.globalAlpha = clamp(fade, 0, 1); ctx.font = `italic 21px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = cur.red ? red(0.95) : ink(0.92);
        const txt = cur.text.slice(0, n), yC = H - bottom() + 34;
        ctx.fillText(txt, W / 2, yC);
        const tw = ctx.measureText(cur.text).width;
        ctx.strokeStyle = cur.red ? red(0.5) : ink(0.4); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(W / 2 - tw / 2, yC + 14); ctx.quadraticCurveTo(W / 2, yC + 18, W / 2 - tw / 2 + tw * (n / cur.text.length), yC + 14); ctx.stroke();
        ctx.restore();
      }
      // scale bar and compass
      const want = 70 / cam.s, nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000].find(v => v >= want * 0.6) || 2000, px = nice * cam.s;
      const by = H - bottom() + 2;
      ctx.save(); ctx.strokeStyle = ink(0.7); ctx.fillStyle = ink(0.7); ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(16, by); ctx.lineTo(16 + px, by); ctx.moveTo(16, by - 4); ctx.lineTo(16, by + 4); ctx.moveTo(16 + px, by - 4); ctx.lineTo(16 + px, by + 4); ctx.stroke();
      ctx.font = `italic 12px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, 16, by - 8);
      const ccx = W - 26, ccy = by - 6, north = -cam.rot - Math.PI / 2;
      ctx.translate(ccx, ccy); ctx.rotate(north + Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(4, 0); ctx.lineTo(0, 3); ctx.lineTo(-4, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(0, 14); ctx.lineTo(3, 0); ctx.lineTo(-3, 0); ctx.closePath(); ctx.stroke();
      ctx.font = `12px ${FONT}`; ctx.textAlign = 'center'; ctx.fillText('N', 0, -18);
      ctx.restore();
    }
    function intro(a) {
      ctx.save(); ctx.globalAlpha = a; ctx.font = `italic ${Math.min(26, W / 15)}px ${FONT}`; ctx.textBaseline = 'middle';
      const y = H * 0.44;
      if (gated || oath.done) {
        // waiting at the gate: the oath in pencil, each word inked as it's said
        const x0 = W / 2 - ctx.measureText(OATH).width / 2;
        ctx.textAlign = 'left';
        ctx.fillStyle = ink(gated ? 0.22 : 0.92); ctx.fillText(OATH, x0, y);
        if (gated && oath.inked > 0) { ctx.fillStyle = ink(0.92); ctx.fillText(OATH_W.slice(0, oath.inked).join(' '), x0, y); }
      } else {
        const n = Math.min(OATH.length, Math.floor(p * 30) + 1);
        ctx.textAlign = 'center'; ctx.fillStyle = ink(0.92); ctx.fillText(OATH.slice(0, n), W / 2, y);
      }
      ctx.textAlign = 'center'; ctx.font = `15px ${FONT}`; ctx.fillStyle = ink(0.65); ctx.fillText(D.title, W / 2, y + 34);
      ctx.restore();
    }
    function reveal(u) {
      // blank parchment everywhere except a growing, ragged circle of ink
      const cx = W / 2, cy = top() + (H - top() - bottom()) / 2, R = hyp(W, H) * 0.62 * smooth(u);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H);
      for (let i = 0; i <= 72; i++) { const a = -i / 72 * Math.PI * 2, rr = R * (1 + 0.07 * Math.sin(a * 5 + 1) + 0.04 * Math.sin(a * 13)); const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.closePath(); ctx.clip('evenodd'); ctx.drawImage(paper, 0, 0, W, H); ctx.restore();
    }
    function cardLines() {
      const lines = [];
      lines.push([`Arrived ${hm(T.W0, D.off)} · left ${hm(T.W1, D.off)}`, 16]);
      const onSite = dur(T.work.reduce((s, [x, y]) => s + y - x, 0));
      lines.push([T.zoneXY && T.zoneTime >= 60000 ? `On site ${onSite} · in ${T.zn} ${dur(T.zoneTime)}` : `On site ${onSite}`, 16]);
      if (T.hasFloors) {
        const parts = [...T.floorTime].filter(([, v]) => v >= 60000).sort((x, y) => x[0] - y[0]).map(([f, v]) => `${floorName(f)} ${dur(v)}`);
        if (parts.length) lines.push([parts.join(' · '), 15]);
        const n = T.moves.filter(m => m.fl).length; if (n) lines.push([`${n} trip${n === 1 ? '' : 's'} between floors`, 15]);
      }
      if (T.outTime >= 5 * 60000) lines.push([`Out of the building ${dur(T.outTime)}`, 15]);
      return lines;
    }
    const cardH = () => 128 + cardLines().length * 24;
    function outroCard(a) {
      const lines = cardLines();
      const w = Math.min(W - 40, 340), h = cardH(), x = (W - w) / 2, y = H - 84 - endH - h - (1 - a) * 12;
      ctx.save(); ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(246,236,212,0.96)'; ctx.strokeStyle = ink(0.7); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, 12) : ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
      ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = ink(0.9); ctx.font = `italic 24px ${FONT}`; ctx.fillText(D.otMins ? 'Overtime managed.' : 'Shift managed.', W / 2, y + 38);
      ctx.fillStyle = D.otMins ? red(0.95) : ink(0.8); ctx.font = `40px ${FONT}`; ctx.fillText(D.otMins ? dur(D.otMins * 60000) : '0:00', W / 2, y + 84);
      ctx.font = `italic 14px ${FONT}`; ctx.fillStyle = ink(0.7); ctx.fillText(D.otMins ? 'overtime on the form' : 'no overtime on the form', W / 2, y + 104);
      let yy = y + 130;
      for (const [t, fs] of lines) { ctx.font = `${fs}px ${FONT}`; ctx.fillStyle = ink(0.85); ctx.fillText(t, W / 2, yy); yy += 24; }
      ctx.restore();
    }

    // the plan for marking the work area: flat, turned like the replay, fitted to the building and its ink pools
    function zoneCam() {
      const rot = bld.rot, c2 = Math.cos(rot), s2 = Math.sin(rot);
      const key = `${W}x${H}x${zEdit.panelH}`; if (zEdit.fit === key) return; zEdit.fit = key;
      const saved = opts.zone && opts.zone.poly ? toXY(opts.zone.poly) : [];
      const pts = bld.p.concat(T.spots.filter(s => !s.out && (spotTime.get(s) || 0) >= 60000).map(s => [s.x, s.y]), saved);
      let minx = Infinity, maxx = -Infinity, miny = Infinity, maxy = -Infinity;
      for (const [x, y] of pts) { const rx = x * c2 - y * s2, ry = x * s2 + y * c2; minx = Math.min(minx, rx); maxx = Math.max(maxx, rx); miny = Math.min(miny, ry); maxy = Math.max(maxy, ry); }
      const mx = (minx + maxx) / 2, my = (miny + maxy) / 2;
      cam.x = mx * c2 + my * s2; cam.y = -mx * s2 + my * c2; cam.rot = rot; cam.tilt = 0;
      cam.s = clamp(Math.min((W - 48) / Math.max(30, maxx - minx + 24), (H - top() - bottom() - 30) / Math.max(30, maxy - miny + 24)), 0.05, 14);
    }
    const toWorld = (sx, sy) => { const u = (sx - W / 2) / cam.s, v = (cyS - sy) / cam.s; return [cam.x + u * pc + v * ps, cam.y - u * ps + v * pc]; };
    function zonePaint() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(paper, 0, 0, W, H);
      zoneCam(); prep();
      ground(1);
      plate(0, false, 1);
      // every ink pool from the day, all floors flattened onto one plan, each tagged with its floor
      for (const s of T.spots) {
        const ms = spotTime.get(s) || 0; if (s.out || ms < 60000) continue;
        const mins = ms / 60000, r = clamp(Math.sqrt(mins) * 2.1, 4, 46), sx = X(s.x, s.y), sy = Y(s.x, s.y, 0);
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g.addColorStop(0, ink(0.36)); g.addColorStop(0.55, ink(0.16)); g.addColorStop(1, ink(0));
        ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
        if (T.hasFloors) {
          ctx.save(); ctx.fillStyle = 'rgba(247,238,214,0.92)'; ctx.strokeStyle = ink(0.7); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(sx, sy, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.font = `12px ${FONT}`; ctx.fillStyle = ink(0.95); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(s.z === 0 ? 'G' : String(s.z), sx, sy + 0.5);
          ctx.restore();
        }
        if (mins >= 30) { ctx.font = `italic 12px ${FONT}`; ctx.fillStyle = ink(0.8); ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(dur(ms), sx + 11, sy + 11); }
      }
      // the area as it stands
      if (zEdit.poly) {
        poly(zEdit.poly, 0, true); ctx.fillStyle = red(0.13); ctx.fill(); ctx.strokeStyle = red(0.9); ctx.lineWidth = 2.2; ctx.stroke();
        const nm = $('.dm-zname input').value.trim();
        if (nm) {
          let tx = 0, ty = Infinity; for (const [x, y] of zEdit.poly) { const sy2 = Y(x, y, 0); if (sy2 < ty) { ty = sy2; tx = X(x, y); } }
          ctx.font = `italic 15px ${FONT}`; ctx.fillStyle = red(0.95); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.fillText(nm, clamp(tx, 50, W - 50), ty - 8);
        }
      }
      // the loop being drawn, in red ink
      if (zEdit.stroke && zEdit.stroke.length > 1) {
        ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = red(0.9); ctx.lineWidth = 3;
        ctx.beginPath(); zEdit.stroke.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.restore();
      }
      // header
      ctx.save(); ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = ink(0.92); ctx.font = `italic 21px ${FONT}`; ctx.fillText('Mark your work area', 64, 34);
      ctx.font = `15px ${FONT}`; ctx.fillStyle = ink(0.75); ctx.fillText(`${(bld && bld.name) || (geo && geo.siteName) || 'Work'} · ${D.title}`, 64, 54);
      ctx.font = `italic 13px ${FONT}`; ctx.fillStyle = ink(0.65); ctx.fillText(T.hasFloors ? 'Ink pools show where your phone sat; the letter is the floor.' : 'Ink pools show where your phone sat.', 64, 76);
      ctx.restore();
    }
    function draw() {
      if (!W) return;
      if (zoneMode) { zonePaint(); return; }
      // looking around nudges the camera for this frame only; the replay's own camera carries on underneath
      const baseRot = cam.rot, baseTilt = cam.tilt;
      cam.rot = baseRot + look.yaw; cam.tilt = clamp(baseTilt + look.pitch, 0, 1.15);
      try { paint(); } finally { cam.rot = baseRot; cam.tilt = baseTilt; }
    }
    function paint() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(paper, 0, 0, W, H);
      const now = p - INTRO, r = T.warp(clamp(now, 0, T.total)), pos = T.posAt(r);
      if (pos.mode === 'walk' || pos.mode === 'lift' || pos.mode === 'wheel') lastHeading = pos.h;
      prep();
      const ended = p >= INTRO + T.total;
      if (p > INTRO * 0.45) {
        ground(1 - 0.4 * cam.tilt);
        trackDraw(now);
        const plates = cam.tilt > 0.03;
        // building pillars (the outline of the stack)
        if (plates && NF > 1) {
          let a = null, b = null;
          for (const [x, y] of bld.p) { const sx = X(x, y); if (!a || sx < a[2]) a = [x, y, sx]; if (!b || sx > b[2]) b = [x, y, sx]; }
          ctx.save(); ctx.strokeStyle = ink(0.28 * cam.tilt); ctx.lineWidth = 1;
          for (const q of [a, b]) { ctx.beginPath(); ctx.moveTo(q[2], Y(q[0], q[1], 0)); ctx.lineTo(q[2], Y(q[0], q[1], NF - 1)); ctx.stroke(); }
          ctx.restore();
        }
        const act = Math.round(pos.z);
        for (let f = 0; f < NF; f++) {
          if (plates || f === 0) plate(f, plates && f === act && pos.mode !== 'away' && D.stints.some(([x, y]) => r >= x && r <= y), f === 0 ? 1 : cam.tilt);
          if (!plates) continue;
          layerItems(f, now, ended);
        }
        if (!plates) for (let f = 0; f < NF; f++) layerItems(f, now, ended);
        if (bld && bld.name && cam.tilt < 0.5) { ctx.font = `italic 14px ${FONT}`; ctx.fillStyle = ink(0.75 * (1 - cam.tilt * 2)); ctx.textAlign = 'center'; ctx.fillText(bld.name, X(bld.cx, bld.cy), Y(bld.cx, bld.cy, 0)); }
        if (p >= INTRO) marker(pos, now);
        if (p < INTRO) reveal(clamp((p - INTRO * 0.45) / (INTRO * 0.55), 0, 1));
      }
      if (p < INTRO) intro(p < INTRO * 0.6 ? 1 : 1 - (p - INTRO * 0.6) / (INTRO * 0.4));
      else hud(r, now, pos);
      if (p > INTRO + T.total + 0.4) outroCard(clamp((p - INTRO - T.total - 0.4) / 0.8, 0, 1));
    }

    /* playback */
    function syncUI() {
      $('.dm-bar input').value = String(Math.round(p / TOTAL * 1000));
      $('.dm-play').textContent = playing ? '❚❚' : '▶';
      $('.dm-play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
      $('.dm-end').hidden = !(p >= TOTAL - 0.05 && !recorder);
      if (sndShown !== soundOn) { sndShown = soundOn; const b = $('.dm-snd'); b.innerHTML = iconSound(soundOn); b.setAttribute('aria-pressed', String(soundOn)); }
      $('.dm-tilt').setAttribute('aria-pressed', String(tiltOn));
    }
    function frame(ts) {
      if (closed) return;
      const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts;
      if (!drag.on) { const k = Math.exp(-dt * 2.2); drag.yaw *= k; drag.pitch *= k; }
      const ke = 1 - Math.exp(-dt * 7);
      look.yaw += (dev.yaw + drag.yaw - look.yaw) * ke; look.pitch += (dev.pitch + drag.pitch - look.pitch) * ke;
      if (drainAt) {
        // closing: the ink drains back off the page
        const u = 1 - (ts - drainAt) / 850;
        if (u <= 0) { close(); return; }
        draw(); reveal(u); raf = requestAnimationFrame(frame); return;
      }
      if (playing) {
        const from = p, to = Math.min(TOTAL, p + dt);
        live = true;
        if (to - INTRO > simP) { while (simP < to - INTRO - 1e-6 && simP < T.total) step(Math.min(1 / 30, to - INTRO - simP)); }
        live = false;
        p = to;
        outroCam(dt);
        if (soundOn) cues(from, p);
        if (p >= TOTAL) { playing = false; if (recorder) finishRecording(); }
        syncUI();
      }
      draw();
      raf = requestAnimationFrame(frame);
    }
    // sounds tied to moments rather than to footprints: the page, the quill, the bell, the stamp
    function cues(a, b) {
      const end = INTRO + T.total;
      if (a < INTRO * 0.45 && b >= INTRO * 0.45) Sound.rustle();
      if (b < INTRO) {
        if (!oath.done) { const n = Math.min(OATH.length, Math.floor(b * 30) + 1); if (n > lastIntroN && OATH[n - 1] !== ' ') Sound.scratch(); lastIntroN = n; }
        return;
      }
      for (const e of T.ev) { const ep = INTRO + e.p; if (e.bell && ep > a && ep <= b) Sound.bell(); }
      const pp = b - INTRO; let cur = null; for (const e of T.ev) if (e.p <= pp + 1e-3) cur = e;
      if (cur && b < end + 0.2) {
        if (cur !== lastCap) { lastCap = cur; lastCapN = 0; }
        const n = Math.min(cur.text.length, Math.floor((pp - cur.p) * 34) + 1);
        if (n > lastCapN && cur.text[n - 1] !== ' ') Sound.scratch();
        lastCapN = n;
      }
      if (a < end + 0.4 && b >= end + 0.4) Sound.stamp();
    }
    function play() { if (p >= TOTAL) seek(0); playing = true; last = 0; syncUI(); }
    function pause() { playing = false; syncUI(); }

    /* save as a video, recorded from a fresh run */
    function startRecording() {
      if (!cv.captureStream || !window.MediaRecorder) { note('This browser can’t record video.'); return; }
      const VIDEO_ONLY = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
      // H.264 video first, as it plays almost everywhere; AAC sound where the browser can make it, else Opus
      const WITH_SOUND = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const chunks = [], video = cv.captureStream(30), audio = soundOn && Sound.ensure() ? Sound.stream() : null;
      let type = null;
      if (audio && audio.getAudioTracks().length) {
        // with sound on, the recording carries the sound too
        type = WITH_SOUND.find(t => MediaRecorder.isTypeSupported(t));
        if (type) {
          try { recorder = new MediaRecorder(new MediaStream([...video.getVideoTracks(), ...audio.getAudioTracks()]), { mimeType: type, videoBitsPerSecond: 6e6, audioBitsPerSecond: 128000 }); }
          catch (e) { recorder = null; }
        }
      }
      if (!recorder) {
        type = VIDEO_ONLY.find(t => MediaRecorder.isTypeSupported(t));
        if (!type) { note('This browser can’t record video.'); return; }
        try { recorder = new MediaRecorder(video, { mimeType: type, videoBitsPerSecond: 6e6 }); }
        catch (e) { note('Recording didn’t start.'); recorder = null; return; }
      }
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = async () => {
        const ext = type.includes('mp4') ? 'mp4' : 'webm', blob = new Blob(chunks, { type: type.split(';')[0] });
        const file = new File([blob], `day-${D.key}.${ext}`, { type: blob.type });
        recorder = null; syncUI(); note('');
        try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: D.title }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      };
      $('.dm-end').hidden = true; note('Recording… keep this screen open.');
      seek(0); recorder.start(500); playing = true; last = 0; syncUI();
    }
    function finishRecording() { setTimeout(() => { if (recorder && recorder.state !== 'inactive') recorder.stop(); }, 400); }
    function note(t) { const n = $('.dm-note'); n.textContent = t; n.hidden = !t; }

    function close() {
      if (closed) return; closed = true; cancelAnimationFrame(raf);
      stopListening();
      if (recorder && recorder.state !== 'inactive') { recorder.onstop = null; recorder.stop(); }
      window.removeEventListener('resize', onResize); window.removeEventListener('deviceorientation', onOrient); root.remove();
      if (opts.onClose) opts.onClose();
      if (afterClose) afterClose();
    }
    // closing by hand drains the ink first (closing from outside, like the back button, is immediate)
    function requestClose() {
      if (closed || drainAt) return;
      if (reduceMotion || recorder || !W || !paper) { close(); return; }
      stopListening(); playing = false; drainAt = performance.now(); last = 0; root.classList.add('draining');
      if (soundOn) Sound.rustle();
    }

    /* the oath: say it, or just tap */
    function hint(t) { $('.dm-hint').textContent = t; }
    function micUI(on) { const b = $('.dm-mic'); b.classList.toggle('listening', on); b.innerHTML = on ? 'Listening…' : '<span aria-hidden="true">🎙</span> Say the oath'; }
    function gateButtons() {
      const solo = $('.dm-mic').hidden, o = $('.dm-open');
      o.textContent = solo ? 'Open the map' : 'Just open it'; o.classList.toggle('primary', solo);
    }
    function showGate() {
      gated = true; root.classList.add('gated'); $('.dm-gate').hidden = false; $('.dm-mic').hidden = !SR; micUI(false); gateButtons();
      hint(SR ? 'or tap anywhere to open the map' : 'Tap anywhere to open the map');
      syncUI();
    }
    function passGate(how) {
      if (!gated) return;
      gated = false; root.classList.remove('gated'); $('.dm-gate').hidden = true; stopListening();
      if ($('.dm-card').dataset.voice) { $('.dm-card').hidden = true; delete $('.dm-card').dataset.voice; }
      if (how === 'voice') oath.done = true;
      if (how === 'api') { syncUI(); return; }
      if (soundOn) Sound.ensure();
      if (DOE && coarse && needPerm && !isIOS && !tiltOn) tiltQuietly();
      p = 0; lastIntroN = 0; play();
    }
    function stopListening() {
      clearTimeout(listenTimer);
      if (!speech) return;
      const s = speech; speech = null;
      try { s.onresult = s.onerror = s.onend = null; s.abort(); } catch (e) { /* already stopped */ }
      micUI(false);
    }
    function askVoice() {
      const c = $('.dm-card'); c.hidden = false; c.dataset.voice = '1';
      c.innerHTML = '<h3>Say the oath</h3><p>Your browser listens for a few seconds and turns what you say into words. In Chrome that audio goes to Google’s speech service; nothing else is sent, and your timeline stays on this device.</p><div class="row"><button type="button" class="primary" data-v="yes">Listen</button><button type="button" data-v="no">Just tap instead</button></div>';
      c.onclick = e => {
        const b = e.target.closest('[data-v]'); if (!b) return;
        c.hidden = true; c.onclick = null; delete c.dataset.voice;
        if (b.dataset.v === 'yes') { lsSet('tos.voice', 'yes'); listen(); } else hint('Tap anywhere to open the map');
      };
    }
    const norm = w => w.toLowerCase().replace(/[^a-z']/g, '');
    const inkedCount = said => { let i = 0; for (const w of said.split(/\s+/)) if (i < OATH_W.length && norm(w) && norm(w) === norm(OATH_W[i])) i++; return i; };
    function listen() {
      if (!SR || speech || !gated) return;
      if (lsGet('tos.voice') !== 'yes') { askVoice(); return; }
      let s;
      try { s = new SR(); } catch (e) { $('.dm-mic').hidden = true; gateButtons(); hint('Speech isn’t available here. Tap anywhere to open the map.'); return; }
      speech = s;
      s.lang = /^en/i.test(navigator.language || '') ? navigator.language : 'en-AU';
      s.interimResults = true; s.continuous = false; s.maxAlternatives = 3;
      let heard = '', won = false;
      s.onresult = e => {
        const res = Array.from(e.results);
        heard = res.map(r => (r[0] ? r[0].transcript : '')).join(' ');
        const all = res.map(r => Array.from(r).map(x => x.transcript).join(' ')).join(' ').toLowerCase();
        oath.inked = Math.max(oath.inked, inkedCount(heard));
        const sworn = /solemn|swear|swore|sworn/.test(all);
        const finished = res.some(r => r.isFinal) || oath.inked >= OATH_W.length || /no good|working late|at work/.test(all);
        if (!won && sworn && finished) { won = true; succeed(); }
      };
      s.onerror = e => {
        const er = e && e.error; if (er === 'aborted') return;
        const blocked = er === 'not-allowed' || er === 'service-not-allowed';
        stopListening();
        if (blocked) { $('.dm-mic').hidden = true; gateButtons(); }
        hint(blocked ? 'The microphone is blocked here, so tap anywhere to open the map.' : er === 'no-speech' ? 'Didn’t hear anything. Try again, or tap anywhere.'
          : er === 'network' ? 'The speech service couldn’t be reached. Tap anywhere to open the map.' : 'That didn’t work. Try again, or tap anywhere.');
      };
      s.onend = () => {
        if (speech !== s) return;
        speech = null; clearTimeout(listenTimer); micUI(false);
        if (!won && gated) { oath.inked = 0; hint(heard ? 'That didn’t sound like the oath. Try again, or tap anywhere.' : 'Didn’t catch that. Try again, or tap anywhere.'); }
      };
      try { s.start(); } catch (e) { speech = null; hint('Speech isn’t available right now. Tap anywhere to open the map.'); return; }
      micUI(true); hint(`Say it out loud: “${OATH}”`);
      listenTimer = setTimeout(() => { try { s.stop(); } catch (e) { /* already stopped */ } }, 9000);
    }
    function succeed() {
      oath.inked = OATH_W.length; hint('Sworn.');
      if (soundOn) Sound.spark();
      const s = speech; speech = null; clearTimeout(listenTimer);
      try { if (s) { s.onresult = s.onerror = s.onend = null; s.abort(); } } catch (e) { /* already stopped */ }
      micUI(false);
      setTimeout(() => { if (!closed) passGate('voice'); }, 650);
    }

    /* marking the work area */
    function simplify(pts, tol) {
      if (pts.length < 3) return pts;
      const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
      const stack = [[0, pts.length - 1]];
      while (stack.length) {
        const [a, b] = stack.pop(); let best = -1, bd = tol;
        const [ax, ay] = pts[a], [bx, by] = pts[b], L = hyp(bx - ax, by - ay) || 1e-9;
        for (let i = a + 1; i < b; i++) { const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L; if (d > bd) { bd = d; best = i; } }
        if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
      }
      return pts.filter((_, i) => keep[i]);
    }
    const polyArea = P2 => Math.abs(P2.reduce((s, [x, y], i) => { const [x2, y2] = P2[(i + 1) % P2.length]; return s + x * y2 - x2 * y; }, 0)) / 2;
    function zoneTip() {
      const tip = $('.dm-ztip');
      if (!zEdit.poly) { tip.textContent = T.hasFloors ? 'Draw a loop around your unit with your finger or mouse. It counts on every floor.' : 'Draw a loop around your unit with your finger or mouse.'; return; }
      const per = new Map();
      for (const s of T.spots) { const ms = spotTime.get(s) || 0; if (!s.out && ms >= 60000 && inside([s.x, s.y], zEdit.poly)) per.set(s.z, (per.get(s.z) || 0) + ms); }
      tip.textContent = per.size
        ? `Inside it on ${D.title}: ${[...per].sort((a, b) => a[0] - b[0]).map(([f, ms]) => `${floorName(f)} ${dur(ms)}`).join(' · ')}. Your day will start when you first reach it.`
        : 'Nothing from this day falls inside that loop. Draw around the ink pools where you work.';
    }
    function zoneSync() {
      $('.dm-zsave').disabled = !zEdit.poly; $('.dm-zredo').hidden = !zEdit.poly; $('.dm-zclear').hidden = !(opts.zone && opts.zone.poly);
      zoneTip();
    }
    function enterZone() {
      root.classList.add('zone'); const pnl = $('.dm-zone'); pnl.hidden = false;
      $('.dm-zname input').value = (opts.zone && opts.zone.name) || '';
      zoneSync(); resize();
    }
    function zoneFinish() {
      const st = zEdit.stroke; zEdit.stroke = null;
      if (!st || st.length < 6) return;
      let pts = simplify(st.map(([x, y]) => toWorld(x, y)), 0.8);
      if (pts.length > 3 && hyp(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1.5) pts = pts.slice(0, -1);
      if (pts.length < 3 || polyArea(pts) < 20) { $('.dm-ztip').textContent = 'That was too small to be an area. Draw a loop around your unit.'; return; }
      zEdit.poly = pts; zoneSync();
    }
    function zoneSave() {
      if (!zEdit.poly) return;
      const lat0 = D.site.lat, lng0 = D.site.lng, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574;
      const poly2 = zEdit.poly.map(([x, y]) => [+(lat0 + y / ky).toFixed(6), +(lng0 + x / kx).toFixed(6)]);
      const name = $('.dm-zname input').value.trim().replace(/\s+/g, ' ').slice(0, 28) || 'Work area';
      if (opts.onSaveZone) opts.onSaveZone({ name, poly: poly2 });
      close();
    }
    $('.dm-zsave').addEventListener('click', zoneSave);
    $('.dm-zredo').addEventListener('click', () => { zEdit.poly = null; zoneSync(); });
    $('.dm-zclear').addEventListener('click', () => { if (opts.onSaveZone) opts.onSaveZone(null); close(); });
    $('.dm-zname input').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); zoneSave(); } });

    /* tilting the phone, or dragging, to look around */
    const DOE = window.DeviceOrientationEvent, coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
    const needPerm = !!(DOE && typeof DOE.requestPermission === 'function');
    function onOrient(e) {
      if (e.beta == null || e.gamma == null) return;
      const tb = $('.dm-tilt'); if (tb.hidden) tb.hidden = false;
      if (!tiltOn) return;
      let b = e.beta, g = e.gamma;
      const ang = screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : (window.orientation || 0);
      if (ang === 90) [b, g] = [-g, b]; else if (ang === 270 || ang === -90) [b, g] = [g, -b]; else if (ang === 180) [b, g] = [-b, -g];
      if (!tiltBase) tiltBase = { b, g };
      // the resting angle slowly follows the phone, so holding it still at any angle settles the view
      tiltBase.b += (b - tiltBase.b) * 0.004; tiltBase.g += (g - tiltBase.g) * 0.004;
      dev.yaw = clamp((g - tiltBase.g) * 0.014, -0.5, 0.5);
      dev.pitch = clamp((b - tiltBase.b) * 0.012, -0.35, 0.35);
    }
    // iPhones ask before sharing motion, so tilting starts off there and the button asks. Chrome has the same
    // call but answers yes without asking, so there tilting simply starts on (unless reduced motion is set).
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    function tiltQuietly() {
      if (reduceMotion || tiltOn) return;
      Promise.resolve().then(() => DOE.requestPermission()).then(r => {
        if (r !== 'granted' || closed) return;
        window.removeEventListener('deviceorientation', onOrient); window.addEventListener('deviceorientation', onOrient);
        tiltOn = true; tiltBase = null; syncUI();
      }).catch(() => { $('.dm-tilt').hidden = false; });
    }
    if (DOE && coarse) {
      if (needPerm && isIOS) $('.dm-tilt').hidden = false;
      else if (needPerm) tiltQuietly();                                   // the button shows once a reading arrives
      else { tiltOn = !reduceMotion; window.addEventListener('deviceorientation', onOrient); }
    }
    $('.dm-tilt').addEventListener('click', async () => {
      if (tiltOn) { tiltOn = false; dev.yaw = dev.pitch = 0; tiltBase = null; syncUI(); return; }
      if (needPerm) {
        try {
          const r = await DOE.requestPermission();
          if (r !== 'granted') { note('Motion access was turned down, so tilting is off.'); setTimeout(() => note(''), 4000); return; }
        } catch (e) { note('Tilting isn’t available here.'); setTimeout(() => note(''), 4000); return; }
        window.removeEventListener('deviceorientation', onOrient); window.addEventListener('deviceorientation', onOrient);
      }
      tiltOn = true; tiltBase = null; syncUI();
    });
    cv.addEventListener('pointerdown', e => {
      if (!zoneMode) return;
      zEdit.id = e.pointerId; zEdit.stroke = [[e.clientX - root.getBoundingClientRect().left, e.clientY - root.getBoundingClientRect().top]];
      try { cv.setPointerCapture(e.pointerId); } catch (er) { /* fine without capture */ }
    });
    cv.addEventListener('pointermove', e => {
      if (!zoneMode || !zEdit.stroke || e.pointerId !== zEdit.id) return;
      const rb = root.getBoundingClientRect(), x = e.clientX - rb.left, y = e.clientY - rb.top, lp = zEdit.stroke[zEdit.stroke.length - 1];
      if (hyp(x - lp[0], y - lp[1]) >= 3) zEdit.stroke.push([x, y]);
    });
    const zoneUp = e => { if (zoneMode && e.pointerId === zEdit.id) zoneFinish(); };
    cv.addEventListener('pointerup', zoneUp); cv.addEventListener('pointercancel', e => { if (zoneMode && e.pointerId === zEdit.id) zEdit.stroke = null; });
    cv.addEventListener('pointerdown', e => { if (zoneMode) return; drag.on = true; drag.id = e.pointerId; drag.x = e.clientX; drag.y = e.clientY; drag.y0 = drag.yaw; drag.p0 = drag.pitch; drag.moved = false; });
    cv.addEventListener('pointermove', e => {
      if (zoneMode || !drag.on || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) { if (hyp(dx, dy) < 8) return; drag.moved = true; try { cv.setPointerCapture(e.pointerId); } catch (er) { /* fine without capture */ } }
      drag.yaw = clamp(drag.y0 + dx * 0.006, -0.9, 0.9); drag.pitch = clamp(drag.p0 + dy * 0.004, -0.45, 0.45);
    });
    const endDrag = e => { if (e.pointerId === drag.id) drag.on = false; };
    cv.addEventListener('pointerup', endDrag); cv.addEventListener('pointercancel', endDrag);

    const onResize = () => resize();
    window.addEventListener('resize', onResize);
    $('.dm-x').addEventListener('click', () => requestClose());
    $('.dm-done').addEventListener('click', () => { afterClose = opts.onDone || null; requestClose(); });
    $('.dm-replay').addEventListener('click', () => { seek(0); play(); });
    $('.dm-save').addEventListener('click', startRecording);
    $('.dm-play').addEventListener('click', () => (playing ? pause() : play()));
    $('.dm-snd').addEventListener('click', () => { soundOn = !soundOn; lsSet('tos.sound', soundOn ? 'on' : 'off'); if (soundOn && Sound.ensure()) Sound.scratch(); syncUI(); });
    $('.dm-mic').addEventListener('click', () => { if (soundOn) Sound.ensure(); listen(); });
    $('.dm-open').addEventListener('click', () => passGate('tap'));
    $('.dm-bar input').addEventListener('input', e => { if (recorder) return; pause(); seek(+e.target.value / 1000 * TOTAL); draw(); });
    cv.addEventListener('click', () => {
      if (drag.moved) { drag.moved = false; return; }      // that was a drag, not a tap
      if (recorder || drainAt || zoneMode) return;
      if (gated) { passGate('tap'); return; }
      if (p < INTRO && playing) { seek(INTRO); return; }
      playing ? pause() : play();
    });
    root.addEventListener('keydown', e => {
      if (e.target.matches && e.target.matches('input[type=text]')) { if (e.key === 'Escape') requestClose(); return; }
      if (zoneMode) { if (e.key === 'Escape') requestClose(); return; }
      if (e.key === 'Escape') requestClose();
      else if (gated && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) { e.preventDefault(); passGate('tap'); }
      else if (e.key === ' ' && !gated) { e.preventDefault(); playing ? pause() : play(); }
    });

    /* start: ask once about the map, then ink it in */
    async function begin() {
      setGeo(null); resize();
      // the map is centred on where the day was actually spent, which can be a block away from Google's pin
      const cLat = D.site.lat + T.centre.y / 110574, cLng = D.site.lng + T.centre.x / (111320 * Math.cos(D.site.lat * Math.PI / 180));
      const cacheKey = `${cLat.toFixed(3)},${cLng.toFixed(3)}`;
      let osm = opts.cache ? await opts.cache.get(cacheKey).catch(() => null) : null;
      let choice = opts.osm ? opts.osm() : null;
      if (!osm && choice == null && !opts.noAsk) {
        choice = await new Promise(res => {
          const c = $('.dm-card'); c.hidden = false;
          c.innerHTML = `<h3>Draw the streets and buildings?</h3><p>This asks OpenStreetMap for the map of this area. Only the area is sent, never your timeline, and the map is kept on this phone.</p><div class="row"><button type="button" class="primary" data-a="yes">Draw the map</button><button type="button" data-a="no">Plain parchment</button></div>`;
          c.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; c.hidden = true; res(b.dataset.a); }, { once: false });
        });
        if (opts.setOsm) opts.setOsm(choice);
      }
      if (!osm && choice === 'yes') {
        const c = $('.dm-card'); c.hidden = false; c.innerHTML = '<h3>Inking the map…</h3><p>Fetching streets and buildings from OpenStreetMap.</p>';
        try { osm = await fetchOSM(cLat, cLng); if (opts.cache) opts.cache.set(cacheKey, osm).catch(() => {}); }
        catch (e) { osm = null; note('Couldn’t reach OpenStreetMap, so it’s plain parchment this time.'); setTimeout(() => note(''), 5000); }
        c.hidden = true;
      }
      if (closed) return;
      if (D.noAlt) { note('Import a fresh Timeline export to see which floor you were on.'); setTimeout(() => note(''), 6000); }
      setGeo(osm); fitCache = null; reset(); p = 0;
      if (T.zoneXY) zoneW = wobble(T.zoneXY.concat([T.zoneXY[0]]), 31, 0.35, 2);
      if (zoneMode) { enterZone(); raf = requestAnimationFrame(frame); root.tabIndex = -1; root.focus({ preventScroll: true }); return; }
      draw();
      if (opts.at != null) { seek(opts.at); }
      if (opts.gate === false || opts.at != null || opts.paused) { if (!opts.paused) play(); else syncUI(); }
      else showGate();
      raf = requestAnimationFrame(frame);
      root.tabIndex = -1; root.focus({ preventScroll: true });
    }
    begin();
    return { close, requestClose, seek: t => { passGate('api'); seek(t); draw(); }, total: TOTAL, _proj: (x, y, z = 0) => [X(x, y), Y(x, y, z)], pause, play: () => (gated ? passGate('tap') : play()), _T: T, get p() { return p; },
      _dbg: () => ({ W, H, NF, bld: bld && { w: bld.w, d: bld.d, cx: bld.cx, cy: bld.cy, rot: bld.rot, part: !!bld.part, n: bld.p.length }, cam: Object.assign({}, cam), view: view(1),
        gated, playing, zone: zoneMode ? { poly: zEdit.poly, drawing: !!zEdit.stroke } : null, oath: Object.assign({}, oath), look: Object.assign({}, look), dev: Object.assign({}, dev), tiltOn, soundOn, sounds: Object.assign({}, Sound.count), audio: Sound.state(), draining: !!drainAt, listening: !!speech }) };
  }

  window.DayMap = { open, build };
})();
