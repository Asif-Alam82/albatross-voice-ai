// Shared real-time room availability client for Albatross Resort Voice AI.
// Queries the authoritative resort availability API fresh on every call (NO caching).
// Never invents room counts, prices, or availability if the upstream API fails.

export const DEFAULT_AVAILABILITY_API =
  process.env.AVAILABILITY_API_URL || 'https://albatross-resort.vercel.app/api/availability';

export const ALLOWED_SLUGS = [
  'single',
  'double',
  'deluxe',
  'suite',
  'family',
  'junior-suite',
  'twin-room'
];

export const ROOM_NAMES_BN = {
  single: 'প্রিমিয়াম ভিআইপি কাপল স্যুট',
  double: 'প্রিমিয়াম ভিআইপি ফ্যামিলি স্যুট',
  deluxe: 'কাপল ডিলাক্স স্যুট',
  suite: 'ফ্যামিলি ডিলাক্স স্যুট',
  family: 'কাপল ইকোনমি স্যুট',
  'junior-suite': 'ফ্যামিলি ইকোনমি স্যুট',
  'twin-room': 'ফ্যামিলি ইকোনমি ট্রিপল রুম'
};

/**
 * Resolves a free-form English/Bangla/Banglish room_type string to the API's exact slug.
 * Returns null if no specific category matches (meaning "any room category").
 * @param {string | null | undefined} raw
 * @returns {string | null}
 */
export function resolveRoomSlug(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (ALLOWED_SLUGS.includes(s)) return s;

  // Specific multi-word matches first so "couple deluxe" doesn't match "couple economy"
  if (/vip.*family|family.*vip|প্রিমিয়াম.*ফ্যামিলি|ভিআইপি.*ফ্যামিলি/.test(s)) return 'double';
  if (/vip.*couple|couple.*vip|premium.*vip|প্রিমিয়াম.*কাপল|ভিআইপি.*কাপল/.test(s)) return 'single';
  if (/couple.*deluxe|deluxe.*couple|কাপল.*ডিলাক্স/.test(s)) return 'deluxe';
  if (/family.*deluxe|deluxe.*family|ফ্যামিলি.*ডিলাক্স/.test(s)) return 'suite';
  if (/couple.*economy|economy.*couple|কাপল.*ইকোনমি/.test(s)) return 'family';
  if (/triple|twin|ট্রিপল|টুইন/.test(s)) return 'twin-room';
  if (/family.*economy|economy.*family|junior|ফ্যামিলি.*ইকোনমি|জুনিয়র/.test(s)) return 'junior-suite';

  // Ambiguous generic category words ("VIP room", "Deluxe room", "Economy room") intentionally return null
  // so the AI asks the guest to specify Couple or Family (or the exact room category).
  return null;
}

/**
 * Validates YYYY-MM-DD format strictly.
 * @param {string | null | undefined} value
 * @returns {boolean}
 */
export function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Current date in Bangladesh (UTC+6) as YYYY-MM-DD.
 * @returns {string}
 */
