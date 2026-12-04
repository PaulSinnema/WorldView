// Museums: OpenStreetMap tourism=museum via Overpass (ODbL), worldwide in 30° boxes (dense boxes split automatically)
// row: [id, lon, lat, name, typeIndex, wikidata, website, openingHours, wiki(0/1), country ISO2, place]
// Boxes are fetched one at a time (nearest to UTC+1 first); server.js writes each box's 5° tiles right away
import { loadCountries, countryOf } from './countries.js';
import { loadPlaces, placeOf } from './places.js';
import { collect } from './overpass.js';

export const TILE = 5, BOX = 30;
const TOP = 6000;
const TYPES = ['art', 'history', 'local', 'science', 'technology', 'natural_history', 'military', 'transport', 'railway', 'open_air', 'archaeological', 'other'];
const r4 = v => Math.round(v * 1e4) / 1e4;
const log = m => console.log(new Date().toISOString(), m);

// All 30° boxes as [south, west], nearest to UTC+1 (Central Europe, 50°N 15°E) first
export const BOXES = (() => {
    const b = [];
    for (let s = -90; s < 90; s += BOX) for (let w = -180; w < 180; w += BOX) b.push([s, w]);
    const dist = ([s, w]) => { const dl = Math.abs(w + BOX / 2 - 15); return Math.hypot(s + BOX / 2 - 50, Math.min(dl, 360 - dl)); };
    return b.sort((a, c) => dist(a) - dist(c));
})();

export const tileKey = (lon, lat) => `${Math.floor(lon / TILE)}_${Math.floor(lat / TILE)}`;
// Tile key "x_y" lies inside box [s, w]
export function tileInBox(k, s, w) {
    const [x, y] = k.split('_').map(Number);
    return x >= w / TILE && x < (w + BOX) / TILE && y >= s / TILE && y < (s + BOX) / TILE;
}

// One 30° box → { tiles: Map key -> rows, count }; throws when Overpass fails
export async function fetchBox(s, w) {
    await loadCountries().catch(e => log(`museums: countries ${e.message}`)); // without: filled in later
    await loadPlaces().catch(e => log(`museums: places ${e.message}`));
    const els = await collect((a, b, c, d) => `[out:json][timeout:120];nwr["tourism"="museum"](${a},${b},${c},${d});out center tags;`, s, w, s + BOX, w + BOX, 'museums');
    const seen = new Set(), tiles = new Map();
    let count = 0;
    for (const el of els) {
        const t = el.tags || {}, lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
        const name = t.name || t['name:en'];
        if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const la = r4(lat), lo = r4(lon);
        if (la < s || la >= s + BOX || lo < w || lo >= w + BOX) continue; // on the edge: belongs to the neighbouring box
        // Deduplicate (node + building of the same museum)
        const id = el.type[0] + el.id, dup = `${name}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
        if (seen.has(id) || seen.has(dup)) continue;
        seen.add(id); seen.add(dup);
        let ti = TYPES.indexOf((t['museum:type'] || t.museum || '').split(';')[0].trim());
        if (ti < 0) ti = TYPES.length - 1;
        const qid = /^Q\d+$/.test(t.wikidata || '') ? t.wikidata : '';
        const k = tileKey(lo, la);
        if (!tiles.has(k)) tiles.set(k, []);
        const cc = countryOf(lo, la, (t['addr:country'] || '').toUpperCase());
        const city = (t['addr:city'] || '').trim() || placeOf(lo, la);
        const row = [id, lo, la, name, ti, qid, t.website || t['contact:website'] || '', t.opening_hours || '', qid && t.wikipedia ? 1 : 0];
        if (cc !== null && city !== null) row.push(cc, city); // maps not loaded: fillPlaces adds them later
        tiles.get(k).push(row);
        count++;
    }
    return { tiles, count };
}

// Missing country/place fields (tiles from before 1.20.0) → filled in; returns true when rows changed
export async function fillPlaces(rows) {
    if (rows.every(r => r.length >= 11)) return false;
    await loadCountries();
    await loadPlaces();
    for (const r of rows) {
        if (r.length < 10) { r[8] ??= 0; r[9] = countryOf(r[1], r[2]) ?? ''; }
        if (r.length < 11) r[10] = placeOf(r[1], r[2]) ?? '';
    }
    return true;
}

// Index from all tiles on disk; top = museums with a Wikipedia article, spread evenly when there are more than TOP
// countries = { ISO2: count }; byCountry = Map ISO2 -> rows (for museums/cc/{ISO2}.json)
export function buildIndex(tiles) {
    let top = [];
    const byCountry = new Map();
    for (const rows of tiles.values()) for (const r of rows) {
        if (r[8]) top.push(r);
        const cc = r[9] || '';
        if (!cc) continue;
        if (!byCountry.has(cc)) byCountry.set(cc, []);
        byCountry.get(cc).push(r);
    }
    if (top.length > TOP) { const step = top.length / TOP; top = Array.from({ length: TOP }, (_, i) => top[Math.floor(i * step)]); }
    const countries = Object.fromEntries([...byCountry].map(([cc, rows]) => [cc, rows.length]));
    return { index: { t: Math.round(Date.now() / 1000), fields: 11, tile: TILE, tiles: [...tiles.keys()], types: TYPES, countries, top }, byCountry };
}
