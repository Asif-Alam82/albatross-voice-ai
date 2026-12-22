// Vercel serverless function: real-time room availability proxy.
// Calls the authoritative Albatross Resort availability API fresh on every request
// (zero caching, zero stale snapshots, CORS-enabled for the Voice AI web app).
//
// GET  /api/availability?check_in=YYYY-MM-DD&check_out=YYYY-MM-DD&adults=2&children=0&room_type=...&quantity=1
// POST /api/availability { check_in, check_out, adults, children, room_type, quantity }
// GET  /api/availability?health=1

import {
  fetchLiveAvailability,
  fetchRoomCategories,
  DEFAULT_AVAILABILITY_API,
  ALLOWED_SLUGS
} from './_shared/availabilityClient.js';

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

function setCors(req, res) {
  const origin = req.headers.origin || '';
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return ok;
}

export default async function handler(req, res) {
  const origin = req.headers.origin || '';
  const originAllowed = setCors(req, res);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method === 'OPTIONS') {
    if (origin && !originAllowed) return res.status(403).json({ error: 'forbidden' });
    return res.status(204).end();
  }
  if (origin && !originAllowed) {
    return res.status(403).json({ error: 'forbidden' });
  }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'GET or POST only' });
  }

  const q = req.query || {};
  if (q.health) {
    return res.status(200).json({
      ok: true,
      source: DEFAULT_AVAILABILITY_API,
      allowedSlugs: ALLOWED_SLUGS
    });
  }

  const body = req.method === 'POST' && typeof req.body === 'object' && req.body ? req.body : {};
  const hasDates = !!(q.check_in || q.checkIn || q.check_out || q.checkOut || body.check_in || body.checkIn || body.check_out || body.checkOut);
  if (q.categories || (req.method === 'GET' && !hasDates)) {
    const catResult = await fetchRoomCategories();
    return res.status(catResult.ok ? 200 : 502).json(catResult);
  }

  const input = {
    check_in: q.check_in || q.checkIn || body.check_in || body.checkIn,
    check_out: q.check_out || q.checkOut || body.check_out || body.checkOut,
    adults: q.adults ?? body.adults ?? (q.guests ?? body.guests ?? 2),
    children: q.children ?? body.children ?? 0,
    room_type: q.room_type || q.roomType || body.room_type || body.roomType || null,
    quantity: q.quantity ?? body.quantity ?? 1
  };

  const result = await fetchLiveAvailability(input);
  const status = result.ok ? 200 : result.source === 'validation' ? 400 : 502;
  return res.status(status).json(result);
}
