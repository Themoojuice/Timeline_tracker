/* Time on Site · sample day
   A made-up doctor's made-up day in a made-up hospital, so anyone can see the replay without
   importing anything. None of this is anyone's real data: the "hospital", the streets and the
   town are invented, and the spot on the globe is open water in the Coral Sea. */
(function () {
  'use strict';

  const LAT0 = -17.42, LNG0 = 149.87;                       // open sea: nothing real is here
  const KY = 110574, KX = 111320 * Math.cos(LAT0 * Math.PI / 180);
  const ll = ([x, y]) => [+(LAT0 + y / KY).toFixed(6), +(LNG0 + x / KX).toFixed(6)];
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const NAME = 'St Unpaid’s Hospital';

  // the hospital: a spine along the north with three wings reaching south (metres, x east, y north)
  const HOSPITAL = [[-44, 22], [44, 22], [44, -24], [28, -24], [28, 4], [8, 4], [8, -24], [-8, -24], [-8, 4], [-28, 4], [-28, -24], [-44, -24], [-44, 22]];

  /* ---------- the town, in the same shape OpenStreetMap data is kept in ---------- */
  function osm() {
    const R = rng(1847);
    const b = [], r = [], g = [], s = [], c = [], a = [];
    const B = (p, n = '', l = 0) => b.push({ p: p.map(ll), n, l });
    const road = (p, k, n = '') => r.push({ p: p.map(ll), k, n: k ? n : '' });

    B(HOSPITAL, NAME, 3);
    B(rect(80, -4, 106, 20), 'Pathology', 2);
    B(rect(-70, 28, -50, 42), 'Car park', 4);
    B(rect(12, -72, 34, -58), 'Café Rounds', 1);
    B(rect(48, -74, 70, -58));
    B(rect(-20, -76, 2, -60));
    a.push({ p: rect(-72, -40, 72, 46).map(ll), n: NAME });

    // streets
    road([[-1300, -46], [330, -46]], 3, 'Inkwell Road');
    road([[-78, -620], [-78, 920]], 2, 'Quill Street');
    road([[-78, 48], [330, 48]], 2, 'Parchment Lane');
    road([[330, -620], [330, 920]], 2, 'Low Tide Parade');
    road([[-1300, 150], [-78, 150]], 2, 'Handover Street');
    road([[-1300, -170], [-78, -170]], 2, 'Pager Close');
    road([[-340, -620], [-340, 920]], 2, 'Locum Lane');
    road([[-1300, 300], [330, 300]], 2, 'Roster Road');
    road([[-60, -46], [-60, -32], [60, -32], [60, -46]], 1, 'Night Shift Way');
    road([[0, -32], [0, -26]], 1);
    road([[0, 48], [0, 26]], 1);
    road([[-50, 48], [-50, 42]], 1);
    // paths through the gardens
    road([[120, 60], [190, 140], [300, 250]], 0);
    road([[120, 250], [200, 150], [300, 70]], 0);
    road([[106, 8], [140, 30], [160, 48]], 0);

    // the gardens, the beach and the sea
    g.push({ p: rect(118, 58, 318, 290).map(ll), n: 'Fob Watch Gardens' });
    g.push({ p: rect(-150, -40, -96, 30).map(ll), n: '' });
    const shore = [];
    for (let y = -640; y <= 940; y += 40) shore.push([352 + Math.sin(y / 70) * 6 + Math.sin(y / 23) * 2, y]);
    c.push({ p: shore.map(ll) });
    s.push({ p: [[338, -640], ...shore, [338, 940]].map(ll) });

    // houses: rows along the residential streets, slightly irregular so it reads as hand drawn
    const lots = (x0, x1, y, side) => {
      for (let x = x0; x < x1; x += 15 + R() * 6) {
        if (R() < 0.12) continue;
        const w = 9 + R() * 4, d = 11 + R() * 5, set = 6 + R() * 3;
        const y0 = side > 0 ? y + set : y - set - d;
        B(rect(x, y0, x + w, y0 + d));
      }
    };
    // (each run of lots stops short of the cross streets: Locum Lane at x = -340, Quill Street at x = -78)
    const WEST = [[-620, -360], [-325, -100]];
    for (const y of [150, -170, 300]) for (const [x0, x1] of WEST) { lots(x0, x1, y, 1); lots(x0, x1, y, -1); }
    lots(-66, 100, 300, 1); lots(-66, 100, 300, -1);
    lots(-66, 100, 48, 1);
    for (const [x0, x1] of [[-620, -360], [-325, -165]]) lots(x0, x1, -46, 1);
    for (const [x0, x1] of [[-620, -360], [-325, -100], [80, 316]]) lots(x0, x1, -46, -1);
    return { b, r, w: [], c, g, s, a };
  }

  /* ---------- the day ---------- */
  // Wi-Fi access points the phone hears, each with its floor (metres, x east, y north)
  const AP = {
    door: [0, 17, 0], handover: [-20, 14, 1], wardW: [-36, -12, 2], cafe: [22, -65, 0], wardE: [36, -12, 2],
    path: [93, 8, 0], office: [-12, 16, 2], ed: [0, -17, 0], family: [22, 12, 1]
  };
  const BASE_ALT = 12.0, FLOOR_H = 4.2;

  function day() {
    const R = rng(77);
    const off = 600;                                          // AEST, UTC+10
    const midnight = Date.UTC(2026, 11, 6, 14, 0);              // Monday 7 Dec 2026, 00:00 local
    const at = (h, m, sec = 0) => midnight + ((h * 60 + m) * 60 + sec) * 1000;
    const fixes = [];
    const wifi = (t, [x, y, fl], out) => {
      const j = () => (R() - 0.5) * 3;
      const [la, ln] = ll([x + j(), y + j()]);
      fixes.push([t, la, ln, Math.round(12 + R() * 16), +(BASE_ALT + (out ? 0 : fl * FLOOR_H) + (R() - 0.5) * 0.4).toFixed(1), 'W', null]);
    };
    // a stay: Wi-Fi fixes every minute or three, the first and last pinned to the ends
    const stay = (name, h0, m0, h1, m1) => {
      const a = at(h0, m0), b = at(h1, m1), ap = AP[name], out = name === 'cafe' || name === 'path';
      wifi(a, ap, out);
      for (let t = a + (70 + R() * 110) * 1000; t < b - 50000; t += (70 + R() * 130) * 1000) wifi(t, ap, out);
      wifi(b, ap, out);
    };
    // riding: GPS fixes every few seconds along a route
    const ride = (pts, t0, speed) => {
      let t = t0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.round(L / (speed * 7)));
        for (let k = 0; k < n; k++) {
          const u = k / n, [la, ln] = ll([x0 + (x1 - x0) * u + (R() - 0.5) * 4, y0 + (y1 - y0) * u + (R() - 0.5) * 4]);
          fixes.push([Math.round(t), la, ln, Math.round(4 + R() * 5), null, 'G', +(speed + (R() - 0.5)).toFixed(1)]);
          t += (L / n / speed) * 1000;
        }
      }
      return t;
    };
    const IN = [[-560, 150], [-78, 150], [-78, 48], [0, 48], [0, 30]];
    const ARRIVE = at(7, 51);
    const tIn = ARRIVE - 40000 - (IN.reduce((sum, q, i) => sum + (i ? Math.hypot(q[0] - IN[i - 1][0], q[1] - IN[i - 1][1]) : 0), 0) / 5.6) * 1000;
    ride(IN, tIn, 5.6);

    stay('door', 7, 51, 7, 53);
    stay('handover', 7, 56, 8, 20);       // handover
    stay('wardW', 8, 24, 10, 3);          // ward round, west wing
    stay('cafe', 10, 8, 10, 20);          // coffee across the road
    stay('wardE', 10, 25, 12, 40);        // east wing
    stay('path', 12, 45, 13, 5);          // over to Pathology
    stay('office', 13, 10, 15, 20);       // discharge summaries
    stay('ed', 15, 24, 16, 10);           // a consult in the emergency department, past rostered finish
    stay('family', 16, 14, 16, 40);       // family meeting
    stay('wardW', 16, 44, 17, 49);        // a late admission
    stay('door', 17, 53, 17, 56);
    const LEAVE = at(17, 57);
    ride([[0, 30], [0, 48], [-78, 48], [-78, 300], [-640, 300]], LEAVE + 30000, 5.8);

    fixes.sort((p, q) => p[0] - q[0]);
    return {
      key: 'sample', title: 'A sample Monday', name: 'Dr A. Sample',
      site: { lat: LAT0, lng: LNG0 }, off, t0: ARRIVE - 12 * 60000, t1: LEAVE + 12 * 60000, stints: [[ARRIVE, LEAVE]],
      rs: at(8, 0), re: at(16, 0), fixes, floorBase: BASE_ALT,
      floorModes: [{ alt: BASE_ALT, floor: 0 }, { alt: BASE_ALT + FLOOR_H, floor: 1 }, { alt: BASE_ALT + 2 * FLOOR_H, floor: 2 }],
      noAlt: false, otMins: Math.round((LEAVE - at(16, 0)) / 60000), countEarly: false, seconds: 38
    };
  }

  window.TOSDemo = { day, osm };
})();
