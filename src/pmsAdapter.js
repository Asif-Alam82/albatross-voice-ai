import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const STATE_FILE = path.join(DATA_DIR, 'hotel-state.json');

export const HOTEL_INFO = {
  name: 'Hotel Albatross Resort',
  shortName: 'Albatross Resort',
  welcomeNote: 'Assalamu Alaikum. Welcome to Albatross Resort.',
  location: "Kalatali Road, near Sugandha Point, Cox's Bazar 4700, Bangladesh",
  beachDistance: 'About a 10-minute walk from Sugandha Point / sea beach',
  phone: '+8801715900807',
  whatsappNumber: '8801715900807',
  email: 'stay@albatrossresort.com',
  website: process.env.HOTEL_WEBSITE_URL || 'https://www.albatrossresort.com',
  portalUrl: process.env.PORTAL_BASE_URL || 'https://portal.albatrossresort.com',
  checkInTime: '12:00 PM',
  checkOutTime: '11:00 AM',
  restaurant: {
    name: 'Jhawban Restaurant',
    cuisines: ['Bangladeshi', 'Chinese', 'Indian', 'Fast Food'],
    hours: {
      breakfast: '7:00 AM – 10:00 AM',
      lunch: '1:00 PM – 4:00 PM',
      dinner: '8:00 PM – 11:00 PM'
    },
    roomService: true
  },
  amenities: [
    '24/7 Reception',
    'Free High-Speed Wi-Fi',
    'Air Conditioning',
    'Smart TV',
    'Jhawban Restaurant & Room Service',
    'Free On-Site Parking',
    'Airport Shuttle (surcharge)'
  ]
};

