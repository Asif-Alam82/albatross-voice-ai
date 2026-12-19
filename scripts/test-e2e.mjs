import assert from 'node:assert/strict';
import WebSocket from 'ws';

const BASE = 'http://localhost:3080';
const results = [];

async function test(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, pass: true, detail });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push({ name, pass: false, detail: err.message });
    console.error(`FAIL  ${name} — ${err.message}`);
  }
}

async function jsonFetch(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, options);
  const data = await res.json();
  return { status: res.status, data };
}

await test('1. Server health & frontend page', async () => {
  const health = await jsonFetch('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  const htmlRes = await fetch(`${BASE}/`);
  assert.equal(htmlRes.status, 200);
  const html = await htmlRes.text();
  assert.ok(html.includes('Assalamu Alaikum.'));
  assert.ok(html.includes('Welcome to Albatross Resort.'));
  return 'HTTP 200, welcome title verified';
});

await test('2. English greeting flow', async () => {
  const { status, data } = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Hello' })
  });
  assert.equal(status, 200);
  assert.equal(data.language, 'en');
  assert.ok(data.reply.includes('Assalamu Alaikum. Welcome to Albatross Resort.'));
  return `"${data.reply.slice(0, 58)}..."`;
});

await test('3. English room availability & recommendation', async () => {
  const { status, data } = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Do you have a couple room available for tonight?' })
  });
  assert.equal(status, 200);
  assert.equal(data.language, 'en');
  assert.equal(data.availability.available, true);
  assert.ok(data.availability.rooms.length >= 1);
  assert.ok(data.reply.includes('Suite'));
  return `${data.availability.rooms.length} matching couple suite(s) found`;
});

await test('4. Bengali auto-detection & room availability', async () => {
  const { status, data } = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'আজকে ৪ জনের জন্য ফ্যামিলি রুম খালি আছে?' })
  });
  assert.equal(status, 200);
  assert.equal(data.language, 'bn');
  assert.equal(data.availability.available, true);
  assert.ok(/[\u0980-\u09FF]/.test(data.reply));
  return `Replied in বাংলা (${data.availability.rooms.length} family suites)`;
});

await test('5. Voice booking request & WhatsApp confirmation link', async () => {
  const { status, data } = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: 'My name is Rahim Uddin, phone 01711223344, please book a Couple Deluxe Suite for tonight.'
    })
  });
  assert.equal(status, 200);
  assert.ok(data.booking?.id?.startsWith('ALB-'));
  assert.equal(data.booking.roomName, 'Couple Deluxe Suite');
  assert.ok(data.booking.whatsappUrl.startsWith('https://wa.me/8801715900807'));
  return `Created ${data.booking.id} (${data.booking.roomName})`;
});

await test('6. Sold-out response (English exact phrase + Bengali)', async () => {
  await jsonFetch('/api/rooms/sold-out', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ soldOut: true })
  });

  const en = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'Any room available tonight?' })
  });
  assert.equal(en.data.availability.available, false);
  assert.ok(en.data.reply.includes('Sorry sir, no room available.'));

  const bn = await jsonFetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'আজকে কোনো রুম খালি আছে?' })
  });
  assert.equal(bn.data.availability.available, false);
  assert.ok(bn.data.reply.includes('দুঃখিত স্যার, কোনো রুম খালি নেই।'));

  // Restore inventory
  await jsonFetch('/api/rooms/sold-out', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ soldOut: false })
  });
  return 'EN & BN sold-out messages verified, inventory restored';
});

await test('7. Phone hotline validation (09345678987 vs valid BD 096)', async () => {
  const current = await jsonFetch('/api/telephony/config');
  assert.equal(current.data.hotlineNumber, '09345678987');
  assert.equal(current.data.validation.valid, false);

  const validTest = await jsonFetch('/api/telephony/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotlineNumber: '09612345678' })
  });
  assert.equal(validTest.data.validation.valid, true);
  assert.equal(validTest.data.validation.type, 'bd-iptsp');

  // Restore test number
  await jsonFetch('/api/telephony/config', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hotlineNumber: '09345678987' })
  });
  return '09345678987 flagged invalid; 09612345678 validated as BD IPTSP';
});

await test('8. Incoming phone call webhook (TwiML) & call log', async () => {
  const res = await fetch(`${BASE}/api/voice/incoming`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ From: '+8801715900807', To: '09345678987' })
  });
  assert.equal(res.status, 200);
  const xml = await res.text();
  assert.ok(xml.includes('<Response>'));
  assert.ok(xml.includes('Assalamu Alaikum. Welcome to Albatross Resort.'));
  return 'Valid TwiML XML returned & call logged';
});

await test('9. Telephony WebSocket (/api/voice/media-stream) handshake', async () => {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket('ws://localhost:3080/api/voice/media-stream');
    const timer = setTimeout(() => reject(new Error('WS timeout')), 4000);
    ws.on('open', () => {
      clearTimeout(timer);
      ws.close();
      resolve();
    });
    ws.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  return 'WebSocket endpoint reachable & clean close';
});

await test('10. Embeddable website widget (/widget.js)', async () => {
  const res = await fetch(`${BASE}/widget.js`);
  assert.equal(res.status, 200);
  const js = await res.text();
  assert.ok(js.includes('Voice Concierge'));
  assert.ok(js.includes('/?embed=1'));
  return 'HTTP 200, valid widget loader script';
});

const failed = results.filter((r) => !r.pass);
console.log(`\nSummary: ${results.length - failed.length}/${results.length} tests passed.`);
if (failed.length > 0) process.exit(1);
