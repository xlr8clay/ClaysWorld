/* The maths behind the 3D Earth exports page (earth3d.html): coordinates, contours, profiles and export writers.
   No page, no network, no libraries of its own: proj4 is handed in. Tested by test/earth3d.test.js.
   A grid is { cols, rows, dx, dy, z }: z in metres, row 0 the south edge, x east and y north in metres from the
   south-west node. Feet are always a conversion of metres (k = unitFactor(unit)). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.Earth3DCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------------------------------------------------------------- units
  const FACTOR = { m: 1, ftUS: 3937 / 1200, ft: 1 / 0.3048 };
  const unitFactor = (u) => FACTOR[u] || 1;
  const unitName = (u) => (u === 'ftUS' ? 'US survey feet' : u === 'ft' ? 'international feet' : 'metres');
  const unitShort = (u) => (u === 'm' ? 'm' : 'ft');

  // ---------------------------------------------------------------- coordinate systems
  // zone = [epsg metres, name, proj4 metres, [north, west, south, east], default foot, epsg ftUS, epsg ft]
  function holds(b, lat, lon) {
    const [n, w, s, e] = b; if (lat > n || lat < s) return false;
    return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e;   // w > e: the box crosses the date line
  }
  // "St. Mary's County" and "St Marys" both give "stmarys" (the zone list is keyed the same way)
  const countyKey = (c) => String(c || '').toLowerCase().replace(/\b(county|parish|borough|census area|municipality)\b/g, '').replace(/\bsaint\b/g, 'st').replace(/[^a-z]/g, '');
  const boxArea = (b) => (b[0] - b[2]) * (b[1] <= b[3] ? b[3] - b[1] : b[3] - b[1] + 360);
  const smallest = (zs) => zs.reduce((best, z) => (!best || boxArea(z[3]) < boxArea(best[3]) ? z : best), null);
  // The zone a site falls in. Zone boxes overlap across state lines (Aiken, South Carolina sits inside Georgia
  // East's box), so a place from a geocoder decides when there is one: by county, then by state, then by box.
  function zoneMatch(zones, lat, lon, place) {
    const inBox = zones.filter((z) => holds(z[3], lat, lon));
    if (place && place.state) {
      const st = zones.filter((z) => z[7] === place.state), key = countyKey(place.county);
      const byCounty = key ? st.filter((z) => z[8] && z[8].split('|').includes(key)) : [];
      if (byCounty.length) return { zone: byCounty[0], by: 'county' };
      const stBox = st.filter((z) => inBox.includes(z) && !/Single Zone|Lambert$/.test(z[1]));   // statewide extras are never the default
      if (stBox.length) return { zone: smallest(stBox), by: 'state' };
      if (st.length) return { zone: st[0], by: 'state' };
    }
    const z = smallest(inBox);
    return { zone: z, by: z ? 'box' : null };
  }
  const suggestZone = (zones, lat, lon, place) => zoneMatch(zones, lat, lon, place).zone;
  function utmZone(lat, lon) {
    const zone = Math.min(60, Math.max(1, Math.floor((((lon + 180) % 360) + 360) % 360 / 6) + 1)), south = lat < 0;
    return { epsg: (south ? 32700 : 32600) + zone, name: `WGS 84 / UTM zone ${zone}${south ? 'S' : 'N'}`, proj: `+proj=utm +zone=${zone}${south ? ' +south' : ''} +datum=WGS84 +units=m` };
  }
  // The system the exports are written in. fwd(lat, lon) gives [easting, northing] in the chosen unit; a local
  // system has no fwd (the page measures from the south-west corner instead).
  function makeCrs(o, proj4) {
    const unit = FACTOR[o.unit] ? o.unit : 'm', k = unitFactor(unit);
    if (o.kind === 'local' || (o.kind === 'spcs' && !o.zone)) return { kind: 'local', name: 'Local grid, 0,0 at the south-west corner', epsg: null, unit, k, proj4text: null, fwd: null };
    let def, name, epsg;
    if (o.kind === 'spcs') {
      def = o.zone[2]; name = `NAD83 / ${o.zone[1]}${unit === 'm' ? '' : ` (${unit})`}`;
      epsg = unit === 'm' ? o.zone[0] : (unit === 'ftUS' ? o.zone[5] : o.zone[6]) || null;
    } else {
      const u = utmZone(o.lat, o.lon); def = u.proj; name = u.name + (unit === 'm' ? '' : ` (${unit})`); epsg = unit === 'm' ? u.epsg : null;
    }
    const proj4text = def.replace('+units=m', unit === 'ftUS' ? '+units=us-ft' : unit === 'ft' ? '+units=ft' : '+units=m') + ' +no_defs';
    const tf = proj4('+proj=longlat +datum=WGS84 +no_defs', def + ' +no_defs');
    return { kind: o.kind, name, epsg, unit, k, proj4text, fwd: (lat, lon) => { const p = tf.forward([lon, lat]); return [p[0] * k, p[1] * k]; } };
  }

  // ---------------------------------------------------------------- reading the surface
  function bilinear(g, x, y, a) {
    a = a || g.z;
    const fi = Math.min(g.cols - 1, Math.max(0, x / g.dx)), fj = Math.min(g.rows - 1, Math.max(0, y / g.dy));
    const i = Math.min(g.cols - 2, fi | 0), j = Math.min(g.rows - 2, fj | 0), u = fi - i, v = fj - j, k = j * g.cols + i;
    return a[k] * (1 - u) * (1 - v) + a[k + 1] * u * (1 - v) + a[k + g.cols] * (1 - u) * v + a[k + g.cols + 1] * u * v;
  }

  // Contour lines every `interval` units (k converts the grid's metres to units). Marching squares, then the
  // segments of each level are joined into lines. Points come back in metres; lv is in units.
  function contours(g, interval, k) {
    const { cols, rows, dx, dy, z } = g, byLevel = new Map();
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, q0 = z[a] * k, q1 = z[a + 1] * k, q2 = z[a + cols + 1] * k, q3 = z[a + cols] * k;
      const mn = Math.min(q0, q1, q2, q3), mx = Math.max(q0, q1, q2, q3);
      if (mn === mx) continue;
      for (let L = Math.ceil(mn / interval); L * interval <= mx; L++) {
        const lv = L * interval, s0 = q0 >= lv, s1 = q1 >= lv, s2 = q2 >= lv, s3 = q3 >= lv;
        if (s0 === s1 && s1 === s2 && s2 === s3) continue;
        // an edge is named by its lower-left node and direction: key = node * 2 (+1 when it runs north)
        const B = a * 2, Rt = (a + 1) * 2 + 1, T = (a + cols) * 2, Lf = a * 2 + 1, cr = [];
        if (s0 !== s1) cr.push(B); if (s1 !== s2) cr.push(Rt); if (s3 !== s2) cr.push(T); if (s0 !== s3) cr.push(Lf);
        let arr = byLevel.get(L); if (!arr) byLevel.set(L, arr = []);
        if (cr.length === 2) arr.push(cr);
        else if (cr.length === 4) { const hi = (q0 + q1 + q2 + q3) / 4 >= lv; if (s0 === hi) arr.push([B, Rt], [T, Lf]); else arr.push([Lf, B], [Rt, T]); }
      }
    }
    const pt = (key, lv) => {
      const north = key & 1, n = key >> 1, i = n % cols, j = (n / cols) | 0, n2 = north ? n + cols : n + 1, za = z[n] * k, zb = z[n2] * k;
      const t = zb === za ? 0.5 : (lv - za) / (zb - za);
      return [(i + (north ? 0 : t)) * dx, (j + (north ? t : 0)) * dy];
    };
    const out = [];
    for (const [L, segs] of byLevel) {
      const lv = L * interval, adj = new Map(), used = new Uint8Array(segs.length);
      segs.forEach((s, n) => s.forEach((key) => { let v = adj.get(key); if (!v) adj.set(key, v = []); v.push(n); }));
      const walk = (n, key) => {
        const keys = [key];
        while (n >= 0 && !used[n]) { used[n] = 1; const s = segs[n]; key = s[0] === key ? s[1] : s[0]; keys.push(key); const nx = adj.get(key); n = -1; if (nx) for (const m of nx) if (!used[m]) { n = m; break; } }
        return keys;
      };
      const lines = [];
      for (const [key, v] of adj) if (v.length === 1 && !used[v[0]]) lines.push(walk(v[0], key));   // open lines start at an edge of the grid
      segs.forEach((s, n) => { if (!used[n]) lines.push(walk(n, s[0])); });                         // what is left are rings
      for (const keys of lines) {
        if (keys.length < 3) continue;
        const closed = keys[0] === keys[keys.length - 1];
        out.push({ lv, major: ((L % 5) + 5) % 5 === 0, closed, pts: (closed ? keys.slice(0, -1) : keys).map((key) => pt(key, lv)) });
      }
    }
    return out;
  }

  // Ground along a line of points: a sample every `step` metres and one at every corner.
  function profile(g, pts, step) {
    if (!pts || pts.length < 2 || !(step > 0)) return [];
    const out = []; let s0 = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], len = Math.hypot(bx - ax, by - ay);
      if (!(len > 0)) continue;
      const n = Math.max(1, Math.ceil(len / step - 1e-9));
      for (let q = i === 0 ? 0 : 1; q <= n; q++) {
        const t = q / n, x = q === n ? bx : ax + (bx - ax) * t, y = q === n ? by : ay + (by - ay) * t;
        out.push({ s: s0 + len * t, x, y, z: bilinear(g, x, y) });
      }
      s0 += len;
    }
    return out;
  }

  // A raster too big for one request, cut into pieces of at most `max` pixels a side.
  function tilePlan(cols, rows, max) {
    const nx = Math.ceil(cols / max), ny = Math.ceil(rows / max), out = [];
    for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
      const c0 = Math.floor(tx * cols / nx), c1 = Math.floor((tx + 1) * cols / nx), r0 = Math.floor(ty * rows / ny), r1 = Math.floor((ty + 1) * rows / ny);
      out.push({ c0, r0, w: c1 - c0, h: r1 - r0 });
    }
    return out;
  }

  // Two counter-clockwise triangles per cell. With `inside`, only cells that have a node inside the boundary.
  function gridFaces(cols, rows, inside) {
    const f = new Uint32Array((cols - 1) * (rows - 1) * 6); let t = 0;
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
      const a = j * cols + i, b = a + 1, c = a + cols + 1, d = a + cols;
      if (inside && !(inside[a] || inside[b] || inside[c] || inside[d])) continue;
      f[t++] = a; f[t++] = b; f[t++] = c; f[t++] = a; f[t++] = c; f[t++] = d;
    }
    return t === f.length ? f : f.slice(0, t);
  }

  // ---------------------------------------------------------------- writers
  const xmlEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  const oneLine = (s) => String(s == null ? '' : s).replace(/[\r\n]+/g, ' ');
  const fileBase = (s) => String(s || '').replace(/[^A-Za-z0-9\- ]+/g, ' ').trim().replace(/\s+/g, '-').slice(0, 60) || 'site';

  // LandXML 1.2 TIN surface. pts is [E, N, Z, ...] in the chosen unit; faces index it from 0. Only points a
  // face uses are written. Returns pieces for a Blob (a full-detail surface is too long for one string).
  function landxml(o) {
    const { pts, faces } = o, n = pts.length / 3, id = new Uint32Array(n), parts = []; let next = 0, buf = [];
    const flush = () => { if (buf.length) { parts.push(buf.join('')); buf = []; } };
    const units = o.unit === 'm'
      ? '<Metric areaUnit="squareMeter" linearUnit="meter" volumeUnit="cubicMeter" temperatureUnit="celsius" pressureUnit="milliBars" diameterUnit="millimeter" angularUnit="decimal degrees" directionUnit="decimal degrees"/>'
      : `<Imperial areaUnit="squareFoot" linearUnit="${o.unit === 'ftUS' ? 'USSurveyFoot' : 'foot'}" volumeUnit="cubicYard" temperatureUnit="fahrenheit" pressureUnit="inHG" diameterUnit="inch" angularUnit="decimal degrees" directionUnit="decimal degrees"/>`;
    buf.push('<?xml version="1.0" encoding="UTF-8"?>\n',
      `<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2" date="${xmlEsc(o.date)}" time="${xmlEsc(o.time)}">\n`,
      ` <Units>${units}</Units>\n`,
      ` <CoordinateSystem name="${xmlEsc(o.crsName || 'Local')}"${o.epsg ? ` epsgCode="${o.epsg}"` : ''} desc="${xmlEsc(o.note || '')}"/>\n`,
      ' <Application name="Takeoff Studio 3D Earth exports" manufacturer="WPM" version="2"/>\n',
      ` <Surfaces>\n  <Surface name="${xmlEsc(o.name)}" desc="${xmlEsc(o.note || '')}">\n   <Definition surfType="TIN">\n    <Pnts>\n`);
    for (let i = 0; i < faces.length; i++) {
      const v = faces[i]; if (id[v]) continue; id[v] = ++next;
      buf.push(`<P id="${next}">${pts[v * 3 + 1].toFixed(3)} ${pts[v * 3].toFixed(3)} ${pts[v * 3 + 2].toFixed(3)}</P>\n`);
      if (buf.length > 20000) flush();
    }
    buf.push('    </Pnts>\n    <Faces>\n');
    for (let i = 0; i + 2 < faces.length; i += 3) { buf.push(`<F>${id[faces[i]]} ${id[faces[i + 1]]} ${id[faces[i + 2]]}</F>\n`); if (buf.length > 20000) flush(); }
    buf.push('    </Faces>\n   </Definition>\n  </Surface>\n </Surfaces>\n</LandXML>\n'); flush();
    return parts;
  }

  // Points as point,northing,easting,elevation,description. row(i) gives [N, E, Z] or null to skip.
  function pnezd(o) {
    const parts = []; let buf = (o.header || []).map((h) => `# ${oneLine(h)}\n`); buf.push('# point,northing,easting,elevation,description\n'); let id = 0;
    for (let i = 0; i < o.n; i++) {
      const r = o.row(i); if (!r) continue;
      buf.push(`${++id},${r[0].toFixed(3)},${r[1].toFixed(3)},${r[2].toFixed(2)},${o.desc || 'EG'}\n`);
      if (buf.length > 20000) { parts.push(buf.join('')); buf = []; }
    }
    parts.push(buf.join(''));
    return parts;
  }

  // DXF (R12 entities): contours as polylines at their elevation, the boundary at 0, an optional 3D profile
  // line, and spot elevations. All coordinates are already in the drawing's unit.
  function dxf(o) {
    const L = ['999', oneLine(o.header), '0', 'SECTION', '2', 'ENTITIES'], f = (v) => (+v).toFixed(3);
    const poly = (layer, color, pts, elev, closed) => {
      const flat = elev != null;
      L.push('0', 'POLYLINE', '8', layer, '62', color, '66', '1', '10', '0', '20', '0', '30', f(flat ? elev : 0), '70', String((closed ? 1 : 0) + (flat ? 0 : 8)));
      for (const p of pts) L.push('0', 'VERTEX', '8', layer, '10', f(p[0]), '20', f(p[1]), '30', f(flat ? elev : p[2]), ...(flat ? [] : ['70', '32']));
      L.push('0', 'SEQEND', '8', layer);
    };
    for (const c of o.contours || []) poly(c.major ? 'CONTOUR-MAJOR' : 'CONTOUR-MINOR', c.major ? '1' : '8', c.pts, c.lv, c.closed);
    if (o.boundary && o.boundary.length > 2) poly('SITE-BOUNDARY', '3', o.boundary, 0, true);
    if (o.profile && o.profile.length > 1) poly('PROFILE', '5', o.profile, null, false);
    for (const q of o.polys || []) poly(q.layer, String(q.color || 7), q.pts, q.elev == null ? 0 : q.elev, !!q.closed);   // any other linework, such as a land plan
    const th = o.textHeight || 1;
    for (const s of o.spots || []) {
      L.push('0', 'POINT', '8', 'SPOT-ELEV', '10', f(s.x), '20', f(s.y), '30', f(s.z));
      L.push('0', 'TEXT', '8', 'SPOT-ELEV', '10', f(s.x + th * 0.5), '20', f(s.y + th * 0.5), '30', f(s.z), '40', f(th), '1', oneLine(s.label));
    }
    L.push('0', 'ENDSEC', '0', 'EOF');
    return L.join('\r\n') + '\r\n';
  }

  function profileCsv(o) {
    const u = o.unit, rows = (o.header || []).map((h) => `# ${oneLine(h)}`);
    rows.push(`station_${u},elevation_${u},northing,easting,lat,lon`);
    for (const r of o.rows) rows.push(`${r.s.toFixed(2)},${r.z.toFixed(2)},${r.n.toFixed(3)},${r.e.toFixed(3)},${r.lat.toFixed(7)},${r.lon.toFixed(7)}`);
    return rows.join('\n') + '\n';
  }

  return { unitFactor, unitName, unitShort, suggestZone, zoneMatch, countyKey, utmZone, makeCrs, bilinear, contours, profile, tilePlan, gridFaces, landxml, pnezd, dxf, profileCsv, fileBase, xmlEsc };
});