export function bdTodayIso() {
  return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Adds days to a YYYY-MM-DD string in UTC.
 * @param {string} iso
 * @param {number} days
 * @returns {string}
 */
export function addDaysIso(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Performs a FRESH real-time availability check against the authoritative API.
 * Never returns stale cached counts or invents pricing/availability on failure.
 *
 * @param {{
 *   check_in?: string;
 *   check_out?: string;
 *   adults?: number;
 *   children?: number;
 *   room_type?: string | null;
 *   quantity?: number;
 *   apiUrl?: string;
 *   fetchImpl?: typeof fetch;
 *   timeoutMs?: number;
 * }} params
 */
export async function fetchLiveAvailability(params = {}) {
  const today = bdTodayIso();
  const checkIn = isIsoDate(params.check_in) ? params.check_in : today;
  const checkOut = isIsoDate(params.check_out) && params.check_out > checkIn
    ? params.check_out
    : addDaysIso(checkIn, 1);

  if (checkIn < today) {
    return {
      ok: false,
      available: false,
      source: 'validation',
      reason: 'past_date',
      check_in: checkIn,
      check_out: checkOut,
      message: 'Check-in date is in the past. Please choose today or a future date.',
      rooms: []
    };
  }

  const adults = Math.max(1, Number.isFinite(Number(params.adults)) && Number(params.adults) > 0 ? Math.floor(Number(params.adults)) : 2);
  const children = Math.max(0, Number.isFinite(Number(params.children)) && Number(params.children) >= 0 ? Math.floor(Number(params.children)) : 0);
  const totalGuests = adults + children;
  const quantity = Math.max(1, Number.isFinite(Number(params.quantity)) && Number(params.quantity) > 0 ? Math.floor(Number(params.quantity)) : 1);
  const requestedSlug = resolveRoomSlug(params.room_type);
  const apiUrl = params.apiUrl || DEFAULT_AVAILABILITY_API;
  const fetchFn = params.fetchImpl || globalThis.fetch;
  const timeoutMs = params.timeoutMs ?? 6000;

  const url = `${apiUrl}?check_in=${encodeURIComponent(checkIn)}&check_out=${encodeURIComponent(checkOut)}&guests=${encodeURIComponent(String(totalGuests))}`;

  try {
    const res = await fetchFn(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (!res.ok) {
      throw new Error(`upstream HTTP ${res.status}`);
    }
    const data = await res.json();
    if (!data || !Array.isArray(data.results)) {
      throw new Error('malformed upstream payload');
    }

    const normalized = data.results.map((r) => {
      const availableRooms = Math.max(0, Number(r.available_rooms || 0));
      const maxCap = Math.max(0, Number(r.max_capacity || 0));
      const canFulfillQuantity = availableRooms >= quantity;
      const canFulfillCapacity = maxCap * quantity >= totalGuests;
      return {
        slug: String(r.slug || ''),
        display_name: String(r.display_name || r.slug || ''),
        name_bn: ROOM_NAMES_BN[r.slug] || String(r.display_name || r.slug || ''),
        price: Number(r.price || 0),
        available_rooms: availableRooms,
        max_capacity: maxCap,
        sort_order: Number(r.sort_order || 99),
        can_fulfill_quantity: canFulfillQuantity,
        can_fulfill_capacity: canFulfillCapacity,
        can_fulfill_request: canFulfillQuantity && canFulfillCapacity
      };
    });

    let candidates = normalized.filter((r) => r.can_fulfill_request);
    if (requestedSlug) {
      candidates = candidates.filter((r) => r.slug === requestedSlug);
    }

    const checkedAt = new Date().toISOString();
    const available = candidates.length > 0;
    const requestedRoom = requestedSlug
      ? normalized.find((r) => r.slug === requestedSlug) || null
      : null;

    return {
      ok: true,
      available,
      source: 'live-api',
      checked_at: checkedAt,
      check_in: checkIn,
      check_out: checkOut,
      adults,
      children,
      guests: totalGuests,
      quantity,
      requested_room_type: params.room_type || null,
      requested_slug: requestedSlug,
      requested_room_status: requestedRoom
        ? {
            slug: requestedRoom.slug,
            display_name: requestedRoom.display_name,
            name_bn: requestedRoom.name_bn,
            available_rooms: requestedRoom.available_rooms,
            price: requestedRoom.price,
            can_fulfill_quantity: requestedRoom.can_fulfill_quantity
          }
        : null,
      rooms: candidates,
      all_categories: normalized,
      message: available
        ? `Confirmed live availability for ${checkIn} to ${checkOut} (quantity: ${quantity}).`
        : requestedSlug
          ? `No sufficient live availability for ${requestedSlug} (requested ${quantity}) from ${checkIn} to ${checkOut}.`
          : `No sufficient live availability (requested ${quantity}) from ${checkIn} to ${checkOut}.`,
      race_condition_note:
        'Live read verified now, but inventory is not locked until confirmed in the reservation system.'
    };
  } catch (err) {
    return {
      ok: false,
      available: null,
      source: 'unavailable',
      checked_at: new Date().toISOString(),
      check_in: checkIn,
      check_out: checkOut,
      adults,
      children,
      guests: totalGuests,
      quantity,
      requested_room_type: params.room_type || null,
      requested_slug: requestedSlug,
      rooms: [],
      error: String(err?.message || err).slice(0, 160),
      message:
        'Live availability could not be verified right now. Please tell the guest that reception must confirm availability at +8801715900807.'
    };
  }
}