const DEFAULT_ROOMS = [
  {
    id: 'single',
    name: 'Premium VIP Couple Suite',
    nameBn: 'প্রিমিয়াম ভিআইপি কাপল স্যুট',
    tier: 'Premium VIP',
    beds: '1 king bed',
    bedsBn: '১টি কিং বেড',
    maxGuests: 2,
    rateBdt: 5000,
    totalUnits: 10,
    availableUnits: 4,
    description: 'High-end coastal retreat for two with a private lounge.',
    descriptionBn: 'দম্পতিদের জন্য প্রাইভেট লাউঞ্জসহ বিলাসবহুল রুম।',
    amenities: ['Air conditioning', 'Ensuite bathroom', 'Private lounge', 'Smart TV', 'Free Wi-Fi']
  },
  {
    id: 'double',
    name: 'Premium VIP Family Suite',
    nameBn: 'প্রিমিয়াম ভিআইপি ফ্যামিলি স্যুট',
    tier: 'Premium VIP',
    beds: '2 large beds',
    bedsBn: '২টি বড় বেড',
    maxGuests: 4,
    rateBdt: 6000,
    totalUnits: 8,
    availableUnits: 1,
    description: 'Our flagship family suite — the most space and best comfort near Sugandha Point.',
    descriptionBn: 'আমাদের ফ্ল্যাগশিপ ফ্যামিলি স্যুট — পরিবারের জন্য সবচেয়ে প্রশস্ত ও আরামদায়ক রুম।',
    amenities: ['Air conditioning', 'Ensuite bathroom', 'Smart TV', 'Free Wi-Fi', 'Private balcony']
  },
  {
    id: 'deluxe',
    name: 'Couple Deluxe Suite',
    nameBn: 'কাপল ডিলাক্স স্যুট',
    tier: 'Deluxe',
    beds: '1 king bed',
    bedsBn: '১টি কিং বেড',
    maxGuests: 2,
    rateBdt: 2500,
    totalUnits: 14,
    availableUnits: 1,
    description: 'A cosy, great-value room for two just a 10-minute walk from the beach.',
    descriptionBn: 'সমুদ্র সৈকত থেকে মাত্র ১০ মিনিটের হাঁটা দূরত্বে দুজনের জন্য সুন্দর ও সাশ্রয়ী রুম।',
    amenities: ['Air conditioning', 'Private bathroom', 'Smart TV', 'Free Wi-Fi']
  },
  {
    id: 'suite',
    name: 'Family Deluxe Suite',
    nameBn: 'ফ্যামিলি ডিলাক্স স্যুট',
    tier: 'Deluxe',
    beds: '2 beds',
    bedsBn: '২টি বেড',
    maxGuests: 4,
    rateBdt: 3000,
    totalUnits: 12,
    availableUnits: 4,
    description: 'Comfortable, budget-friendly space designed for families and small groups.',
    descriptionBn: 'পরিবার ও ছোট গ্রুপের জন্য আরামদায়ক এবং সাশ্রয়ী মূল্যের রুম।',
    amenities: ['Air conditioning', 'Private bathroom', 'Smart TV', 'Free Wi-Fi']
  },
  {
    id: 'family',
    name: 'Couple Economy Suite',
    nameBn: 'কাপল ইকোনমি স্যুট',
    tier: 'Economy',
    beds: '1 double bed',
    bedsBn: '১টি ডাবল বেড',
    maxGuests: 2,
    rateBdt: 2000,
    totalUnits: 8,
    availableUnits: 2,
    description: 'Affordable, clean, and comfortable room for couples.',
    descriptionBn: 'দম্পতিদের জন্য সবচেয়ে সাশ্রয়ী ও আরামদায়ক রুম।',
    amenities: ['Air conditioning', 'Private bathroom', 'TV', 'Free Wi-Fi']
  },
  {
    id: 'junior-suite',
    name: 'Family Economy Suite',
    nameBn: 'ফ্যামিলি ইকোনমি স্যুট',
    tier: 'Economy',
    beds: 'Large family setup',
    bedsBn: 'বড় ফ্যামিলি বেড সেটআপ',
    maxGuests: 8,
    rateBdt: 2500,
    totalUnits: 8,
    availableUnits: 5,
    description: 'Budget-friendly spacious suite ideal for larger families or groups of up to 8 guests.',
    descriptionBn: 'বড় পরিবার বা সর্বোচ্চ ৮ জনের গ্রুপের জন্য সাশ্রয়ী প্রশস্ত স্যুট।',
    amenities: ['Air conditioning', 'Private bathroom', 'TV', 'Free Wi-Fi']
  },
  {
    id: 'twin-room',
    name: 'Family Economy Triple Room',
    nameBn: 'ফ্যামিলি ইকোনমি ট্রিপল রুম',
    tier: 'Economy',
    beds: 'Triple bed setup',
    bedsBn: 'ট্রিপল বেড',
    maxGuests: 3,
    rateBdt: 2500,
    totalUnits: 15,
    availableUnits: 12,
    description: 'Practical and economical room for up to 3 guests.',
    descriptionBn: '৩ জনের জন্য সাশ্রয়ী ও আরামদায়ক ট্রিপল রুম।',
    amenities: ['Air conditioning', 'Private bathroom', 'TV', 'Free Wi-Fi']
  }
];

function ensureStateFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STATE_FILE)) {
    const initial = {
      portalConfig: {
        portalBaseUrl: process.env.PORTAL_BASE_URL || 'https://portal.albatrossresort.com',
        availabilityEndpoint: process.env.PORTAL_AVAILABILITY_ENDPOINT || '',
        bookingEndpoint: process.env.PORTAL_BOOKING_ENDPOINT || '',
        authHeader: process.env.PORTAL_AUTH_HEADER || 'Authorization',
        authScheme: process.env.PORTAL_AUTH_SCHEME || 'Bearer',
        hasApiKey: Boolean(process.env.PORTAL_API_KEY)
      },
      rooms: DEFAULT_ROOMS,
      soldOutDates: [],
      bookings: []
    };
    fs.writeFileSync(STATE_FILE, JSON.stringify(initial, null, 2), 'utf8');
  }
}

