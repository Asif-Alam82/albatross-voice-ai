// Snapshot nightly room availability from the Albatross Resort API into docs/availability.json.
// The browser can't call the API directly (no CORS header), so GitHub Actions runs this every ~15 min
// and the voice AI page reads the JSON from the same GitHub Pages site.
import { writeFile, readFile } from 'node:fs/promises';

const API = process.env.AVAILABILITY_API || 'https://albatross-resort.vercel.app/api/availability';
const DAYS = Number(process.env.SYNC_DAYS || 90);
const OUT = new URL('../docs/availability.json', import.meta.url);

// Dates are in Bangladesh time (UTC+6)
const bdToday = new Date(Date.now() + 6 * 3600 * 1000);
const ymd = (d) => d.toISOString().slice(0, 10);

async function fetchNight(checkIn, checkOut, attempt = 1) {
  try {
    const res = await fetch(`${API}?check_in=${checkIn}&check_out=${checkOut}&guests=1`, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data.results)) throw new Error('bad payload');
    return data.results;
  } catch (err) {
    if (attempt < 3) return fetchNight(checkIn, checkOut, attempt + 1);
    throw err;
  }
}

const nights = {};
const rooms = {};
const dates = [];
for (let i = 0; i < DAYS; i++) {
  const a = new Date(Date.UTC(bdToday.getUTCFullYear(), bdToday.getUTCMonth(), bdToday.getUTCDate() + i));
  const b = new Date(a);
  b.setUTCDate(b.getUTCDate() + 1);
  dates.push([ymd(a), ymd(b)]);
}

// small concurrency so we don't hammer the API
const CONCURRENCY = 6;
let idx = 0;
let failures = 0;
async function worker() {
  while (idx < dates.length) {
    const [ci, co] = dates[idx++];
    try {
      const results = await fetchNight(ci, co);
      nights[ci] = {};
      for (const r of results) {
        nights[ci][r.slug] = Number(r.available_rooms || 0);
        rooms[r.slug] = {
          slug: r.slug,
          display_name: r.display_name,
          price: Number(r.price || 0),
          max_capacity: Number(r.max_capacity || 2),
          sort_order: Number(r.sort_order || 99)
        };
      }
    } catch (err) {
      failures++;
      console.warn(`skip ${ci}: ${err.message}`);
    }
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

if (!Object.keys(nights).length) {
  console.error('No data fetched; keeping previous snapshot.');
  process.exit(0);
}

const sortedNights = Object.fromEntries(Object.keys(nights).sort().map(k => [k, nights[k]]));
const payload = {
  source: API,
  rooms: Object.values(rooms).sort((a, b) => a.sort_order - b.sort_order),
  nights: sortedNights
};

// Only rewrite when availability actually changed (avoids empty commits)
let prev = null;
try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch {}
const changed = !prev || JSON.stringify({ r: prev.rooms, n: prev.nights }) !== JSON.stringify({ r: payload.rooms, n: payload.nights });
if (changed) {
  payload.updated = new Date().toISOString();
  await writeFile(OUT, JSON.stringify(payload) + '\n');
  console.log(`Saved ${Object.keys(sortedNights).length} nights (${failures} failed).`);
} else {
  console.log('No change.');
}
