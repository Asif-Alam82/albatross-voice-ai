import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveRoomSlug,
  fetchLiveAvailability,
  isIsoDate,
  bdTodayIso,
  addDaysIso,
  ALLOWED_SLUGS
} from '../api/_shared/availabilityClient.js';
import availabilityHandler from '../api/availability.js';

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(c) { statusCode = c; return this; },
    json(obj) { body = obj; return this; },
    end() { return this; },
    get statusCode() { return statusCode; },
    get headers() { return headers; },
    get body() { return body; }
  };
}

test('1. room_type slug resolution maps English, Bangla, and exact slugs accurately', () => {
  for (const slug of ALLOWED_SLUGS) {
    assert.equal(resolveRoomSlug(slug), slug);
  }
  assert.equal(resolveRoomSlug('Premium VIP Couple Suite'), 'single');
  assert.equal(resolveRoomSlug('VIP Family Suite'), 'double');
  assert.equal(resolveRoomSlug('Couple Deluxe Suite'), 'deluxe');
  assert.equal(resolveRoomSlug('কাপল ডিলাক্স'), 'deluxe');
  assert.equal(resolveRoomSlug('Family Deluxe Suite'), 'suite');
  assert.equal(resolveRoomSlug('ফ্যামিলি ডিলাক্স'), 'suite');
  assert.equal(resolveRoomSlug('Couple Economy'), 'family');
  assert.equal(resolveRoomSlug('Family Economy Suite'), 'junior-suite');
  assert.equal(resolveRoomSlug('Triple Room'), 'twin-room');
  assert.equal(resolveRoomSlug('ট্রিপল রুম'), 'twin-room');
  assert.equal(resolveRoomSlug(''), null);
});

test('2. Live API returns real-time availability for today (Bangladesh UTC+6)', async () => {
  const today = bdTodayIso();
  const tomorrow = addDaysIso(today, 1);
  const res = await fetchLiveAvailability({
    check_in: today,
    check_out: tomorrow,
    adults: 2,
    children: 0,
    quantity: 1
  });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'live-api');
  assert.equal(res.check_in, today);
  assert.equal(res.check_out, tomorrow);
  assert.ok(Array.isArray(res.all_categories));
  assert.equal(res.all_categories.length, 7);
  assert.ok(typeof res.race_condition_note === 'string' && res.race_condition_note.length > 0);
});

test('3. Live API reflects distinct date-specific inventory across future dates', async () => {
  const r1 = await fetchLiveAvailability({ check_in: '2026-12-23', check_out: '2026-12-24', adults: 2 });
  const r2 = await fetchLiveAvailability({ check_in: '2027-02-10', check_out: '2027-02-11', adults: 2 });
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  const map1 = Object.fromEntries(r1.all_categories.map(x => [x.slug, x.available_rooms]));
  const map2 = Object.fromEntries(r2.all_categories.map(x => [x.slug, x.available_rooms]));
  assert.notDeepEqual(map1, map2, 'Different dates must reflect date-specific inventory');
});

test('4. Multi-room quantity check blocks over-booking requests', async () => {
  const res = await fetchLiveAvailability({
    check_in: '2026-12-23',
    check_out: '2026-12-24',
    adults: 2,
    room_type: 'deluxe',
    quantity: 99
  });
  assert.equal(res.ok, true);
  assert.equal(res.available, false);
  assert.equal(res.rooms.length, 0);
  assert.equal(res.requested_slug, 'deluxe');
});

test('5. Bengali room_type query resolves slug and returns Bangla room name', async () => {
  const res = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 2,
    children: 2,
    room_type: 'ফ্যামিলি ডিলাক্স',
    quantity: 1
  });
  assert.equal(res.ok, true);
  assert.equal(res.requested_slug, 'suite');
  assert.equal(res.available, true);
  assert.equal(res.rooms[0].name_bn, 'ফ্যামিলি ডিলাক্স স্যুট');
  assert.ok(res.rooms[0].price > 0);
});

test('6. Past date is rejected cleanly before calling upstream API', async () => {
  assert.equal(isIsoDate('2025-01-01'), true);
  assert.equal(isIsoDate('2026-13-40'), false);
  const res = await fetchLiveAvailability({ check_in: '2025-01-01', check_out: '2025-01-02' });
  assert.equal(res.ok, false);
  assert.equal(res.available, false);
  assert.equal(res.source, 'validation');
  assert.equal(res.reason, 'past_date');
});

test('7. Upstream API failure never uses stale data and tells guest reception must confirm', async () => {
  const res = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 2,
    fetchImpl: async () => { throw new Error('network down'); }
  });
  assert.equal(res.ok, false);
  assert.equal(res.available, null);
  assert.equal(res.source, 'unavailable');
  assert.equal(res.rooms.length, 0);
  assert.match(res.message, /reception/i);
  assert.match(res.message, /\+8801715900807/);
});