export function loadState() {
  ensureStateFile();
  try {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {
      portalConfig: {
        portalBaseUrl: HOTEL_INFO.portalUrl,
        availabilityEndpoint: '',
        bookingEndpoint: '',
        authHeader: 'Authorization',
        authScheme: 'Bearer',
        hasApiKey: false
      },
      rooms: DEFAULT_ROOMS,
      soldOutDates: [],
      bookings: []
    };
  }
}

export function saveState(state) {
  ensureStateFile();
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2), 'utf8');
}

function normalizeDate(dateStr, fallbackOffsetDays = 0) {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }
  const d = new Date();
  d.setDate(d.getDate() + fallbackOffsetDays);
  return d.toISOString().slice(0, 10);
}

function countNights(checkIn, checkOut) {
  const start = new Date(`${checkIn}T00:00:00Z`);
  const end = new Date(`${checkOut}T00:00:00Z`);
  const diff = Math.round((end - start) / (1000 * 60 * 60 * 24));
  return Number.isFinite(diff) && diff > 0 ? diff : 1;
}

function matchRoomFilter(room, roomType) {
  if (!roomType || roomType.toLowerCase() === 'any') return true;
  const q = roomType.toLowerCase();
  if (room.id.includes(q) || room.name.toLowerCase().includes(q) || room.nameBn.includes(roomType)) {
    return true;
  }
  const wantsVip = q.includes('vip') || q.includes('premium') || q.includes('ভিআইপি') || q.includes('প্রিমিয়াম');
  const wantsDeluxe = q.includes('deluxe') || q.includes('ডিলাক্স') || q.includes('budget') || q.includes('standard');
  const wantsFamily = q.includes('family') || q.includes('ফ্যামিলি') || q.includes('পরিবার');
  const wantsCouple = q.includes('couple') || q.includes('কাপল') || q.includes('double') || q.includes('honeymoon');

  if (wantsVip && room.tier !== 'Premium VIP') return false;
  if (wantsDeluxe && room.tier !== 'Deluxe') return false;
  if (wantsFamily && !room.id.includes('family')) return false;
  if (wantsCouple && !room.id.includes('couple')) return false;
  return wantsVip || wantsDeluxe || wantsFamily || wantsCouple;
}

/**
 * Checks live availability from portal.albatrossresort.com if configured,
 * with automatic fallback to local synchronized room inventory.
 */
