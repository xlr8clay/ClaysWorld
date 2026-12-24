/* The maths behind the Land plan mode of the 3D Earth page: polygons, lots, parking stalls, ribbons for roads
   and runways, a golf hole from its centreline, and grading with tie slopes and cut and fill.
   No page and no libraries. Tested by test/landplan.test.js.
   Everything is in metres. Points are [x, y] with x east and y north. A grid is
   { cols, rows, dx, dy, x0, y0, z }: node (i, j) sits at (x0 + i*dx, y0 + j*dy), row 0 the south edge. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.LandPlanCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- polygons
  const signedArea = (p) => { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; };
  const area = (p) => Math.abs(signedArea(p));
  function centroid(p) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const f = p[j][0] * p[i][1] - p[i][0] * p[j][1]; a += f; cx += (p[j][0] + p[i][0]) * f; cy += (p[j][1] + p[i][1]) * f; }
    if (Math.abs(a) < 1e-9) return [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
    return [cx / (3 * a), cy / (3 * a)];
  }
  function inPoly(x, y, p) {
    let c = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const xi = p[i][0], yi = p[i][1], xj = p[j][0], yj = p[j][1]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; }
    return c;
  }
  function distSeg(x, y, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0;
    return Math.hypot(x - ax - t * dx, y - ay - t * dy);
  }
  // Distance from a point to a polygon's edge (always positive; inPoly says which side).
  function distToEdge(x, y, p) { let d = Infinity; for (let i = 0, j = p.length - 1; i < p.length; j = i++) d = Math.min(d, distSeg(x, y, p[j][0], p[j][1], p[i][0], p[i][1])); return d; }
  const lineLength = (l) => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return s; };
  const bbox = (p) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [x, y] of p) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
  // Direction of the longest edge: lots, stalls and buildings line up with it.
  function mainAxis(p) {
    let best = 0, u = [1, 0];
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) { const dx = p[i][0] - p[j][0], dy = p[i][1] - p[j][1], l = Math.hypot(dx, dy); if (l > best) { best = l; u = [dx / l, dy / l]; } }
    return u;
  }
  // A frame turned to the main axis, so layouts can be worked as plain rows and columns.
  function frame(p) {
    const [ux, uy] = mainAxis(p), [cx, cy] = centroid(p);
    const to = ([x, y]) => [(x - cx) * ux + (y - cy) * uy, -(x - cx) * uy + (y - cy) * ux];
    const from = ([a, b]) => [cx + a * ux - b * uy, cy + a * uy + b * ux];
    return { to, from, ang: Math.atan2(uy, ux), local: p.map(to) };
  }
  const scalePoly = (p, f) => { const [cx, cy] = centroid(p); return p.map(([x, y]) => [cx + (x - cx) * f, cy + (y - cy) * f]); };
  const ellipse = (cx, cy, rx, ry, ang, n) => { const out = [], c = Math.cos(ang), s = Math.sin(ang); for (let i = 0; i < (n || 24); i++) { const t = i / (n || 24) * 2 * Math.PI, a = rx * Math.cos(t), b = ry * Math.sin(t); out.push([cx + a * c - b * s, cy + a * s + b * c]); } return out; };

  // A strip of the given width along a line (a road, a fairway, a runway), as a closed outline.
  function ribbon(line, width) {
    const h = width / 2, L = [], Rt = [], n = line.length;
    for (let i = 0; i < n; i++) {
      const a = line[Math.max(0, i - 1)], b = line[Math.min(n - 1, i + 1)], p = line[i];
      let dx = b[0] - a[0], dy = b[1] - a[1]; const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      // at a corner the offset grows so the strip keeps its width on both legs (capped at a sharp turn)
      let k = 1;
      if (i > 0 && i < n - 1) { const d1 = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, d2 = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1; const cos = ((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])) / (d1 * d2); k = Math.min(2.5, 1 / Math.sqrt(Math.max(0.16, (1 + cos) / 2))); }
      L.push([p[0] - dy * h * k, p[1] + dx * h * k]); Rt.push([p[0] + dy * h * k, p[1] - dx * h * k]);
    }
    return L.concat(Rt.reverse());
  }
  // Points every `step` along a line, with the direction there: [x, y, ux, uy, s].
  function walk(line, step, from, to) {
    const out = [], total = lineLength(line); let s0 = 0; to = to == null ? total : to;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!(len > 0)) continue;
      const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
      const last = i === line.length - 1;   // a corner's own station belongs to the leg that leaves it
      for (let s = Math.ceil(((from || 0) - s0) / step - 1e-9) * step; last ? s <= len + 1e-9 : s < len - 1e-9; s += step) { if (s < 0) continue; const at = s0 + s; if (at > to + 1e-9) break; out.push([a[0] + ux * s, a[1] + uy * s, ux, uy, at]); }
      s0 += len;
    }
    return out;
  }
  // The point at distance s along a line, with the direction there.
  function along(line, s) {
    let s0 = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (!(len > 0)) continue;
      if (s <= s0 + len || i === line.length - 1) { const t = Math.min(len, Math.max(0, s - s0)), ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len; return [a[0] + ux * t, a[1] + uy * t, ux, uy]; }
      s0 += len;
    }
    return [line[0][0], line[0][1], 1, 0];
  }

  // ---------------------------------------------------------------- layouts
  // Lots of width w (along the longest edge) and depth d, as many whole ones as fit inside the outline.
  function lots(poly, o) {
    const f = frame(poly), [x0, y0, x1, y1] = bbox(f.local), w = o.w, d = o.d, out = [];
    const nx = Math.floor((x1 - x0) / w + 1e-9), ny = Math.floor((y1 - y0) / d + 1e-9), ox = x0 + ((x1 - x0) - nx * w) / 2, oy = y0 + ((y1 - y0) - ny * d) / 2;
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      const ax = ox + c * w, ay = oy + r * d, cs = [[ax, ay], [ax + w, ay], [ax + w, ay + d], [ax, ay + d]];
      if (!cs.every((q) => inPoly(q[0] + (q[0] > ax ? -1e-6 : 1e-6), q[1] + (q[1] > ay ? -1e-6 : 1e-6), f.local))) continue;
      // houses face outward: the front of a lot is the side nearer the block's edge
      const front = r < ny / 2 ? -1 : 1, ctr = f.from([ax + w / 2, ay + d / 2]);
      out.push({ x: ctr[0], y: ctr[1], ang: f.ang, w, d, front, corners: cs.map(f.from) });
    }
    return out;
  }
  // Parking: double rows of stalls either side of an aisle, repeated across the outline. Every stall is whole.
  function stalls(poly, o) {
    o = o || {}; const sw = o.sw || 2.7432, sd = o.sd || 5.4864, aisle = o.aisle || 7.3152, mod = 2 * sd + aisle;
    const f = frame(poly), [x0, y0, x1, y1] = bbox(f.local), out = [], ok = (ax, ay) => inPoly(ax, ay, f.local);
    // a module is a row of stalls, the aisle, and the facing row; modules stack back to back. A strip too
    // shallow for a module but deep enough for one row and its aisle gets the single row.
    const Hh = y1 - y0, ny = Math.floor(Hh / mod + 1e-9), rows = [];
    if (ny < 1) { if (Hh >= sd + aisle - 1e-9) rows.push([y0 + (Hh - sd - aisle) / 2, 1]); }
    else { const oy = y0 + (Hh - ny * mod) / 2; for (let k = 0; k < ny; k++) { rows.push([oy + k * mod, 1]); rows.push([oy + k * mod + sd + aisle, -1]); } }
    const nx = Math.floor((x1 - x0) / sw + 1e-9), ox = x0 + ((x1 - x0) - nx * sw) / 2;
    for (const [ry, face] of rows) for (let c = 0; c < nx; c++) {
      const ax = ox + c * sw, ay = ry, e = 1e-6;
      if (!(ok(ax + e, ay + e) && ok(ax + sw - e, ay + e) && ok(ax + sw - e, ay + sd - e) && ok(ax + e, ay + sd - e))) continue;
      const ctr = f.from([ax + sw / 2, ay + sd / 2]);
      out.push({ x: ctr[0], y: ctr[1], ang: f.ang, face, corners: [[ax, ay], [ax + sw, ay], [ax + sw, ay + sd], [ax, ay + sd]].map(f.from) });
    }
    return out;
  }
  // A building outline covering the given share of its site: the site's own shape, shrunk about its centre.
  const footprint = (poly, coverage) => scalePoly(poly, Math.sqrt(Math.min(0.95, Math.max(0.02, coverage))));

  // ---------------------------------------------------------------- golf and airfields
  const YD = 0.9144;
  const par = (yards) => (yards <= 260 ? 3 : yards <= 490 ? 4 : 5);
  // A hole from its centreline, tee to green: tee box, fairway, green, two bunkers and the pin.
  function golfHole(line, o) {
    const len = lineLength(line), yards = len / YD, p = par(yards), fw = (o && o.fw) || 32;
    const [tx, ty, tux, tuy] = along(line, 0), [gx, gy, gux, guy] = along(line, len), gAng = Math.atan2(guy, gux);
    const tee = [[-6, -4], [6, -4], [6, 4], [-6, 4]].map(([a, b]) => [tx + a * tux - b * tuy, ty + a * tuy + b * tux]);
    const from = Math.min(len * 0.4, 110), to = len - 22;
    const mid = []; if (p > 3 && to - from > 30) { for (const q of walk(line, 15, from, to)) mid.push([q[0], q[1]]); const e = along(line, to); mid.push([e[0], e[1]]); }
    const side = (d, a) => [gx + Math.cos(gAng + a) * d, gy + Math.sin(gAng + a) * d];
    const b1 = side(19, 2.2), b2 = side(18, -1.9);
    return { yards, par: p, tee, fairway: mid.length > 1 ? ribbon(mid, fw) : null, caps: mid.length > 1 ? [mid[0], mid[mid.length - 1]].map((q) => ellipse(q[0], q[1], fw / 2, fw / 2, 0, 24)) : [], green: ellipse(gx, gy, 14, 11, gAng, 28),
      bunkers: [ellipse(b1[0], b1[1], 7, 4.5, gAng + 0.6, 16), ellipse(b2[0], b2[1], 6, 4, gAng - 0.5, 16)], pin: [gx + gux * 3, gy + guy * 3], teeAt: [tx, ty] };
  }
  // Runway ends are numbered by the bearing a pilot flies when landing over them, to the nearest ten degrees.
  // This is the true bearing of the drawn line; charts use magnetic.
  function runwayNumbers(line) {
    const a = line[0], b = line[line.length - 1], brg = (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360;
    const n = (d) => { const v = Math.round(d / 10) % 36 || 36; return String(v).padStart(2, '0'); };
    return { bearing: brg, start: n(brg), end: n((brg + 180) % 360) };
  }

  // ---------------------------------------------------------------- grading
  // The proposed surface: each pad is cut and filled to its own level and tied back to existing ground at
  // slopeH horizontal to 1 vertical. mode 'flat' sits at the mean existing elevation under the pad (so its own cut
  // and fill balance), 'plane' is the best-fit sloping plane (runways, long lots), 'pond' is dug below the lowest
  // point of its edge. Returns the surface and the volumes between it and existing ground, in cubic metres.
  function grade(g, pads, slopeH) {
    slopeH = slopeH || 3;
    const { cols, rows, dx, dy, x0, y0, z } = g, zP = Float32Array.from(z), cell = dx * dy, per = [];
    const clampI = (v) => Math.min(cols - 1, Math.max(0, v)), clampJ = (v) => Math.min(rows - 1, Math.max(0, v));
    for (const pad of pads) {
      const p = pad.poly, [bx0, by0, bx1, by1] = bbox(p), r = { cut: 0, fill: 0, elev: null, slopePct: 0, water: null };
      per.push(r);
      const i0 = clampI(Math.floor((bx0 - x0) / dx)), i1 = clampI(Math.ceil((bx1 - x0) / dx)), j0 = clampJ(Math.floor((by0 - y0) / dy)), j1 = clampJ(Math.ceil((by1 - y0) / dy));
      // the target surface, from the existing ground under the pad
      let n = 0, sx = 0, sy = 0, sz = 0, sxx = 0, sxy = 0, syy = 0, sxz = 0, syz = 0;
      const [cx, cy] = centroid(p);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = x0 + i * dx, y = y0 + j * dy; if (!inPoly(x, y, p)) continue;
        const v = z[j * cols + i], a = x - cx, b = y - cy; n++; sx += a; sy += b; sz += v; sxx += a * a; sxy += a * b; syy += b * b; sxz += a * v; syz += b * v;
      }
      let A, B = 0, Cc = 0;
      if (!n) { const fi = clampI(Math.round((cx - x0) / dx)), fj = clampJ(Math.round((cy - y0) / dy)); A = z[fj * cols + fi]; }
      else {
        A = sz / n;
        if (pad.mode === 'plane' && n > 3) {
          const mx = sx / n, my = sy / n, qxx = sxx - n * mx * mx, qxy = sxy - n * mx * my, qyy = syy - n * my * my, qxz = sxz - mx * sz, qyz = syz - my * sz, det = qxx * qyy - qxy * qxy;
          if (Math.abs(det) > 1e-6) { B = (qxz * qyy - qyz * qxy) / det; Cc = (qyz * qxx - qxz * qxy) / det; A = sz / n - B * mx - Cc * my; }
        }
      }
      const target = (x, y) => A + B * (x - cx) + Cc * (y - cy);
      r.elev = A; r.slopePct = Math.hypot(B, Cc) * 100;
      if (pad.mode === 'pond') {
        // A level pond on sloping ground: the water sits a little above the low side of its edge, held by a low
        // bank there and cut into the high side. The rim is 0.3 m above the water; the bed falls at the tie slope
        // to the full depth. Outside, the rim ties to existing ground like any pad.
        let lo = Infinity, hi = -Infinity;
        for (let k = 0; k < p.length; k++) { const a = p[k], b = p[(k + 1) % p.length], m = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.min(dx, dy))); for (let q = 0; q < m; q++) { const x = a[0] + (b[0] - a[0]) * q / m, y = a[1] + (b[1] - a[1]) * q / m, v = z[clampJ(Math.round((y - y0) / dy)) * cols + clampI(Math.round((x - x0) / dx))]; if (v < lo) lo = v; if (v > hi) hi = v; } }
        const wl = lo + Math.min(3, 0.35 * (hi - lo)), rim = wl + 0.3, depth = pad.depth || 2, band = Math.min(80, Math.max(hi - rim, rim - lo, 0) * slopeH + Math.max(dx, dy));
        r.water = wl; r.elev = wl;
        const I0 = clampI(Math.floor((bx0 - band - x0) / dx)), I1 = clampI(Math.ceil((bx1 + band - x0) / dx)), J0 = clampJ(Math.floor((by0 - band - y0) / dy)), J1 = clampJ(Math.ceil((by1 + band - y0) / dy));
        for (let j = J0; j <= J1; j++) for (let i = I0; i <= I1; i++) {
          const x = x0 + i * dx, y = y0 + j * dy, k = j * cols + i, was = zP[k], d = distToEdge(x, y, p); let now;
          if (inPoly(x, y, p)) now = Math.max(wl - depth, rim - d / slopeH);
          else { if (d > band) continue; now = was > rim ? Math.min(was, rim + d / slopeH) : Math.max(was, rim - d / slopeH); }
          zP[k] = now; if (now < was) r.cut += (was - now) * cell; else r.fill += (now - was) * cell;
        }
        continue;
      }
      // how far out the tie slopes can reach: the biggest step at the pad's edge, run out at the tie slope
      let dMax = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = x0 + i * dx, y = y0 + j * dy; if (inPoly(x, y, p)) dMax = Math.max(dMax, Math.abs(z[j * cols + i] - target(x, y))); }
      const band = Math.min(80, dMax * slopeH + Math.max(dx, dy));
      const I0 = clampI(Math.floor((bx0 - band - x0) / dx)), I1 = clampI(Math.ceil((bx1 + band - x0) / dx)), J0 = clampJ(Math.floor((by0 - band - y0) / dy)), J1 = clampJ(Math.ceil((by1 + band - y0) / dy));
      for (let j = J0; j <= J1; j++) for (let i = I0; i <= I1; i++) {
        const x = x0 + i * dx, y = y0 + j * dy, k = j * cols + i, was = zP[k], t = target(x, y); let now;
        if (inPoly(x, y, p)) now = t;
        else { const d = distToEdge(x, y, p); if (d > band) continue; now = was > t ? Math.min(was, t + d / slopeH) : Math.max(was, t - d / slopeH); }
        zP[k] = now; if (now < was) r.cut += (was - now) * cell; else r.fill += (now - was) * cell;
      }
    }
    return { zP, per, cut: per.reduce((s, r) => s + r.cut, 0), fill: per.reduce((s, r) => s + r.fill, 0) };
  }

  return { area, signedArea, centroid, inPoly, distSeg, distToEdge, lineLength, bbox, mainAxis, frame, scalePoly, ellipse, ribbon, walk, along, lots, stalls, footprint, par, golfHole, runwayNumbers, grade, YD };
});