test('8. Serverless /api/availability sets no-store Cache-Control and CORS headers (GET & POST)', async () => {
  const getRes = mockRes();
  await availabilityHandler({
    method: 'GET',
    headers: { origin: 'https://asif-alam82.github.io' },
    query: { health: '1' }
  }, getRes);
  assert.equal(getRes.statusCode, 200);
  assert.equal(getRes.headers['access-control-allow-origin'], 'https://asif-alam82.github.io');
  assert.match(getRes.headers['cache-control'], /no-store/);
  assert.equal(getRes.body.ok, true);

  const postRes = mockRes();
  await availabilityHandler({
    method: 'POST',
    headers: { origin: 'https://asif-alam82.github.io' },
    query: {},
    body: { check_in: '2027-02-10', check_out: '2027-02-11', adults: 2, children: 0, room_type: 'deluxe', quantity: 1 }
  }, postRes);
  assert.equal(postRes.statusCode, 200);
  assert.equal(postRes.body.source, 'live-api');
  assert.equal(postRes.body.requested_slug, 'deluxe');
});

test('9. Voice & text booking flow pre-check sees real-time quantity and blocks sold-out category', async () => {
  // Mocked upstream where deluxe=0, suite=3
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      results: [
        { slug: 'deluxe', display_name: 'Couple Deluxe Suite', price: 2500, available_rooms: 0, max_capacity: 0, sort_order: 3 },
        { slug: 'suite', display_name: 'Family Deluxe Suite', price: 3000, available_rooms: 3, max_capacity: 4, sort_order: 4 }
      ]
    })
  });
  const soldOutCheck = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 2,
    room_type: 'deluxe',
    quantity: 1,
    fetchImpl: mockFetch
  });
  assert.equal(soldOutCheck.available, false);
  assert.equal(soldOutCheck.requested_room_status.available_rooms, 0);

  const okCheck = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 4,
    room_type: 'suite',
    quantity: 2,
    fetchImpl: mockFetch
  });
  assert.equal(okCheck.available, true);
  assert.equal(okCheck.rooms[0].available_rooms, 3);
  assert.equal(okCheck.rooms[0].can_fulfill_quantity, true);
});

test('10. Ambiguous room aliases (VIP, Deluxe, Economy) return null so AI asks Couple or Family', () => {
  assert.equal(resolveRoomSlug('VIP room'), null);
  assert.equal(resolveRoomSlug('ভিআইপি রুম'), null);
  assert.equal(resolveRoomSlug('Deluxe room'), null);
  assert.equal(resolveRoomSlug('ডিলাক্স রুম'), null);
  assert.equal(resolveRoomSlug('Economy room'), null);
  assert.equal(resolveRoomSlug('ইকোনমি রুম'), null);
});

test('11. Snapshot and static fallbacks cannot produce positive availability claims in docs/index.html', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes("const isUnverifiedLive = availabilitySource !== 'live';"), 'processUserText must require availabilitySource === live');
  assert.ok(html.includes("} else if (availabilitySource !== 'live') {"), 'handleLiveToolCall legacy alias must require availabilitySource === live');
  assert.ok(!html.includes("const isStaticDate = !!(draft.checkIn && availabilitySource === 'static');"), 'old static-only check must be removed');
});

test('12. Booking confirmation wording clarifies reception must confirm first (BN & EN)', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes('আপনার বুকিং অনুরোধটি পাঠানো হবে। রিসোর্টের রিসেপশন থেকে নিশ্চিত করার পরই আপনার বুকিং কনফার্ম হবে।'));
  assert.ok(html.includes('Your booking request will be submitted. Your reservation will only be confirmed after reception verifies and approves it.'));
  assert.ok(!html.includes('নিচের হোয়াটসঅ্যাপ বাটনে ট্যাপ করলেই বুকিং কনফার্ম হয়ে যাবে।'));
  assert.ok(!html.includes('Just tap Confirm on WhatsApp below to complete your booking'));
});

test('13. create_booking strictly requires availabilitySource === live (blocks unverified/static/snapshot)', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8');
  assert.ok(html.includes("error: 'availability_unverified'"));
  assert.ok(!html.includes("} else if (availabilitySource !== 'static' && Number(chosen.units) <= 0) {"));
});

test('14. /api/availability rejects disallowed Origin with 403 and allows no-Origin server-to-server requests', async () => {
  const blockedRes = mockRes();
  await availabilityHandler({
    method: 'GET',
    headers: { origin: 'https://evil.example.com' },
    query: { health: '1' }
  }, blockedRes);
  assert.equal(blockedRes.statusCode, 403);
  assert.equal(blockedRes.body.error, 'forbidden');

  const preflightBlocked = mockRes();
  await availabilityHandler({
    method: 'OPTIONS',
    headers: { origin: 'https://evil.example.com' },
    query: {}
  }, preflightBlocked);
  assert.equal(preflightBlocked.statusCode, 403);

  const s2sRes = mockRes();
  await availabilityHandler({
    method: 'GET',
    headers: {},
    query: { health: '1' }
  }, s2sRes);
  assert.equal(s2sRes.statusCode, 200);
  assert.equal(s2sRes.body.ok, true);
});