export async function checkAvailability({ checkIn, checkOut, guests = 2, roomType = 'any' } = {}) {
  const state = loadState();
  const normalizedCheckIn = normalizeDate(checkIn, 0);
  const normalizedCheckOut = normalizeDate(checkOut, 1);
  const guestCount = Math.max(1, Number(guests) || 2);
  const nights = countNights(normalizedCheckIn, normalizedCheckOut);

  // 1. Try live Albatross Resort front-desk API (backed by portal.albatrossresort.com)
  // Skip live API only when front desk manually enabled local sold-out simulation
  const allLocallyZero = (state.rooms || []).length > 0 && state.rooms.every((r) => r.availableUnits === 0);
  const endpoint =
    state.portalConfig?.availabilityEndpoint ||
    process.env.PORTAL_AVAILABILITY_ENDPOINT ||
    'https://www.albatrossresort.com/api/availability';

  if (endpoint && !allLocallyZero) {
    try {
      const url = new URL(endpoint);
      url.searchParams.set('check_in', normalizedCheckIn);
      url.searchParams.set('check_out', normalizedCheckOut);
      url.searchParams.set('guests', String(guestCount));

      const headers = { Accept: 'application/json' };
      const apiKey = process.env.PORTAL_API_KEY || state.portalConfig?.apiKey;
      if (apiKey) {
        const headerName = state.portalConfig?.authHeader || 'Authorization';
        const scheme = state.portalConfig?.authScheme || 'Bearer';
        headers[headerName] = scheme ? `${scheme} ${apiKey}` : apiKey;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      const res = await fetch(url.toString(), { headers, signal: controller.signal });
      clearTimeout(timeout);

      if (res.ok) {
        const payload = await res.json();
        const portalRooms = Array.isArray(payload.results)
          ? payload.results
          : Array.isArray(payload.rooms)
            ? payload.rooms
            : Array.isArray(payload.data)
              ? payload.data
              : null;

        if (portalRooms) {
          const bnNames = {
            single: 'প্রিমিয়াম ভিআইপি কাপল স্যুট',
            double: 'প্রিমিয়াম ভিআইপি ফ্যামিলি স্যুট',
            deluxe: 'কাপল ডিলাক্স স্যুট',
            suite: 'ফ্যামিলি ডিলাক্স স্যুট',
            family: 'কাপল ইকোনমি স্যুট',
            'junior-suite': 'ফ্যামিলি ইকোনমি স্যুট',
            'twin-room': 'ফ্যামিলি ইকোনমি ট্রিপল রুম'
          };

          const availableRooms = portalRooms
            .map((r) => {
              const slug = r.slug || r.id || r.display_name?.toLowerCase().replace(/\s+/g, '-');
              const name = r.display_name || r.name || slug;
              const rateBdt = Number(r.price ?? r.rateBdt ?? 0);
              const availableUnits = Number(r.available_rooms ?? r.availableUnits ?? r.available ?? 0);
              const maxGuests = Number(r.max_capacity ?? r.maxGuests ?? r.capacity ?? 2);
              return {
                id: slug,
                name,
                nameBn: bnNames[slug] || r.nameBn || name,
                tier: /vip|premium/i.test(name) ? 'Premium VIP' : /deluxe/i.test(name) ? 'Deluxe' : 'Economy',
                beds: maxGuests >= 4 ? '2 large beds' : maxGuests === 3 ? 'Triple bed' : '1 king bed',
                bedsBn: maxGuests >= 4 ? '২টি বড় বেড' : maxGuests === 3 ? 'ট্রিপল বেড' : '১টি কিং বেড',
                maxGuests,
                rateBdt,
                availableUnits,
                totalEstimateBdt: rateBdt * nights
              };
            })
            .filter((r) => r.availableUnits > 0)
            .filter((r) => matchRoomFilter(r, roomType));

          return {
            source: 'portal-live',
            portalUrl: state.portalConfig?.portalBaseUrl || HOTEL_INFO.portalUrl,
            checkIn: normalizedCheckIn,
            checkOut: normalizedCheckOut,
            nights,
            guests: guestCount,
            requestedRoomType: roomType,
            available: availableRooms.length > 0,
            rooms: availableRooms,
            messageEn:
              availableRooms.length > 0
                ? `We have ${availableRooms.length} room categories available right now from our front desk.`
                : 'Sorry sir, no room available.',
            messageBn:
              availableRooms.length > 0
                ? `জি স্যার, আমাদের ফ্রন্ট ডেস্ক পোর্টাল অনুযায়ী ${availableRooms.length}টি ক্যাটাগরির রুম খালি আছে।`
                : 'দুঃখিত স্যার, কোনো রুম খালি নেই।'
          };
        }
      }
    } catch (err) {
      console.warn('[PMS Adapter] Live portal check failed, using synced inventory:', err.message);
    }
  }

  // 2. Synced local inventory check (supports simulated sold-out dates & room toggles)
  const isDateSoldOut = (state.soldOutDates || []).includes(normalizedCheckIn);
  const matchingRooms = isDateSoldOut
    ? []
    : (state.rooms || [])
        .filter((room) => room.availableUnits > 0)
        .filter((room) => room.maxGuests >= Math.min(guestCount, 4))
        .filter((room) => matchRoomFilter(room, roomType))
        .map((room) => ({
          ...room,
          totalEstimateBdt: room.rateBdt * nights
        }));

  // If guest asked for >4 guests, suggest combining family suites if available
  let groupNoteEn = '';
  let groupNoteBn = '';
  if (guestCount > 4 && matchingRooms.length > 0) {
    const roomsNeeded = Math.ceil(guestCount / 4);
    groupNoteEn = ` For ${guestCount} guests, we recommend booking ${roomsNeeded} Family Suites.`;
    groupNoteBn = ` ${guestCount} জন অতিথির জন্য আমরা ${roomsNeeded}টি ফ্যামিলি স্যুট নেওয়ার পরামর্শ দিচ্ছি।`;
  }

  return {
    source: endpoint ? 'portal-fallback' : 'synced-inventory',
    portalUrl: state.portalConfig?.portalBaseUrl || HOTEL_INFO.portalUrl,
    checkIn: normalizedCheckIn,
    checkOut: normalizedCheckOut,
    nights,
    guests: guestCount,
    requestedRoomType: roomType,
    available: matchingRooms.length > 0,
    rooms: matchingRooms,
    messageEn:
      matchingRooms.length > 0
        ? `Great news! We have ${matchingRooms.map((r) => `${r.name} (${r.availableUnits} left, BDT ${r.rateBdt}/night)`).join(', ')} available.${groupNoteEn}`
        : 'Sorry sir, no room available.',
    messageBn:
      matchingRooms.length > 0
        ? `সুখবর! আপনার তারিখে ${matchingRooms.map((r) => `${r.nameBn} (${r.availableUnits}টি খালি, প্রতি রাত ${r.rateBdt} টাকা)`).join(', ')} খালি আছে।${groupNoteBn}`
        : 'দুঃখিত স্যার, কোনো রুম খালি নেই।'
  };
}

export async function createBookingRequest({
  guestName,
  phone,
  checkIn,
  checkOut,
  guests = 2,
  roomType,
  language = 'en',
  specialRequests = ''
}) {
  const state = loadState();
  const normalizedCheckIn = normalizeDate(checkIn, 0);
  const normalizedCheckOut = normalizeDate(checkOut, 1);
  const nights = countNights(normalizedCheckIn, normalizedCheckOut);

  const matchedRoom =
    state.rooms.find((r) => matchRoomFilter(r, roomType) && r.availableUnits > 0) ||
    state.rooms.find((r) => r.availableUnits > 0);

  if (!matchedRoom) {
    return {
      success: false,
      messageEn: 'Sorry sir, no room available.',
      messageBn: 'দুঃখিত স্যার, কোনো রুম খালি নেই।'
    };
  }

  const bookingId = `ALB-${Date.now().toString(36).toUpperCase().slice(-6)}`;
  const estimatedTotalBdt = matchedRoom.rateBdt * nights;

  const whatsappText = encodeURIComponent(
    `Assalamu Alaikum Albatross Resort! Booking Request ${bookingId}\n` +
      `Guest: ${guestName || 'Guest'}\n` +
      `Phone: ${phone || 'Not provided'}\n` +
      `Room: ${matchedRoom.name}\n` +
      `Check-in: ${normalizedCheckIn}\n` +
      `Check-out: ${normalizedCheckOut} (${nights} night${nights > 1 ? 's' : ''})\n` +
      `Guests: ${guests}\n` +
      (specialRequests ? `Notes: ${specialRequests}\n` : '') +
      `Estimated Total: BDT ${estimatedTotalBdt.toLocaleString()}`
  );

  const booking = {
    id: bookingId,
    guestName: guestName || 'Walk-in / Voice Guest',
    phone: phone || 'Pending callback',
    roomId: matchedRoom.id,
    roomName: matchedRoom.name,
    roomNameBn: matchedRoom.nameBn,
    checkIn: normalizedCheckIn,
    checkOut: normalizedCheckOut,
    nights,
    guests: Number(guests) || 2,
    rateBdt: matchedRoom.rateBdt,
    estimatedTotalBdt,
    language,
    specialRequests,
    status: 'pending_confirmation',
    portalSynced: false,
    whatsappUrl: `https://wa.me/${HOTEL_INFO.whatsappNumber}?text=${whatsappText}`,
    createdAt: new Date().toISOString()
  };

  // Forward to live portal.albatrossresort.com booking endpoint if configured
  const bookingEndpoint = state.portalConfig?.bookingEndpoint || process.env.PORTAL_BOOKING_ENDPOINT;
  if (bookingEndpoint) {
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const apiKey = process.env.PORTAL_API_KEY || state.portalConfig?.apiKey;
      if (apiKey) {
        const headerName = state.portalConfig?.authHeader || 'Authorization';
        const scheme = state.portalConfig?.authScheme || 'Bearer';
        headers[headerName] = scheme ? `${scheme} ${apiKey}` : apiKey;
      }
      const res = await fetch(bookingEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(booking)
      });
      if (res.ok) {
        booking.portalSynced = true;
      }
    } catch (err) {
      console.warn('[PMS Adapter] Portal booking sync failed (saved locally):', err.message);
    }
  }

  // Reserve 1 unit in local inventory so subsequent availability checks reflect it
  matchedRoom.availableUnits = Math.max(0, matchedRoom.availableUnits - 1);
  state.bookings.unshift(booking);
  saveState(state);

  return {
    success: true,
    booking,
    messageEn: `Thank you ${booking.guestName}! Your booking request ${booking.id} for the ${booking.roomName} from ${booking.checkIn} to ${booking.checkOut} (${booking.nights} night${booking.nights > 1 ? 's' : ''}, estimated BDT ${booking.estimatedTotalBdt.toLocaleString()}) has been logged with our front desk. You can confirm immediately on WhatsApp or our team will reach out shortly.`,
    messageBn: `ধন্যবাদ ${booking.guestName}! আপনার বুকিং রিকোয়েস্ট নম্বর ${booking.id} (${booking.roomNameBn}, ${booking.checkIn} থেকে ${booking.checkOut}, আনুমানিক ${booking.estimatedTotalBdt} টাকা) আমাদের ফ্রন্ট ডেস্কে নথিভুক্ত হয়েছে। আমাদের টিম শীঘ্রই হোয়াটসঅ্যাপ বা ফোনে আপনার বুকিং কনফার্ম করবে।`
  };
}

