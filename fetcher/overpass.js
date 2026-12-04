// Overpass API (OpenStreetMap, ODbL) shared by museums.js and cables.js: mirror failover, back-off, too-heavy boxes split in four
const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const UA = 'WorldView-fetcher/1.0 (+https://flights.sinnema.ch)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => console.log(new Date().toISOString(), m);

// One query; null = too heavy (HTTP 504, timeout or memory remark): the caller splits the box
let mirror = 0, failures = 0;
export async function overpass(q, tag) {
    for (let attempt = 0; attempt < 9; attempt++) {
        // After each round past all servers: back off (30 s, 60 s)
        if (attempt && attempt % MIRRORS.length === 0) await sleep(30000 * attempt / MIRRORS.length);
        const url = MIRRORS[mirror % MIRRORS.length], host = new URL(url).host;
        let r, j;
        try {
            r = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(240000) });
        } catch (err) { log(`${tag}: ${host} ${err.message}`); mirror++; continue; } // network/timeout: next server
        if (r.status === 504) { // query too heavy: caller splits
            log(`${tag}: ${host} HTTP 504, splitting`);
            mirror++;
            if (++failures > 20) throw new Error('Overpass unavailable');
            return null;
        }
        if (!r.ok) { log(`${tag}: ${host} HTTP ${r.status}`); mirror++; continue; } // busy/overloaded: next server
        try { j = await r.json(); } catch { mirror++; continue; } // HTML error page
        if (j.remark && /runtime error|timed out|out of memory/i.test(j.remark)) return null;
        return j.elements || [];
    }
    throw new Error('all Overpass servers busy');
}

// All elements of a box: query(s, w, n, e) builds the Overpass text; a too-heavy box is split in four (at most 4 levels)
export async function collect(query, s, w, n, e, tag, depth = 0) {
    if (!depth) failures = 0;
    const els = await overpass(query(s, w, n, e), `${tag} (${s},${w},${n},${e})`);
    await sleep(2000);
    if (els) return els;
    if (depth >= 4) { log(`${tag}: ${s},${w},${n},${e} skipped (too dense)`); return []; }
    const ms = (s + n) / 2, mw = (w + e) / 2, out = [];
    for (const [a, b, c, d] of [[s, w, ms, mw], [s, mw, ms, e], [ms, w, n, mw], [ms, mw, n, e]]) out.push(...await collect(query, a, b, c, d, tag, depth + 1));
    return out;
}