test('15. Capacity sanity check rejects rooms where max_capacity * quantity < totalGuests', async () => {
  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      results: [
        { slug: 'deluxe', display_name: 'Couple Deluxe Suite', price: 2500, available_rooms: 3, max_capacity: 2, sort_order: 3 }
      ]
    })
  });
  const tooSmall = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 4,
    children: 0,
    room_type: 'deluxe',
    quantity: 1,
    fetchImpl: mockFetch
  });
  assert.equal(tooSmall.available, false);
  assert.equal(tooSmall.rooms.length, 0);

  const enough = await fetchLiveAvailability({
    check_in: '2027-02-10',
    check_out: '2027-02-11',
    adults: 4,
    children: 0,
    room_type: 'deluxe',
    quantity: 2,
    fetchImpl: mockFetch
  });
  assert.equal(enough.available, true);
  assert.equal(enough.rooms[0].can_fulfill_capacity, true);
  assert.equal(enough.rooms[0].can_fulfill_request, true);
});

test('16. API 1 fetchRoomCategories returns dynamic live categories from www.albatrossresort.com', async () => {
  const { fetchRoomCategories } = await import('../api/_shared/availabilityClient.js');
  const res = await fetchRoomCategories();
  assert.equal(res.ok, true);
  assert.equal(res.source, 'live-api');
  assert.ok(Array.isArray(res.categories) && res.categories.length === 7);
  assert.ok(res.categories.every(c => c.slug && c.display_name && c.price > 0));

  const proxyRes = mockRes();
  await availabilityHandler({
    method: 'GET',
    headers: { origin: 'https://asif-alam82.github.io' },
    query: { categories: '1' }
  }, proxyRes);
  assert.equal(proxyRes.statusCode, 200);
  assert.equal(proxyRes.body.categories.length, 7);
  assert.match(proxyRes.headers['cache-control'], /no-store/);
});

test('17. Two guests, two nights (2026-12-24 to 2026-12-26) calculates nights and total_estimated_price', async () => {
  const res = await fetchLiveAvailability({
    check_in: '2026-12-24',
    check_out: '2026-12-26',
    adults: 2,
    children: 0,
    quantity: 1
  });
  assert.equal(res.ok, true);
  assert.equal(res.nights, 2);
  assert.equal(res.guests, 2);
  assert.ok(res.available);
  for (const r of res.rooms) {
    assert.equal(r.currency, 'BDT');
    assert.equal(r.nightly_price, r.price);
    assert.equal(r.total_estimated_price, r.price * 2);
  }
});

test('18. Different guest counts enforce capacity filtering accurately', async () => {
  const g1 = await fetchLiveAvailability({ check_in: '2026-12-24', check_out: '2026-12-26', adults: 1 });
  const g4 = await fetchLiveAvailability({ check_in: '2026-12-24', check_out: '2026-12-26', adults: 4 });
  const g8 = await fetchLiveAvailability({ check_in: '2026-12-24', check_out: '2026-12-26', adults: 8 });
  assert.equal(g1.ok, true);
  assert.equal(g4.ok, true);
  assert.equal(g8.ok, true);
  assert.ok(g4.rooms.every(r => r.max_capacity >= 4));
  assert.ok(g8.rooms.every(r => r.max_capacity >= 8));
});

test('19. Invalid date range (check_out <= check_in) and malformed dates return 400 validation error', async () => {
  const r = await fetchLiveAvailability({ check_in: '2026-12-26', check_out: '2026-12-24', adults: 2 });
  assert.equal(r.ok, false);
  assert.equal(r.source, 'validation');
  assert.equal(r.reason, 'invalid_date_range');

  const sameDay = await fetchLiveAvailability({ check_in: '2026-12-24', check_out: '2026-12-24', adults: 2 });
  assert.equal(sameDay.ok, false);
  assert.equal(sameDay.reason, 'invalid_date_range');

  const badFmt = await fetchLiveAvailability({ check_in: '24-12-2026', check_out: '26-12-2026', adults: 2 });
  assert.equal(badFmt.ok, false);
  assert.equal(badFmt.reason, 'invalid_date_format');

  const proxyRes = mockRes();
  await availabilityHandler({
    method: 'GET',
    headers: { origin: 'https://asif-alam82.github.io' },
    query: { check_in: '2026-12-26', check_out: '2026-12-24', guests: '2' }
  }, proxyRes);
  assert.equal(proxyRes.statusCode, 400);
});

test('20. Empty results response reports available=false and suggests alternative dates', async () => {
  const res = await fetchLiveAvailability({
    check_in: '2026-12-24',
    check_out: '2026-12-26',
    adults: 2,
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ results: [] }) })
  });
  assert.equal(res.ok, true);
  assert.equal(res.available, false);
  assert.equal(res.rooms.length, 0);
  assert.match(res.message, /alternative dates/i);
});

test('21. fetchRoomCategories handles API failure with zero hardcoded fallback', async () => {
  const { fetchRoomCategories } = await import('../api/_shared/availabilityClient.js');
  const res = await fetchRoomCategories({
    fetchImpl: async () => ({ ok: false, status: 503, json: async () => ({}) })
  });
  assert.equal(res.ok, false);
  assert.equal(res.source, 'unavailable');
  assert.equal(res.categories.length, 0);
});