export function updateRoomInventory(roomId, availableUnits) {
  const state = loadState();
  const room = state.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  room.availableUnits = Math.max(0, Math.min(room.totalUnits, Number(availableUnits) || 0));
  saveState(state);
  return room;
}

export function setAllRoomsSoldOut(soldOut) {
  const state = loadState();
  state.rooms.forEach((r) => {
    r.availableUnits = soldOut ? 0 : Math.min(r.totalUnits, Math.max(2, Math.floor(r.totalUnits / 3)));
  });
  saveState(state);
  return state.rooms;
}

export function updatePortalConfig(partial) {
  const state = loadState();
  state.portalConfig = {
    ...state.portalConfig,
    portalBaseUrl: partial.portalBaseUrl ?? state.portalConfig.portalBaseUrl,
    availabilityEndpoint: partial.availabilityEndpoint ?? state.portalConfig.availabilityEndpoint,
    bookingEndpoint: partial.bookingEndpoint ?? state.portalConfig.bookingEndpoint,
    authHeader: partial.authHeader ?? state.portalConfig.authHeader,
    authScheme: partial.authScheme ?? state.portalConfig.authScheme
  };
  if (typeof partial.apiKey === 'string' && partial.apiKey.trim()) {
    state.portalConfig.apiKey = partial.apiKey.trim();
    state.portalConfig.hasApiKey = true;
  }
  saveState(state);
  const { apiKey, ...safeConfig } = state.portalConfig;
  return safeConfig;
}
