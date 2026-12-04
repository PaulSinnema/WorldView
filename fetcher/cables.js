// Communication cables from OpenStreetMap (ODbL) via Overpass, worldwide in 60° boxes, served as cables.json (refreshed monthly)
// { t, src, s: scale, c: [[osm way id, name, operator, sea(1/0), km, [dx, dy, ...] delta-encoded integers (degrees * s), {extra tags}]] }
import { collect } from './overpass.js';

const BOX = 60, SCALE = 1000, TOL = 0.005; // ≈ 500 m simplification
const log = m => console.log(new Date().toISOString(), m);
// Short key in cables.json -> OSM tag
const EXTRA = { own: 'owner', med: 'telecom:medium', cap: 'capacity', n: 'cables', ref: 'ref', loc: 'location', since: 'start_date', web: 'website', wp: 'wikipedia', wd: 'wikidata', desc: 'description', cat: 'seamark:cable_submarine:category' };

// Lines: communication=line (mostly sea cables, the main land routes), telecom=line, and sea-chart cables for data/telephone
const query = (s, w, n, e) => `[out:json][timeout:180];(
way["communication"="line"](${s},${w},${n},${e});
way["telecom"="line"](${s},${w},${n},${e});
way["seamark:type"="cable_submarine"]["seamark:cable_submarine:category"~"fibre_optic|telephone|telegraph"](${s},${w},${n},${e});
);out tags geom;`;

// Douglas-Peucker in degrees
function simplify(pts, tol) {
    if (pts.length < 3) return pts;
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [a, b] = stack.pop();
        const [ax, ay] = pts[a], [bx, by] = pts[b];
        const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
        let max = 0, idx = -1;
        for (let i = a + 1; i < b; i++) {
            const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / len;
            if (d > max) { max = d; idx = i; }
        }
        if (max > tol && idx > 0) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
    }
    return pts.filter((_, i) => keep[i]);
}
const rad = d => d * Math.PI / 180;
function km(pts) {
    let s = 0;
    for (let i = 1; i < pts.length; i++) {
        const [x1, y1] = pts[i - 1], [x2, y2] = pts[i];
        const h = Math.sin(rad(y2 - y1) / 2) ** 2 + Math.cos(rad(y1)) * Math.cos(rad(y2)) * Math.sin(rad(x2 - x1) / 2) ** 2;
        s += 2 * 6371 * Math.asin(Math.sqrt(h));
    }
    return Math.round(s);
}
// Under the sea: tagged so, or a sea-chart cable
const isSea = t => t.submarine === 'yes' || t.location === 'underwater' || t.location === 'submarine' || t['seamark:type'] === 'cable_submarine';

export async function fetchCables() {
    const seen = new Set(), c = [];
    for (let s = -90; s < 90; s += BOX) for (let w = -180; w < 180; w += BOX) {
        const els = await collect(query, s, w, s + BOX, w + BOX, 'cables');
        for (const el of els) {
            if (el.type !== 'way' || seen.has(el.id) || !el.geometry?.length) continue; // a way crossing boxes comes once
            seen.add(el.id);
            const t = el.tags || {}, raw = el.geometry.filter(g => g).map(g => [g.lon, g.lat]);
            if (t.power) continue; // power line or cable tagged as telecom too: not a data cable on its own
            if (raw.length < 2) continue;
            const d = []; let px = 0, py = 0;
            for (const [x, y] of simplify(raw, TOL).map(([x, y]) => [Math.round(x * SCALE), Math.round(y * SCALE)])) {
                if (d.length && x === px && y === py) continue;
                d.push(x - px, y - py); px = x; py = y;
            }
            if (d.length < 4) continue;
            // Extra facts for the info box, only the tags present
            const x = {};
            for (const [k, v] of Object.entries(EXTRA)) if (t[v]) x[k] = t[v];
            c.push([el.id, t.name || t['name:en'] || t['seamark:name'] || '', t.operator || t.owner || '', isSea(t) ? 1 : 0, km(raw), d, x]);
        }
        log(`cables: box ${s},${w} done, ${c.length} lines so far`);
    }
    if (c.length < 200) throw new Error(`only ${c.length} cables, old file kept`);
    return { t: Math.round(Date.now() / 1000), src: 'OpenStreetMap (ODbL)', s: SCALE, c };
}
