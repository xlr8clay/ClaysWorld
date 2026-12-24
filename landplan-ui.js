/* Land plan mode of the 3D Earth page: draw homes, commercial and mixed-use sites, parking, roads, open space,
   ponds, golf holes and airfield pieces on the generated terrain, and see them with a realistic look.
   The page (earth3d.html) hands in everything this file may touch as `api`; the maths is in landplan-core.js.
   Ground uses are painted into the terrain's texture; buildings, trees, cars and water are 3D objects on it.
   Site coordinates are metres east and north of the centre of the square; the scene uses (x, up, -north). */
(function (root) {
  'use strict';
  root.LandPlanUI = function (api) {
    const { THREE, C, $, esc, num, clamp, scene, world, camera, controls, renderer, sun, hemi } = api, LP = root.LandPlanCore;
    const FT = 0.3048, AC = 4046.8564224, CY = 0.764554858, SF = 0.09290304;
    const KEY = 'site-terrain-3d-plans';

    // ---------------------------------------------------------------- what can be drawn
    // kind: area (closed outline), line (centreline with any number of points), line2 (two points, ends itself).
    // Settings are stored in metres; `as` says how one is shown: len (ft or m), yd (yd or m), pct, n, perac.
    const TYPES = {
      res: { name: 'Homes', kind: 'area', color: '#e0b84c', p: { w: 60 * FT, d: 120 * FT, stories: 2 }, ui: [['w', 'Lot width', 'len', 5], ['d', 'Lot depth', 'len', 5], ['stories', 'Stories', 'n', 1, 1, 3]] },
      com: { name: 'Commercial', kind: 'area', color: '#d0553a', p: { cov: 25, stories: 1 }, ui: [['cov', 'Building coverage', 'pct', 5, 5, 90], ['stories', 'Stories', 'n', 1, 1, 12]] },
      mix: { name: 'Mixed use', kind: 'area', color: '#9a63c0', p: { cov: 60, stories: 4 }, ui: [['cov', 'Building coverage', 'pct', 5, 5, 90], ['stories', 'Stories', 'n', 1, 2, 20]] },
      park: { name: 'Parking', kind: 'area', color: '#7a8087', p: {}, ui: [] },
      road: { name: 'Road', kind: 'line', color: '#3c4044', p: { width: 24 * FT, walks: 1 }, ui: [['width', 'Pavement width', 'len', 2], ['walks', 'Sidewalks (0 or 1)', 'n', 1, 0, 1]] },
      open: { name: 'Open space', kind: 'area', color: '#4c9a58', p: { trees: 30 }, ui: [['trees', 'Trees', 'perac', 5, 0, 200]] },
      pond: { name: 'Pond', kind: 'area', color: '#2f74b8', p: { depth: 6 * FT }, ui: [['depth', 'Depth', 'len', 1]] },
      golf: { name: 'Golf hole', kind: 'line', color: '#6fbf6a', p: { fw: 35 * LP.YD }, ui: [['fw', 'Fairway width', 'yd', 5]] },
      rwy: { name: 'Runway', kind: 'line2', color: '#23262a', p: { width: 100 * FT }, ui: [['width', 'Width', 'len', 5]] },
      twy: { name: 'Taxiway', kind: 'line', color: '#55595e', p: { width: 50 * FT }, ui: [['width', 'Width', 'len', 5]] },
      apron: { name: 'Apron', kind: 'area', color: '#b9bbb6', p: {}, ui: [] },
      hangar: { name: 'Hangar', kind: 'area', color: '#8fa3b5', p: { height: 30 * FT }, ui: [['height', 'Height', 'len', 2]] }
    };
    const GROUPS = [['res', 'com', 'mix', 'park', 'road', 'open', 'pond'], ['golf'], ['rwy', 'twy', 'apron', 'hangar']];

    let on = false, areas = [], sel = null, draw = null, look = 'real', hour = 15, showGrading = true, seq = 1;
    let gen = [], gradeRes = null, zP = null, totals = null;
    const G = () => api.site();
    const uk = () => api.uk(), U = () => api.U(), metric = () => api.unit() === 'm';

    // ---------------------------------------------------------------- units for the panel
    const shown = (as, v) => (as === 'len' ? v * uk() : as === 'yd' ? (metric() ? v : v / LP.YD) : as === 'perac' ? (metric() ? v * 1e4 / AC : v) : v);
    const stored = (as, v) => (as === 'len' ? v / uk() : as === 'yd' ? (metric() ? v : v * LP.YD) : as === 'perac' ? (metric() ? v * AC / 1e4 : v) : v);
    const unitOf = (as) => (as === 'len' ? U() : as === 'yd' ? (metric() ? 'm' : 'yd') : as === 'pct' ? '%' : as === 'perac' ? (metric() ? 'per ha' : 'per ac') : '');
    const fArea = (m2) => api.fmtArea(m2);
    const fFloor = (m2) => (metric() ? num(Math.round(m2)) + ' m²' : num(Math.round(m2 / SF)) + ' sf');
    const fVol = (m3) => (metric() ? num(Math.round(m3)) + ' m³' : num(Math.round(m3 / CY)) + ' CY');
    const fLen = (m) => num(Math.round(m * uk())) + ' ' + U();

    // ---------------------------------------------------------------- keeping the plan with its site
    function load() {
      areas = []; sel = null; seq = 1;
      try {
        const all = JSON.parse(localStorage.getItem(KEY) || '{}'), rec = all[api.siteKey()];
        if (Array.isArray(rec)) for (const a of rec) {
          if (!TYPES[a.type] || !Array.isArray(a.ll)) continue;
          areas.push({ id: seq++, type: a.type, pts: a.ll.map(([la, lo]) => api.fromLL(la, lo)), p: Object.assign({}, TYPES[a.type].p, a.p || {}) });
        }
      } catch (e) { /* a plan that cannot be read is treated as none */ }
    }
    function save() {
      try {
        const all = JSON.parse(localStorage.getItem(KEY) || '{}'), k = api.siteKey();
        if (areas.length) all[k] = areas.map((a) => ({ type: a.type, ll: a.pts.map(([x, y]) => api.toLL(x, y).map((v) => +v.toFixed(7))), p: a.p })); else delete all[k];
        const keys = Object.keys(all); while (keys.length > 12) delete all[keys.shift()];
        localStorage.setItem(KEY, JSON.stringify(all));
      } catch (e) { /* storage full or off: the plan lasts for this visit */ }
    }

    // ---------------------------------------------------------------- one area's layout and numbers
    // Seeded so trees and cars stay where they are between redraws.
    const rng = (seed) => () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    function compute(a) {
      const t = TYPES[a.type], p = a.p, g = { a, key: '', imperv: 0, area: 0, pad: null, trees: [], cars: [] }, R = rng(a.id * 7919 + 13);
      if (t.kind === 'area') { g.poly = a.pts; g.area = LP.area(a.pts); }
      if (a.type === 'res') {
        g.lots = LP.lots(a.pts, { w: Math.max(6, p.w), d: Math.max(10, p.d) });
        g.houses = g.lots.map((lot) => {
          const hw = Math.min(lot.w - 6, lot.w * 0.66, 15), hd = Math.min(lot.d * 0.3, 12), off = lot.front * (lot.d / 2 - Math.min(7.5, lot.d * 0.2) - hd / 2), c = Math.cos(lot.ang), s = Math.sin(lot.ang);
          const hx = lot.x - s * off, hy = lot.y + c * off, front = lot.front * lot.d / 2, dx0 = (R() < 0.5 ? -1 : 1) * (hw / 2 - 2.2);
          // the driveway runs from the house to the front of the lot
          const drive = [[dx0 - 1.6, off], [dx0 + 1.6, off], [dx0 + 1.6, front], [dx0 - 1.6, front]].map(([u, v]) => [lot.x + u * c - v * s, lot.y + u * s + v * c]);
          g.trees.push([lot.x - s * (-lot.front * lot.d * 0.33) + c * (R() - 0.5) * lot.w * 0.5, lot.y + c * (-lot.front * lot.d * 0.33) + s * (R() - 0.5) * lot.w * 0.5, 7 + R() * 5, R() < 0.25 ? 1 : 0]);
          return { x: hx, y: hy, ang: lot.ang, w: hw, d: hd, h: clamp(Math.round(p.stories), 1, 3) * 3, drive, tint: R(), roof: R() };
        });
        g.units = g.lots.length; g.key = `${g.lots.length} lots`;
        g.imperv = g.houses.reduce((s2, h) => s2 + h.w * h.d + LP.area(h.drive), 0);
      } else if (a.type === 'com' || a.type === 'mix') {
        g.foot = LP.footprint(a.pts, p.cov / 100); g.footArea = LP.area(g.foot);
        g.stories = Math.max(a.type === 'mix' ? 2 : 1, Math.round(p.stories));
        g.gfa = g.footArea * g.stories; g.far = g.gfa / g.area;
        // stalls are laid out over the whole site, then the ones under or against the building are dropped
        g.stalls = LP.stalls(a.pts).filter((s2) => !LP.inPoly(s2.x, s2.y, g.foot) && LP.distToEdge(s2.x, s2.y, g.foot) > 7.5);
        g.units = a.type === 'mix' ? Math.floor(g.footArea * (g.stories - 1) * 0.85 / (900 * SF)) : 0;
        g.retail = a.type === 'mix' ? g.footArea : g.gfa;
        g.key = a.type === 'mix' ? `${g.units} units` : `FAR ${g.far.toFixed(2)}`;
        g.imperv = g.area * 0.9; g.pad = { poly: a.pts, mode: 'flat' };
      } else if (a.type === 'park') {
        g.stalls = LP.stalls(a.pts); g.key = `${g.stalls.length} stalls`; g.imperv = g.area; g.pad = { poly: a.pts, mode: 'plane' };
      } else if (a.type === 'road') {
        g.len = LP.lineLength(a.pts); g.ribbon = LP.ribbon(a.pts, p.width); g.walk = p.walks >= 0.5 ? LP.ribbon(a.pts, p.width + 2 * (1.2 + 1.8)) : null;
        g.area = LP.area(g.walk || g.ribbon); g.imperv = g.len * (p.width + (g.walk ? 3.6 : 0)); g.key = fLen(g.len);
        for (const q of LP.walk(a.pts, 14, 7)) for (const sd of [-1, 1]) g.trees.push([q[0] - q[3] * sd * (p.width / 2 + 5.5), q[1] + q[2] * sd * (p.width / 2 + 5.5), 8 + R() * 4, 0]);
      } else if (a.type === 'open') {
        const n = Math.min(1500, Math.round(g.area / AC * p.trees)), [x0, y0, x1, y1] = LP.bbox(a.pts);
        for (let i = 0, tries = 0; i < n && tries < n * 30; tries++) { const x = x0 + R() * (x1 - x0), y = y0 + R() * (y1 - y0); if (LP.inPoly(x, y, a.pts) && LP.distToEdge(x, y, a.pts) > 3) { g.trees.push([x, y, 8 + R() * 9, R() < 0.3 ? 1 : 0]); i++; } }
        g.key = fArea(g.area);
      } else if (a.type === 'pond') {
        g.key = fArea(g.area); g.pad = { poly: a.pts, mode: 'pond', depth: Math.max(0.5, p.depth) };
      } else if (a.type === 'golf') {
        g.hole = LP.golfHole(a.pts, { fw: Math.max(15, p.fw) }); g.len = LP.lineLength(a.pts);
        g.rough = LP.ribbon(a.pts, p.fw + 46); g.area = LP.area(g.rough);
        g.key = `Par ${g.hole.par} · ${metric() ? Math.round(g.len) + ' m' : Math.round(g.hole.yards) + ' yd'}`;
        const clear = (x, y) => !(g.hole.fairway && LP.inPoly(x, y, g.hole.fairway)) && !LP.inPoly(x, y, g.hole.green) && LP.distToEdge(x, y, g.hole.green) > 9 && Math.hypot(x - g.hole.teeAt[0], y - g.hole.teeAt[1]) > 14;
        for (const q of LP.walk(a.pts, 11, 0)) for (const sd of [-1, 1]) { const o = p.fw / 2 + 7 + R() * 16, x = q[0] - q[3] * sd * o + (R() - 0.5) * 6, y = q[1] + q[2] * sd * o + (R() - 0.5) * 6; if (R() < 0.75 && clear(x, y)) g.trees.push([x, y, 9 + R() * 10, R() < 0.45 ? 1 : 0]); }
      } else if (a.type === 'rwy' || a.type === 'twy') {
        const line = a.type === 'rwy' ? [a.pts[0], a.pts[a.pts.length - 1]] : a.pts;
        g.line = line; g.len = LP.lineLength(line); g.ribbon = LP.ribbon(line, p.width); g.area = LP.area(g.ribbon); g.imperv = g.area;
        g.pad = { poly: LP.ribbon(line, p.width + (a.type === 'rwy' ? 12 : 6)), mode: 'plane' };
        if (a.type === 'rwy') { g.nums = LP.runwayNumbers(line); g.key = `${g.nums.start}/${g.nums.end} · ${fLen(g.len)}`; } else g.key = fLen(g.len);
      } else if (a.type === 'apron') {
        g.key = fArea(g.area); g.imperv = g.area; g.pad = { poly: a.pts, mode: 'plane' };
      } else if (a.type === 'hangar') {
        g.foot = a.pts; g.footArea = g.area; g.gfa = g.area; g.key = fFloor(g.area); g.imperv = g.area; g.pad = { poly: a.pts, mode: 'flat' };
      }
      if (g.stalls) { const Rc = rng(a.id * 104729 + 7); g.cars = g.stalls.filter(() => Rc() < (a.type === 'park' ? 0.45 : 0.55)).map((s2) => [s2.x, s2.y, s2.ang + Math.PI / 2 + (Rc() < 0.5 ? Math.PI : 0), Rc()]); }
      return g;
    }

    // ---------------------------------------------------------------- everything, after any change
    let pending = 0;
    const later = () => { clearTimeout(pending); pending = setTimeout(rebuild, 120); };
    function rebuild() {
      const s = G(); if (!s || !on) return;
      gen = areas.map(compute);
      const grid = { cols: s.cols, rows: s.rows, dx: s.dx, dy: s.dy, x0: -s.W / 2, y0: -s.H / 2, z: s.z }, pads = gen.filter((g) => g.pad);
      gradeRes = LP.grade(grid, pads.map((g) => g.pad), 3); pads.forEach((g, i) => { g.grade = gradeRes.per[i]; });
      zP = showGrading ? gradeRes.zP : s.z;
      api.showSurface(zP);
      paint(); objects(); sumUp(); panel(); preview(); save();
    }
    const zS = (x, y) => { const s = G(); return C.bilinear(s, x + s.W / 2, y + s.H / 2, zP || s.z); };
    const Y = (x, y) => zS(x, y) - G().zMid;

    function sumUp() {
      const s = G(), by = {}, t = { site: s.area, by, lots: 0, units: 0, gfa: 0, stalls: 0, imperv: 0, holes: 0, yards: 0, par: 0, roads: 0, rwy: 0, cut: gradeRes.cut, fill: gradeRes.fill };
      for (const g of gen) {
        by[g.a.type] = (by[g.a.type] || 0) + g.area; t.imperv += g.imperv || 0;
        if (g.lots) t.lots += g.lots.length; t.units += g.units || 0; t.gfa += g.gfa || 0; if (g.stalls) t.stalls += g.stalls.length;
        if (g.hole) { t.holes++; t.yards += g.hole.yards; t.par += g.hole.par; }
        if (g.a.type === 'road') t.roads += g.len; if (g.a.type === 'rwy') t.rwy = Math.max(t.rwy, g.len);
      }
      totals = t;
    }

    // ---------------------------------------------------------------- the ground texture
    let tex = null, cv = null;
    const patCache = {};
    function pattern(ctx, name, rgb, spread, size) {
      if (!patCache[name]) {
        const c = document.createElement('canvas'); c.width = c.height = size || 96; const x = c.getContext('2d'), d = x.createImageData(c.width, c.height), R = rng(name.length * 977 + 5);
        for (let i = 0; i < d.data.length; i += 4) { const n = (R() - 0.5) * spread; d.data[i] = clamp(rgb[0] + n, 0, 255); d.data[i + 1] = clamp(rgb[1] + n * 1.1, 0, 255); d.data[i + 2] = clamp(rgb[2] + n * 0.8, 0, 255); d.data[i + 3] = 255; }
        x.putImageData(d, 0, 0); patCache[name] = c;
      }
      return ctx.createPattern(patCache[name], 'repeat');
    }
    function paint() {
      const s = G(), base = s.imagery;
      const cw = Math.max(s.W, s.H) <= 2600 ? 4096 : 2048, w = s.W >= s.H ? cw : Math.round(cw * s.W / s.H), h = s.H >= s.W ? cw : Math.round(cw * s.H / s.W);
      if (!cv) cv = document.createElement('canvas');
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; if (tex) { tex.dispose(); tex = null; } }
      const ctx = cv.getContext('2d'), k = w / s.W, X = (x) => (x + s.W / 2) * k, Yc = (y) => (s.H / 2 - y) * k;
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
      if (base) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(base, 0, 0, w, h); } else { ctx.fillStyle = pattern(ctx, 'ground', [118, 134, 98], 26); ctx.fillRect(0, 0, w, h); }
      const path = (p, close) => { ctx.beginPath(); p.forEach((q, i) => (i ? ctx.lineTo(X(q[0]), Yc(q[1])) : ctx.moveTo(X(q[0]), Yc(q[1])))); if (close !== false) ctx.closePath(); };
      const fill = (p, style, alpha) => { path(p); ctx.globalAlpha = alpha == null ? 1 : alpha; ctx.fillStyle = style; ctx.fill(); ctx.globalAlpha = 1; };
      const stroke = (p, style, wM, close, dash) => { path(p, close); ctx.strokeStyle = style; ctx.lineWidth = Math.max(1, wM * k); ctx.setLineDash(dash ? dash.map((v) => v * k) : []); ctx.stroke(); ctx.setLineDash([]); };
      const P = { asphalt: pattern(ctx, 'asphalt', [58, 60, 63], 16), runway: pattern(ctx, 'runway', [44, 46, 49], 14), concrete: pattern(ctx, 'concrete', [176, 174, 166], 12), lawn: pattern(ctx, 'lawn', [98, 128, 76], 20),
        rough: pattern(ctx, 'rough', [58, 100, 52], 26), green: pattern(ctx, 'green', [112, 176, 96], 8), sand: pattern(ctx, 'sand', [224, 208, 164], 12), meadow: pattern(ctx, 'meadow', [84, 128, 66], 30), water: 'rgb(24,58,70)' };
      // stripes a mower leaves, turned to run across the line of play
      const stripes = (ang, wM, c1, c2) => { const n = Math.max(4, Math.round(wM * k)), c = document.createElement('canvas'); c.width = 2 * n; c.height = 8; const x = c.getContext('2d'); x.fillStyle = c1; x.fillRect(0, 0, n, 8); x.fillStyle = c2; x.fillRect(n, 0, n, 8); const pt = ctx.createPattern(c, 'repeat'); pt.setTransform(new DOMMatrix().rotate(-ang * 180 / Math.PI)); return pt; };
      const order = { open: 0, golf: 1, pond: 2, res: 3, com: 4, mix: 4, park: 4, apron: 5, hangar: 6, twy: 7, rwy: 8, road: 9 };
      for (const g of gen.slice().sort((a, b) => order[a.a.type] - order[b.a.type])) {
        const a = g.a, p = a.p;
        if (a.type === 'open') { fill(g.poly, P.meadow, 0.82); }
        else if (a.type === 'pond') { fill(g.poly, P.water); stroke(g.poly, 'rgba(70,84,60,.7)', 1.2); }
        else if (a.type === 'res') {
          fill(g.poly, P.lawn, 0.74);
          for (const lot of g.lots) stroke(lot.corners, 'rgba(240,240,230,.2)', 0.12);
          for (const hs of g.houses) fill(hs.drive, P.concrete);
        } else if (a.type === 'com' || a.type === 'mix' || a.type === 'park') {
          fill(g.poly, P.asphalt); stroke(g.poly, 'rgb(150,150,144)', 0.3);
          ctx.strokeStyle = 'rgba(240,240,235,.9)'; ctx.lineWidth = Math.max(1, 0.12 * k); ctx.beginPath();
          for (const st of g.stalls) { const c = st.corners; ctx.moveTo(X(c[0][0]), Yc(c[0][1])); ctx.lineTo(X(c[3][0]), Yc(c[3][1])); ctx.moveTo(X(c[1][0]), Yc(c[1][1])); ctx.lineTo(X(c[2][0]), Yc(c[2][1])); }
          ctx.stroke();
          if (g.foot) { fill(LP.scalePoly(g.foot, 1.06), P.concrete); }
        } else if (a.type === 'apron') {
          fill(g.poly, P.concrete); ctx.save(); path(g.poly); ctx.clip();
          const f = LP.frame(g.poly), [x0, y0, x1, y1] = LP.bbox(f.local); ctx.strokeStyle = 'rgba(90,90,86,.45)'; ctx.lineWidth = Math.max(1, 0.08 * k); ctx.beginPath();
          for (let u = Math.ceil(x0 / 7.5) * 7.5; u < x1; u += 7.5) { const A = f.from([u, y0]), B = f.from([u, y1]); ctx.moveTo(X(A[0]), Yc(A[1])); ctx.lineTo(X(B[0]), Yc(B[1])); }
          for (let v = Math.ceil(y0 / 7.5) * 7.5; v < y1; v += 7.5) { const A = f.from([x0, v]), B = f.from([x1, v]); ctx.moveTo(X(A[0]), Yc(A[1])); ctx.lineTo(X(B[0]), Yc(B[1])); }
          ctx.stroke(); ctx.restore();
        } else if (a.type === 'hangar') { fill(LP.scalePoly(g.poly, 1.08), P.concrete); }
        else if (a.type === 'road') {
          if (g.walk) fill(g.walk, P.concrete);
          if (g.walk) fill(LP.ribbon(a.pts, p.width + 2.4), P.lawn);
          fill(g.ribbon, P.asphalt);
          stroke(LP.ribbon(a.pts, p.width - 0.5), 'rgba(240,240,235,.85)', 0.12);
          stroke(a.pts, 'rgb(226,184,40)', 0.14, false, [3, 6]);
        } else if (a.type === 'golf') {
          const hole = g.hole, dir = LP.along(a.pts, g.len / 2), ang = Math.atan2(dir[3], dir[2]);
          fill(g.rough, P.rough, 0.6);
          if (hole.fairway) { const mow = stripes(ang + Math.PI / 2, 7, 'rgb(96,152,74)', 'rgb(108,166,84)'); fill(hole.fairway, mow); for (const cap of hole.caps) fill(cap, mow); }
          fill(hole.tee, stripes(ang, 1.5, 'rgb(104,164,84)', 'rgb(116,176,94)'));
          fill(LP.scalePoly(hole.green, 1.22), 'rgb(100,160,82)');
          fill(hole.green, stripes(ang + 0.6, 2.2, 'rgb(122,186,102)', 'rgb(132,196,110)'));
          for (const b of hole.bunkers) { fill(LP.scalePoly(b, 1.12), 'rgb(84,128,66)'); fill(b, P.sand); }
          ctx.beginPath(); ctx.arc(X(hole.pin[0]), Yc(hole.pin[1]), Math.max(1.5, 0.11 * k), 0, 6.3); ctx.fillStyle = '#111'; ctx.fill();
        } else if (a.type === 'twy') {
          fill(LP.ribbon(g.line, p.width + 6), P.asphalt, 0.85); fill(g.ribbon, P.asphalt);
          stroke(g.line, 'rgb(236,196,40)', 0.3, false);
        } else if (a.type === 'rwy') {
          const [A, B] = g.line, L = g.len, ux = (B[0] - A[0]) / L, uy = (B[1] - A[1]) / L, W2 = p.width / 2, at = (sA, o) => [A[0] + ux * sA - uy * o, A[1] + uy * sA + ux * o];
          fill(LP.ribbon(g.line, p.width + 12), P.asphalt, 0.9); fill(g.ribbon, P.runway);
          const box = (s0, s1, o0, o1) => fill([at(s0, o0), at(s1, o0), at(s1, o1), at(s0, o1)], 'rgb(238,238,232)');
          box(0, L, W2 - 0.9, W2); box(0, L, -W2, -W2 + 0.9);                                   // side stripes
          const bars = p.width >= 40 ? 12 : p.width >= 28 ? 8 : 4, bw = 1.8, gap = (p.width - 6 - bars * bw) / (bars + 1);
          for (const end of [0, 1]) for (let i = 0; i < bars; i++) { const o = -W2 + 3 + gap + i * (bw + gap), s0 = end ? L - 6 - 30 : 6; if (L > 200) box(s0, s0 + 30, o, o + bw); }
          for (let s0 = 90; s0 + 36 < L - 90; s0 += 60) box(s0, s0 + 36, -0.45, 0.45);           // centreline
          if (L > 900) for (const end of [0, 1]) { const s0 = end ? L - 300 - 45 : 300; box(s0, s0 + 45, W2 * 0.3, W2 * 0.3 + Math.min(6, p.width * 0.14)); box(s0, s0 + 45, -W2 * 0.3 - Math.min(6, p.width * 0.14), -W2 * 0.3); }
          // numbers, read by a pilot landing over that end
          const hN = Math.min(18, p.width * 0.4), brg = Math.atan2(ux, uy);
          const number = (txt, sA, flip) => { const c = at(sA, 0); ctx.save(); ctx.translate(X(c[0]), Yc(c[1])); ctx.rotate(brg + (flip ? Math.PI : 0)); ctx.fillStyle = 'rgb(238,238,232)'; ctx.font = `700 ${Math.round(hN * k)}px "Barlow Condensed", "Arial Narrow", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(txt, 0, 0); ctx.restore(); };
          if (L > 300) { number(g.nums.start, 50 + hN / 2, false); number(g.nums.end, L - 50 - hN / 2, true); }
        }
      }
      if (!tex) { tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); }
      tex.needsUpdate = true;
      api.setTerrainMap(look === 'real' ? tex : null);
    }

    // ---------------------------------------------------------------- 3D objects
    const objs = new THREE.Group(); objs.visible = false; world.add(objs);
    const drawGrp = new THREE.Group(); world.add(drawGrp);
    const mats = {};
    function canvasTex(w, h, fn, rx, ry) { const c = document.createElement('canvas'); c.width = w; c.height = h; fn(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (rx) t.repeat.set(rx, ry || 1); return t; }
    function materials() {
      if (mats.wall) return;
      // one bay of each facade; walls repeat it along their length and up their height
      mats.glass = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (x) => { x.fillStyle = '#2b3a44'; x.fillRect(0, 0, 128, 128); const g = x.createLinearGradient(0, 0, 0, 128); g.addColorStop(0, '#6f8ea3'); g.addColorStop(1, '#3d5567'); x.fillStyle = g; x.fillRect(5, 5, 118, 88); x.fillStyle = '#a9aeb0'; x.fillRect(0, 98, 128, 30); x.fillStyle = '#c9cdce'; x.fillRect(0, 0, 4, 128); x.fillRect(124, 0, 4, 128); x.fillRect(0, 96, 128, 3); }), roughness: 0.18, metalness: 0.55, envMapIntensity: 1.4, side: THREE.DoubleSide });
      mats.store = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (x) => { x.fillStyle = '#d8d2c4'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#27323a'; x.fillRect(8, 44, 112, 84); x.fillStyle = '#3d5564'; x.fillRect(12, 48, 50, 76); x.fillRect(66, 48, 50, 76); x.fillStyle = '#7a2e22'; x.fillRect(0, 26, 128, 16); x.fillStyle = '#bdb6a6'; x.fillRect(0, 0, 128, 6); }), roughness: 0.6, metalness: 0.1, side: THREE.DoubleSide });
      mats.flats = new THREE.MeshStandardMaterial({ map: canvasTex(128, 128, (x) => { x.fillStyle = '#c9b8a2'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#b8a690'; for (let i = 0; i < 128; i += 8) x.fillRect(0, i, 128, 1); x.fillStyle = '#2a343c'; x.fillRect(22, 30, 36, 62); x.fillRect(72, 30, 36, 62); x.fillStyle = '#566e7e'; x.fillRect(25, 33, 30, 28); x.fillRect(75, 33, 30, 28); x.fillStyle = '#e8e2d6'; x.fillRect(18, 92, 44, 5); x.fillRect(68, 92, 44, 5); }), roughness: 0.75, metalness: 0, side: THREE.DoubleSide });
      mats.metal = new THREE.MeshStandardMaterial({ map: canvasTex(64, 64, (x) => { x.fillStyle = '#b9c2c8'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#a3adb4'; for (let i = 0; i < 64; i += 8) x.fillRect(i, 0, 2, 64); x.fillStyle = '#cdd5da'; for (let i = 4; i < 64; i += 8) x.fillRect(i, 0, 1, 64); }), roughness: 0.42, metalness: 0.6, side: THREE.DoubleSide });
      mats.wall = new THREE.MeshStandardMaterial({ map: canvasTex(256, 128, (x) => { x.fillStyle = '#f1eee8'; x.fillRect(0, 0, 256, 128); x.fillStyle = 'rgba(0,0,0,.07)'; for (let i = 0; i < 128; i += 7) x.fillRect(0, i, 256, 1); x.fillStyle = '#26303a'; for (const wx of [28, 110, 188]) { x.fillRect(wx, 30, 40, 46); } x.fillStyle = '#5d7686'; for (const wx of [31, 113, 191]) { x.fillRect(wx, 33, 16, 40); x.fillRect(wx + 18, 33, 16, 40); } x.fillStyle = '#fff'; for (const wx of [26, 108, 186]) { x.fillRect(wx, 76, 44, 4); } }), roughness: 0.82, metalness: 0 });
      mats.roofH = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
      mats.roof = new THREE.MeshStandardMaterial({ color: 0xc8c9c4, roughness: 0.85, metalness: 0.05 });
      mats.unit = new THREE.MeshStandardMaterial({ color: 0x9aa0a4, roughness: 0.5, metalness: 0.5 });
      mats.trunk = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 });
      mats.leaf = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, metalness: 0, vertexColors: true });
      mats.car = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 0.55 });
      mats.carTop = new THREE.MeshStandardMaterial({ color: 0x16191c, roughness: 0.12, metalness: 0.7 });
      mats.pin = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.5 });
      mats.flag = new THREE.MeshStandardMaterial({ color: 0xd1242a, roughness: 0.7, side: THREE.DoubleSide });
      // ripples: many small waves in different directions, stored as a normal map that tiles
      mats.waves = canvasTex(256, 256, (x, w, h) => { const d = x.createImageData(w, h), R = rng(42), hgt = new Float32Array(w * h);
        for (let o = 0; o < 14; o++) { const fx = Math.round((R() - 0.5) * 26), fy = Math.round((R() - 0.5) * 26), ph = R() * 6.28, am = 1 / (2 + Math.hypot(fx, fy)); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) hgt[j * w + i] += am * Math.sin((i * fx + j * fy) / w * 6.2832 + ph); }
        for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const dxh = hgt[j * w + (i + 1) % w] - hgt[j * w + i], dyh = hgt[((j + 1) % h) * w + i] - hgt[j * w + i], q = (j * w + i) * 4; d.data[q] = clamp(128 + dxh * 2200, 0, 255); d.data[q + 1] = clamp(128 + dyh * 2200, 0, 255); d.data[q + 2] = 255; d.data[q + 3] = 255; } x.putImageData(d, 0, 0); });
      mats.waves.colorSpace = THREE.NoColorSpace;
      mats.water = new THREE.MeshStandardMaterial({ color: 0x143a46, roughness: 0.07, metalness: 0.05, envMapIntensity: 1.5, normalMap: mats.waves, normalScale: new THREE.Vector2(0.05, 0.05), transparent: true, opacity: 0.94 });
      // named so a renderer that opens the exported scene can tell glass from leaves from water
      for (const k of Object.keys(mats)) if (mats[k].isMaterial) mats[k].name = 'lp_' + k;
    }
    // shared shapes
    const geo = {};
    function shapes() {
      if (geo.box) return;
      geo.box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
      // a gable roof one unit wide, deep and high, ridge along x
      geo.gable = new THREE.BufferGeometry(); geo.gable.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0, -0.5, 1, 0, 0.5, 0, -0.5, -0.5, 0, -0.5, -0.5, 1, 0, 0.5, 1, 0, -0.5, 0, 0.5, -0.5, 1, 0, -0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0, 0.5, 0, 0.5], 3));
      geo.gable.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13]); geo.gable.computeVertexNormals();
      // a crown is a few overlapping lumps, shaded round, darker underneath so it reads as foliage and not a ball
      const lumps = (parts, make) => {
        const pos = [], nor = [], col = [], R = rng(77);
        for (const [ox, oy, oz, r, ry] of parts) {
          const g0 = make(), pa = g0.attributes.position, na = g0.attributes.normal;
          for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i), f = 1 + 0.16 * Math.sin(x * 7.1 + R() * 0.2) * Math.cos(z * 6.3 + y * 5.2); pos.push(ox + x * r * f, oy + y * r * (ry || 1) * f, oz + z * r * f); nor.push(na.getX(i), na.getY(i), na.getZ(i)); }
          g0.dispose();
        }
        let lo = Infinity, hi = -Infinity; for (let i = 1; i < pos.length; i += 3) { lo = Math.min(lo, pos[i]); hi = Math.max(hi, pos[i]); }
        for (let i = 1; i < pos.length; i += 3) { const t = (pos[i] - lo) / (hi - lo), c = 0.5 + 0.5 * t; col.push(c, c, c * 0.96); }
        const g1 = new THREE.BufferGeometry(); g1.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g1.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g1.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g1;
      };
      const ball = () => new THREE.IcosahedronGeometry(1, 2).toNonIndexed();
      geo.crown = lumps([[0, 0.55, 0, 0.95, 0.85], [0.55, 0.45, 0.25, 0.62], [-0.5, 0.4, -0.35, 0.66], [0.1, 0.95, -0.15, 0.6], [-0.15, 0.4, 0.55, 0.55]], ball);
      geo.cone = lumps([[0, 0, 0, 1, 1], [0, 0.3, 0, 0.78, 1], [0, 0.58, 0, 0.55, 1]], () => new THREE.ConeGeometry(0.5, 0.5, 10, 1).translate(0, 0.25, 0).toNonIndexed());
      geo.trunk = new THREE.CylinderGeometry(0.5, 0.7, 1, 6).translate(0, 0.5, 0);
    }
    const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), COL = new THREE.Color();
    function inst(geometry, material, n, cast) { const m = new THREE.InstancedMesh(geometry, material, n); m.castShadow = cast !== false; m.receiveShadow = true; m.frustumCulled = false; objs.add(m); return m; }
    const place = (m, i, x, y, yUp, ang, sx, sy, sz) => { Q.setFromAxisAngle(UP, ang); M4.compose(V.set(x, yUp, -y), Q, Sc.set(sx, sy, sz)); m.setMatrixAt(i, M4); };
    // Walls around an outline, textured one bay wide (bay metres) and one floor high (floor metres), and a flat roof.
    function block(foot, y0, hgt, material, bay, floor, roofMat) {
      const p = LP.signedArea(foot) < 0 ? foot.slice().reverse() : foot, pos = [], uv = [], idx = []; let u0 = 0;
      for (let i = 0; i < p.length; i++) {
        const a = p[i], b = p[(i + 1) % p.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / bay)), k = pos.length / 3;
        pos.push(a[0], y0, -a[1], b[0], y0, -b[1], b[0], y0 + hgt, -b[1], a[0], y0 + hgt, -a[1]); uv.push(0, 0, n, 0, n, hgt / floor, 0, hgt / floor); idx.push(k, k + 1, k + 2, k, k + 2, k + 3); u0 += len;
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
      const walls = new THREE.Mesh(g, material); walls.castShadow = walls.receiveShadow = true; objs.add(walls);
      const tri = THREE.ShapeUtils.triangulateShape(p.map((q) => new THREE.Vector2(q[0], q[1])), []), rp = []; p.forEach((q) => rp.push(q[0], y0 + hgt - (hgt > 5 && !roofMat ? 0.6 : 0), -q[1]));
      const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setIndex(tri.flat()); rg.computeVertexNormals();
      const roof = new THREE.Mesh(rg, roofMat || mats.roof);   // the walls stand a little above the roof as a parapet roof.castShadow = roof.receiveShadow = true; objs.add(roof);
    }
    const WALLS = [0xf2efe8, 0xe6dccb, 0xd9d4cc, 0xcfd6da, 0xe9e2d2, 0xdcc9b0, 0xc9cfc4], ROOFS = [0x7a746e, 0x8a6f5e, 0x6b737b, 0x9a8672, 0x86807a, 0x5e6468], CARS = [0xf2f2f0, 0x1d1f22, 0x8d9296, 0xb3262b, 0x2c4a7a, 0xd8d5cc, 0x4d5357, 0x1f5a45];
    const LEAF = [0x5f8f4a, 0x6c9a52, 0x55803f, 0x7aa35a, 0x4d7740, 0x86a05a], PINE = [0x3f6f48, 0x386548, 0x4a7a4e];
    function objects() {
      materials(); shapes();
      for (const o of objs.children.slice()) { objs.remove(o); if (o.geometry && !Object.values(geo).includes(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); }
      const s = G(), houses = [], trees = [], cars = [];
      for (const g of gen) {
        if (g.houses) houses.push(...g.houses);
        trees.push(...g.trees); cars.push(...g.cars);
        const a = g.a;
        if (a.type === 'com') {
          const base = g.grade.elev - s.zMid, hgt = g.stories * (g.stories === 1 ? 6.5 : 4.2);
          block(g.foot, base - 1, hgt + 1, g.stories === 1 ? mats.store : mats.glass, g.stories === 1 ? 7 : 3.6, g.stories === 1 ? hgt + 1 : 4.2);
          const [cx, cy] = LP.centroid(g.foot), f = LP.frame(g.foot), Ru = rng(a.id * 31 + 3), units = inst(geo.box, mats.unit, 4);
          for (let i = 0; i < 4; i++) { const q = f.from([(Ru() - 0.5) * Math.sqrt(g.footArea) * 0.5, (Ru() - 0.5) * Math.sqrt(g.footArea) * 0.3]); place(units, i, LP.inPoly(q[0], q[1], g.foot) ? q[0] : cx, LP.inPoly(q[0], q[1], g.foot) ? q[1] : cy, base + hgt, f.ang, 3.2, 1.4, 2.2); }
        } else if (a.type === 'mix') {
          const base = g.grade.elev - s.zMid, pod = 5.6, up = (g.stories - 1) * 3.3;
          block(g.foot, base - 1, pod + 1, mats.store, 7, pod + 1);
          block(LP.scalePoly(g.foot, 0.93), base + pod, up, mats.flats, 3.8, 3.3);
        } else if (a.type === 'hangar') {
          block(g.foot, g.grade.elev - s.zMid - 1, a.p.height + 1, mats.metal, 1.2, a.p.height + 1, mats.metal);
        } else if (a.type === 'pond') {
          const p = LP.signedArea(g.poly) < 0 ? g.poly.slice().reverse() : g.poly, tri = THREE.ShapeUtils.triangulateShape(p.map((q) => new THREE.Vector2(q[0], q[1])), []), pos = [], uv = [], yW = g.grade.water - s.zMid - 0.12;
          p.forEach((q) => { pos.push(q[0], yW, -q[1]); uv.push(q[0] / 24, q[1] / 24); });
          const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); wg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); wg.setIndex(tri.flat()); wg.computeVertexNormals();
          const w = new THREE.Mesh(wg, mats.water); w.receiveShadow = true; objs.add(w);
        } else if (a.type === 'golf') {
          const [px, py] = g.hole.pin, y = Y(px, py), pole = new THREE.Mesh(geo.trunk, mats.pin); pole.scale.set(0.05, 2.2, 0.05); pole.position.set(px, y, -py); pole.castShadow = true; objs.add(pole);
          const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.4).translate(0.3, 0, 0), mats.flag); fl.position.set(px, y + 2.0, -py); fl.castShadow = true; objs.add(fl);
        }
      }
      if (houses.length) {
        const body = inst(geo.box, mats.wall, houses.length), roof = inst(geo.gable, mats.roofH, houses.length);
        houses.forEach((hs, i) => {
          const c = Math.cos(hs.ang), sn = Math.sin(hs.ang), cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => Y(hs.x + u * hs.w / 2 * c - v * hs.d / 2 * sn, hs.y + u * hs.w / 2 * sn + v * hs.d / 2 * c));
          const top = Math.max(...cs) + 0.25, low = Math.min(...cs) - 0.6;
          place(body, i, hs.x, hs.y, low, hs.ang, hs.w, top - low + hs.h, hs.d); body.setColorAt(i, COL.setHex(WALLS[Math.floor(hs.tint * WALLS.length)]));
          place(roof, i, hs.x, hs.y, top + hs.h, hs.ang, hs.w * 1.08, hs.d * 0.32, hs.d * 1.1); roof.setColorAt(i, COL.setHex(ROOFS[Math.floor(hs.roof * ROOFS.length)]));
        });
        body.instanceColor.needsUpdate = roof.instanceColor.needsUpdate = true;
      }
      const tr = trees.slice(0, 6000).filter(([x, y]) => Math.abs(x) < s.W / 2 && Math.abs(y) < s.H / 2), dec = tr.filter((t) => !t[3]), con = tr.filter((t) => t[3]), Rt = rng(991);
      const grow = (list, crownGeo, pal, shape) => {
        if (!list.length) return; const trunk = inst(geo.trunk, mats.trunk, list.length), crown = inst(crownGeo, mats.leaf, list.length);
        list.forEach(([x, y, h], i) => { const y0 = Y(x, y) - 0.2, ang = Rt() * 6.28, r = h * shape[0] * (0.85 + Rt() * 0.3);
          place(trunk, i, x, y, y0, 0, h * 0.045, h * shape[1], h * 0.045); place(crown, i, x, y, y0 + h * shape[1] * 0.85, ang, r, h * shape[2], r);
          crown.setColorAt(i, COL.setHex(pal[Math.floor(Rt() * pal.length)]).multiplyScalar(0.85 + Rt() * 0.3)); });
        crown.instanceColor.needsUpdate = true; };
      grow(dec, geo.crown, LEAF, [0.3, 0.4, 0.42]); grow(con, geo.cone, PINE, [0.62, 0.16, 1.05]);
      if (cars.length) {
        const body = inst(geo.box, mats.car, cars.length), top = inst(geo.box, mats.carTop, cars.length, false);
        cars.forEach(([x, y, ang, t], i) => { const y0 = Y(x, y) + 0.22; place(body, i, x, y, y0, ang, 4.4, 0.72, 1.82); body.setColorAt(i, COL.setHex(CARS[Math.floor(t * CARS.length)])); place(top, i, x - Math.cos(ang) * 0.25, y - Math.sin(ang) * 0.25, y0 + 0.72, ang, 2.3, 0.5, 1.62); });
        body.instanceColor.needsUpdate = true;
      }
      fitShadow();
    }

    // ---------------------------------------------------------------- the look: sky, sun, shadows
    const sky = new api.Sky(), pmrem = new THREE.PMREMGenerator(renderer), skyScene = new THREE.Scene(), sunDir = new THREE.Vector3();
    let envRT = null, keep = null;
    function setSun() {
      const s = G(); if (!s) return;
      const el = Math.max(4, 62 * Math.sin(Math.PI * (hour - 6) / 12)) * Math.PI / 180, south = s.b.lat < 0 ? -1 : 1, az = (90 + south * (hour - 6) * 15) * Math.PI / 180;
      sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
      const d = Math.max(s.W, s.H), u = sky.material.uniforms;
      u.sunPosition.value.copy(sunDir); u.turbidity.value = 3.2; u.rayleigh.value = el < 0.35 ? 2.4 : 1.1; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
      sky.scale.setScalar(d * 30);
      sun.position.copy(sunDir).multiplyScalar(d * 1.6); sun.target.position.set(0, 0, 0); sun.target.updateMatrixWorld();
      sun.color.setHSL(0.09, el < 0.35 ? 0.75 : 0.25, el < 0.35 ? 0.62 : 0.94); sun.intensity = 3.4;
      skyScene.add(sky); if (envRT) envRT.dispose(); envRT = pmrem.fromScene(skyScene, 0, 1, d * 40); scene.add(sky); scene.environment = envRT.texture;
      fitShadow();
    }
    function fitShadow() {
      const s = G(); if (!s || look !== 'real' || !on) return;
      const d = Math.hypot(s.W, s.H) / 2 * 1.05, c = sun.shadow.camera;
      c.left = -d; c.right = d; c.top = d; c.bottom = -d; c.near = d * 0.2; c.far = d * 4; c.updateProjectionMatrix();
      sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = Math.max(0.25, s.dx * 0.6); sun.shadow.needsUpdate = true;
    }
    const remat = () => scene.traverse((o) => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) => { m.needsUpdate = true; }); });
    function applyLook() {
      const real = on && look === 'real', s = G();
      if (real && !keep) keep = { sunI: sun.intensity, sunC: sun.color.clone(), sunP: sun.position.clone(), hemiI: hemi.intensity, bg: scene.background };
      renderer.shadowMap.enabled = real; renderer.shadowMap.type = THREE.PCFSoftShadowMap; sun.castShadow = real;
      renderer.toneMapping = real ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping; renderer.toneMappingExposure = real ? 0.42 : 1;
      api.lockExag(on); api.labels(!real);
      if (real) { hemi.intensity = 0.25; scene.background = null; setSun(); if (s) { const d = Math.max(s.W, s.H); scene.fog = new THREE.Fog(0xb9cbd6, d * 2.2, d * 10); } api.setTerrainMap(tex); }
      else {
        scene.remove(sky); scene.environment = null; scene.fog = null; api.setTerrainMap(null);
        if (keep) { sun.intensity = keep.sunI; sun.color.copy(keep.sunC); sun.position.copy(keep.sunP); hemi.intensity = keep.hemiI; keep = null; }
        api.setBg();
      }
      remat();
    }

    // ---------------------------------------------------------------- drawing
    const lineMat = new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false }), selMat = new THREE.LineBasicMaterial({ color: 0xffd23a, depthTest: false });
    function preview() {
      for (const o of drawGrp.children.slice()) { drawGrp.remove(o); o.geometry.dispose(); }
      const s = G(); if (!s || !on) return;
      const add = (pts, closed, mat) => { if (pts.length < 2) return; const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(api.drape(pts, closed)), mat); l.renderOrder = 8; drawGrp.add(l); };
      if (draw && draw.pts.length) {
        add(draw.pts, false, lineMat);
        const g = new THREE.BufferGeometry().setFromPoints(draw.pts.map(([x, y]) => new THREE.Vector3(x, Y(x, y) + 0.4, -y)));
        const m = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 7, sizeAttenuation: false, depthTest: false })); m.renderOrder = 9; drawGrp.add(m);
      }
      const a = areas.find((q) => q.id === sel); if (a && !draw) add(a.pts, TYPES[a.type].kind === 'area', selMat);
    }
    function start(type) {
      api.stopProfile(); draw = draw && draw.type === type ? null : { type, pts: [] }; sel = null; bar(); panel(); preview(); hint();
    }
    function hint() {
      if (!on) return;
      const t = draw && TYPES[draw.type];
      api.status(!t ? 'Pick a type, then click its outline on the model.' : t.kind === 'line2' ? `${t.name}: click one end, then the other.`
        : t.kind === 'line' ? `${t.name}: click along the centreline. Double-click or press Enter to finish, Esc to cancel.`
          : `${t.name}: click the corners. Double-click or press Enter to finish, Esc to cancel.`);
    }
    function click(x, y, detail) {
      if (!draw) return;
      const last = draw.pts[draw.pts.length - 1], t = TYPES[draw.type];
      if (!last || Math.hypot(x - last[0], y - last[1]) > 0.75) draw.pts.push([x, y]);
      if (t.kind === 'line2' && draw.pts.length === 2) return finish();
      if (detail >= 2) return finish();
      preview();
    }
    function finish() {
      if (!draw) return; const t = TYPES[draw.type], need = t.kind === 'area' ? 3 : 2;
      if (draw.pts.length < need) { api.status(`${t.name} needs at least ${need} points.`, true); return; }
      const a = { id: seq++, type: draw.type, pts: draw.pts, p: Object.assign({}, t.p) }; areas.push(a); sel = a.id; draw = null;
      bar(); rebuild(); api.status(`${t.name} added. Change its settings in the panel, or pick the next type.`);
    }
    function cancelDraw() { if (draw) { draw = null; bar(); preview(); hint(); } }
    window.addEventListener('keydown', (e) => { if (!on || !draw || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return; if (e.key === 'Enter') finish(); else if (e.key === 'Escape') cancelDraw(); else if (e.key === 'Backspace') { draw.pts.pop(); preview(); } });

    // ---------------------------------------------------------------- toolbar and panel
    function bar() {
      const b = $('lp-bar');
      b.innerHTML = GROUPS.map((grp) => grp.map((k) => `<button data-t="${k}" aria-pressed="${!!draw && draw.type === k}"><span class="dot" style="background:${TYPES[k].color}"></span>${TYPES[k].name}</button>`).join('')).join('<span class="sep"></span>') +
        `<span class="sep"></span><button data-act="top">Plan view</button><button data-act="look" aria-pressed="${look === 'real'}">Realistic</button>` +
        `<label>Sun <input type="range" id="lp-sun" min="6.5" max="18.5" step="0.25" value="${hour}" aria-label="Time of day"></label>` +
        `<label><input type="checkbox" id="lp-grade"${showGrading ? ' checked' : ''}>Show grading</label>`;
    }
    $('lp-bar').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.t) return start(b.dataset.t);
      if (b.dataset.act === 'look') { look = look === 'real' ? 'analysis' : 'real'; bar(); applyLook(); }
      if (b.dataset.act === 'top') { const s = G(), d = Math.max(s.W, s.H); controls.target.set(0, 0, 0); camera.position.set(0, d * 1.75, d * 0.001); controls.update(); }
    });
    $('lp-bar').addEventListener('input', (e) => {
      if (e.target.id === 'lp-sun') { hour = +e.target.value; if (look === 'real') setSun(); }
      if (e.target.id === 'lp-grade') { showGrading = e.target.checked; rebuild(); }
    });
    function panel() {
      const el = $('lp-panel'); if (!on || !G()) { el.hidden = true; return; } el.hidden = false;
      const t = totals || {}, a = areas.find((q) => q.id === sel), g = a && gen.find((q) => q.a === a);
      const count = {}; const label = (q) => { count[q.type] = (count[q.type] || 0) + 1; return `${TYPES[q.type].name} ${count[q.type]}`; };
      let h = `<div><p class="lbl">Plan (${areas.length})</p>` + (areas.length ? areas.map((q) => { const gq = gen.find((w) => w.a === q); return `<div class="it" data-id="${q.id}" aria-selected="${q.id === sel}"><span class="dot" style="width:10px;height:10px;border-radius:2px;background:${TYPES[q.type].color}"></span><span>${label(q)}</span><span class="k">${esc(gq ? gq.key : '')}</span><button data-del="${q.id}" title="Delete" aria-label="Delete ${TYPES[q.type].name}">×</button></div>`; }).join('')
        : '<p class="note">Nothing drawn yet. Pick a type above, then click on the model.</p>') + '</div>';
      if (a && g) {
        const rows = TYPES[a.type].ui.map(([k, lab, as, step, mn, mx]) => `<label for="lp-${k}">${lab}${unitOf(as) ? ` (${unitOf(as)})` : ''}</label><input type="number" id="lp-${k}" data-k="${k}" data-as="${as}" step="${step}"${mn != null ? ` min="${mn}"` : ''}${mx != null ? ` max="${mx}"` : ''} value="${+shown(as, a.p[k]).toFixed(as === 'len' || as === 'yd' ? 1 : 0)}">`).join('');
        const facts = [];
        if (g.area) facts.push(['Area', fArea(g.area)]);
        if (g.lots) facts.push(['Lots', num(g.lots.length)], ['Density', (g.lots.length / (g.area / (metric() ? 1e4 : AC))).toFixed(1) + (metric() ? ' per ha' : ' per ac')]);
        if (g.gfa) facts.push(['Floor area', fFloor(g.gfa)]); if (g.far) facts.push(['FAR', g.far.toFixed(2)]);
        if (g.units && !g.lots) facts.push(['Homes above', num(g.units)]);
        if (g.stalls) { facts.push(['Parking stalls', num(g.stalls.length)]); if (g.retail) facts.push(['Stalls per ' + (metric() ? '100 m²' : '1,000 sf'), (g.stalls.length / (g.retail / (metric() ? 100 : 1000 * SF))).toFixed(1)]); }
        if (g.len) facts.push(['Length', a.type === 'golf' && !metric() ? Math.round(g.hole.yards) + ' yd' : fLen(g.len)]);
        if (g.hole) facts.push(['Par', g.hole.par]);
        if (g.nums) facts.push(['Ends (true bearing)', `${g.nums.start} / ${g.nums.end}`]);
        if (g.grade) { facts.push([g.grade.water != null ? 'Water level' : 'Pad elevation', (g.grade.elev * uk()).toFixed(1) + ' ' + U()]); if (g.grade.slopePct) facts.push(['Pad slope', g.grade.slopePct.toFixed(1) + ' %']); facts.push(['Cut', fVol(g.grade.cut)], ['Fill', fVol(g.grade.fill)]); }
        h += `<div><p class="lbl">${TYPES[a.type].name} settings</p>${rows ? `<div class="pr">${rows}</div>` : ''}<dl class="qty" style="margin-top:8px">${facts.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`;
      }
      if (areas.length) {
        const planned = Object.values(t.by).reduce((s2, v) => s2 + v, 0), rows = [['Site', fArea(t.site)], ['Planned', `${fArea(planned)} (${Math.round(planned / t.site * 100)}%)`]];
        for (const k of Object.keys(TYPES)) if (t.by[k]) rows.push(['· ' + TYPES[k].name, fArea(t.by[k])]);
        if (t.lots) rows.push(['Lots', num(t.lots)]); if (t.units) rows.push(['Homes', num(t.units)]);
        if (t.gfa) rows.push(['Building floor area', fFloor(t.gfa)]); if (t.stalls) rows.push(['Parking stalls', num(t.stalls)]);
        if (t.roads) rows.push(['Roads', fLen(t.roads)]);
        if (t.holes) rows.push(['Golf', `${t.holes} hole${t.holes > 1 ? 's' : ''}, par ${t.par}, ${metric() ? num(Math.round(t.yards * LP.YD)) + ' m' : num(Math.round(t.yards)) + ' yd'}`]);
        if (t.rwy) rows.push(['Longest runway', fLen(t.rwy)]);
        rows.push(['Impervious', `${fArea(t.imperv)} (${Math.round(t.imperv / t.site * 100)}%)`], ['Cut', fVol(t.cut)], ['Fill', fVol(t.fill)], ['Net', (t.cut >= t.fill ? fVol(t.cut - t.fill) + ' export' : fVol(t.fill - t.cut) + ' import')]);
        h += `<div><p class="lbl">Totals</p><dl class="qty">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl></div>`;
        h += `<div><p class="lbl">Export the plan</p><div class="row"><button data-x="csv">Yields (CSV)</button><button data-x="dxf">Linework (DXF)</button></div><div class="row" style="margin-top:6px"><button data-x="png">4K image</button><button data-x="glb" title="The whole scene for Blender or another renderer">Scene (GLB)</button></div><div class="row" style="margin-top:6px"><button data-x="clear">Clear the plan</button></div></div>`;
      }
      h += '<p class="note">Feasibility numbers. Pads are graded flat at the mean ground under them (runways, parking and aprons to a best-fit plane) and tied out at 3:1; homes, roads and golf follow the ground. Not a design.</p>';
      el.innerHTML = h;
    }
    $('lp-panel').addEventListener('click', (e) => {
      const del = e.target.closest('[data-del]'), it = e.target.closest('.it'), x = e.target.closest('[data-x]');
      if (del) { areas = areas.filter((q) => q.id !== +del.dataset.del); if (sel === +del.dataset.del) sel = null; rebuild(); return; }
      if (it) { sel = sel === +it.dataset.id ? null : +it.dataset.id; panel(); preview(); return; }
      if (x) exporter(x.dataset.x, x);
    });
    $('lp-panel').addEventListener('change', (e) => {
      const k = e.target.dataset.k, a = areas.find((q) => q.id === sel); if (!k || !a) return;
      const v = parseFloat(e.target.value); if (!isFinite(v)) return;
      const def = TYPES[a.type].ui.find((u) => u[0] === k); a.p[k] = stored(e.target.dataset.as, clamp(v, def[4] != null ? def[4] : 0.1, def[5] != null ? def[5] : 1e5)); later();
    });

    // ---------------------------------------------------------------- exports
    function exporter(kind, btn) {
      const s = G(), crs = api.crs(), EN = api.toEN(crs), base = api.fileBase();
      if (kind === 'clear') { if (btn.dataset.arm) { areas = []; sel = null; rebuild(); } else { btn.dataset.arm = '1'; btn.textContent = 'Press again to clear'; setTimeout(() => { if (btn.isConnected) { btn.dataset.arm = ''; btn.textContent = 'Clear the plan'; } }, 4000); } return; }
      if (kind === 'csv') {
        const q = (v) => `"${String(v).replace(/"/g, '""')}"`, count = {}, rows = api.headerLines(crs).map((l) => '# ' + l);
        rows.push(['area', 'type', 'key', `area_${metric() ? 'ha' : 'ac'}`, 'lots', 'homes', `floor_area_${metric() ? 'm2' : 'sf'}`, 'far', 'stalls', `length_${U()}`, `pad_elev_${U()}`, `cut_${metric() ? 'm3' : 'cy'}`, `fill_${metric() ? 'm3' : 'cy'}`].join(','));
        for (const g of gen) { count[g.a.type] = (count[g.a.type] || 0) + 1; rows.push([q(`${TYPES[g.a.type].name} ${count[g.a.type]}`), g.a.type, q(g.key), (g.area / (metric() ? 1e4 : AC)).toFixed(3), g.lots ? g.lots.length : '', g.units || '', g.gfa ? Math.round(g.gfa / (metric() ? 1 : SF)) : '', g.far ? g.far.toFixed(3) : '', g.stalls ? g.stalls.length : '', g.len ? (g.len * uk()).toFixed(1) : '', g.grade ? (g.grade.elev * uk()).toFixed(2) : '', g.grade ? Math.round(g.grade.cut / (metric() ? 1 : CY)) : '', g.grade ? Math.round(g.grade.fill / (metric() ? 1 : CY)) : ''].join(',')); }
        const t = totals; rows.push([q('Total'), '', '', (Object.values(t.by).reduce((a, b) => a + b, 0) / (metric() ? 1e4 : AC)).toFixed(3), t.lots || '', t.units || '', t.gfa ? Math.round(t.gfa / (metric() ? 1 : SF)) : '', '', t.stalls || '', '', '', Math.round(t.cut / (metric() ? 1 : CY)), Math.round(t.fill / (metric() ? 1 : CY))].join(','));
        rows.push(`# Site ${(t.site / (metric() ? 1e4 : AC)).toFixed(3)} ${metric() ? 'ha' : 'ac'}; impervious ${(t.imperv / (metric() ? 1e4 : AC)).toFixed(3)} (${Math.round(t.imperv / t.site * 100)}%). Feasibility numbers, not a design.`);
        api.download(`${base}-land-plan.csv`, rows.join('\n') + '\n', 'text/csv'); api.status('Exported the plan yields.'); return;
      }
      if (kind === 'dxf') {
        const polys = [], put = (layer, color, pts, closed) => polys.push({ layer, color, closed, pts: pts.map(([x, y]) => EN(x, y)) });
        for (const g of gen) {
          const L = 'LP-' + TYPES[g.a.type].name.toUpperCase().replace(/\s+/g, '-');
          if (g.poly) put(L, 7, g.poly, true);
          if (g.lots) g.lots.forEach((lot) => put('LP-LOTS', 2, lot.corners, true));
          if (g.houses) g.houses.forEach((hs) => { const c = Math.cos(hs.ang), sn = Math.sin(hs.ang); put('LP-BUILDINGS', 1, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => [hs.x + u * hs.w / 2 * c - v * hs.d / 2 * sn, hs.y + u * hs.w / 2 * sn + v * hs.d / 2 * c]), true); });
          if (g.foot && g.a.type !== 'hangar') put('LP-BUILDINGS', 1, g.foot, true);
          if (g.stalls) g.stalls.forEach((st) => put('LP-STALLS', 8, st.corners, true));
          if (g.ribbon) { put(L, 7, g.ribbon, true); put(L + '-CL', 4, g.line || g.a.pts, false); }
          if (g.hole) { put(L + '-CL', 4, g.a.pts, false); if (g.hole.fairway) put('LP-GOLF-FAIRWAY', 3, g.hole.fairway, true); put('LP-GOLF-GREEN', 3, g.hole.green, true); put('LP-GOLF-TEE', 3, g.hole.tee, true); g.hole.bunkers.forEach((b) => put('LP-GOLF-BUNKER', 2, b, true)); }
        }
        const corners = [[-s.W / 2, -s.H / 2], [s.W / 2, -s.H / 2], [s.W / 2, s.H / 2], [-s.W / 2, s.H / 2]];
        api.download(`${base}-land-plan.dxf`, C.dxf({ header: api.headerLines(crs).join(' ') + ' Land plan linework: feasibility layout, not a design.', boundary: (s.poly || corners).map(([x, y]) => EN(x, y)), polys }), 'application/dxf');
        api.status(`Exported ${num(polys.length)} plan outlines in ${crs.name}.`); return;
      }
      if (kind === 'png') {
        const w0 = renderer.domElement.width, h0 = renderer.domElement.height, pr = renderer.getPixelRatio(), W4 = 3840, H4 = Math.round(W4 * h0 / w0);
        renderer.setPixelRatio(1); renderer.setSize(W4, H4, false); camera.aspect = W4 / H4; camera.updateProjectionMatrix(); drawGrp.visible = false;
        renderer.render(scene, camera); const url = renderer.domElement.toDataURL('image/png');
        drawGrp.visible = true; renderer.setPixelRatio(pr); api.resize(); api.download(`${base}-land-plan-4k.png`, url); api.status(`Exported a ${W4} × ${H4} image.`); return;
      }
      if (kind === 'glb') {
        api.status('Writing the scene…'); drawGrp.visible = false;
        new api.GLTFExporter().parse(world, (buf) => { drawGrp.visible = true; api.download(`${base}-land-plan.glb`, new Blob([buf], { type: 'model/gltf-binary' })); api.status(`Exported the scene (${(buf.byteLength / 1048576).toFixed(1)} MB). Open it in Blender with File, Import, glTF.`); },
          (err) => { drawGrp.visible = true; api.status('The scene could not be written: ' + (err && err.message || err), true); }, { binary: true, maxTextureSize: 4096 });
      }
    }

    // ---------------------------------------------------------------- on and off
    function setOn(v) {
      if (v && !G()) return;
      on = v; $('lp-btn').setAttribute('aria-pressed', on); $('lp-bar').hidden = !on; objs.visible = on; draw = null;
      if (on) { api.stopProfile(); api.showTab('3d'); bar(); applyLook(); rebuild(); hint(); api.sharpen(); }
      else { api.showSurface(G().z); zP = null; applyLook(); panel(); preview(); api.status(''); }
      api.resize();
    }
    $('lp-btn').addEventListener('click', () => setOn(!on));

    return {
      active: () => on, wantsClicks: () => on && !!draw, click, finish, cancelDraw,
      onSite() { load(); patCache.ground = null; if (on) { applyLook(); rebuild(); } else { objs.visible = false; panel(); } },
      onImagery() { if (on) paint(); },
      refresh() { if (on) rebuild(); },
      tick() { if (on && mats.waves) { mats.waves.offset.x += 0.0006; mats.waves.offset.y += 0.0004; } },
      // for checks and scripted layouts: add an area in site metres without drawing it
      add(type, pts, p) { if (!TYPES[type]) return null; const a = { id: seq++, type, pts, p: Object.assign({}, TYPES[type].p, p || {}) }; areas.push(a); if (on) rebuild(); return a.id; },
      setOn, state: () => ({ on, areas, totals, gen })
    };
  };
})(window);
