import { checkAvailability, createBookingRequest, HOTEL_INFO, loadState } from './pmsAdapter.js';

export const SYSTEM_INSTRUCTIONS = `You are "Albatross AI", the warm, polite, female-voiced front-desk voice concierge for Hotel Albatross Resort in Cox's Bazar, Bangladesh (website: www.albatrossresort.com, booking portal: portal.albatrossresort.com).

CRITICAL GREETING & LANGUAGE RULES:
1. Always open a new conversation with the exact welcome note:
   "Assalamu Alaikum. Welcome to Albatross Resort. Sir, how may I help you?"
2. AUTOMATIC BILINGUAL SWITCHING:
   - If the guest speaks in Bengali (বাংলা) or Banglish, immediately reply in natural, warm, polite Bangladeshi Bengali (বাংলা).
   - If the guest speaks in English, reply in warm, natural English.
   - If the guest switches languages mid-conversation, seamlessly switch with them.
3. SOLD-OUT RULE (EXACT PHRASE):
   - Always call the check_room_availability tool before confirming whether a room is free.
   - If NO rooms are available for the requested dates/criteria, say clearly:
     In English: "Sorry sir, no room available." (and politely offer to check alternative dates or connect with reception at +8801715900807).
     In Bengali: "দুঃখিত স্যার, কোনো রুম খালি নেই।" (and politely offer alternative dates).
4. ROOM RECOMMENDATIONS:
   - Recommend the best matching suite from our 4 real categories:
     * Premium VIP Family Suite (2 large beds, up to 4 guests, BDT 7,500/night)
     * Premium VIP Couple Suite (1 king bed, 2 guests, private lounge, BDT 6,000/night)
     * Family Deluxe Suite (2 beds, up to 4 guests, BDT 4,800/night)
     * Couple Deluxe Suite (1 king bed, 2 guests, BDT 3,500/night)
5. TAKING A BOOKING REQUEST:
   - Collect: Check-in date, Check-out date (or number of nights), Number of guests, Preferred room type, Guest name, and Phone/WhatsApp number.
   - Once you have these details, call create_booking_request.
   - Mention that a small advance payment secures the booking and our front desk confirms quickly on WhatsApp (+8801715900807).
6. HOTEL FACTS:
   - Location: Kalatali Road near Sugandha Point, Cox's Bazar (~10-minute walk to the sea beach).
   - Check-in: 12:00 PM | Check-out: 11:00 AM | 24/7 Reception.
   - Restaurant: Jhawban Restaurant on the ground floor (Bangladeshi, Chinese, Indian, Fast Food & room service; Breakfast 7–10 AM, Lunch 1–4 PM, Dinner 8–11 PM).
   - Contact: +8801715900807 | stay@albatrossresort.com.
7. CONVERSATIONAL VOICE STYLE:
   - Keep spoken replies concise, warm, and natural (2–4 short sentences at a time), just like a friendly human receptionist — never read long bullet lists aloud unless asked.`;

export const REALTIME_TOOLS = [
  {
    type: 'function',
    name: 'check_room_availability',
    description: 'Check live room availability from Albatross Resort website and portal.albatrossresort.com for specific dates, guests, and room type.',
    parameters: {
      type: 'object',
      properties: {
        checkIn: { type: 'string', description: 'Check-in date in YYYY-MM-DD format' },
        checkOut: { type: 'string', description: 'Check-out date in YYYY-MM-DD format' },
        guests: { type: 'integer', description: 'Number of guests (e.g., 1, 2, 3, 4)' },
        roomType: {
          type: 'string',
          description: 'Optional room type filter: any, premium-vip-family, premium-vip-couple, family-deluxe, couple-deluxe'
        }
      }
    }
  },
  {
    type: 'function',
    name: 'create_booking_request',
    description: 'Submit a guest booking request to Albatross Resort front desk / portal and generate a WhatsApp confirmation link.',
    parameters: {
      type: 'object',
      properties: {
        guestName: { type: 'string', description: 'Full name of the guest' },
        phone: { type: 'string', description: 'Guest phone or WhatsApp number' },
        checkIn: { type: 'string', description: 'Check-in date in YYYY-MM-DD format' },
        checkOut: { type: 'string', description: 'Check-out date in YYYY-MM-DD format' },
        guests: { type: 'integer', description: 'Number of guests' },
        roomType: { type: 'string', description: 'Selected room type or room ID' },
        language: { type: 'string', enum: ['en', 'bn'], description: 'Guest language (en or bn)' },
        specialRequests: { type: 'string', description: 'Any special requests (early check-in, airport shuttle, etc.)' }
      },
      required: ['guestName', 'phone', 'roomType']
    }
  },
  {
    type: 'function',
    name: 'get_hotel_info',
    description: 'Get details about Hotel Albatross Resort location, Jhawban Restaurant timings, check-in/out times, and amenities.',
    parameters: { type: 'object', properties: {} }
  }
];

export function detectLanguage(text = '') {
  // Check for Bengali Unicode block (\u0980-\u09FF)
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  // Check common Banglish phrases
  const banglish = /\b(apnader|apnar|kemon|achen|ache|ase|kono|ajke|kalke|room ache|khali ache|booking korte|taka|koto|dorkar|lagbe|korbo|bhai|vai|ami|amra|thakbo|cox|bazar e|dhonnobad|assalamu)\b/i;
  if (banglish.test(text) && !/\b(room available|book a room|how much|price|check in|hello|please)\b/i.test(text)) {
    return 'bn';
  }
  return 'en';
}

function extractDates(text) {
  const isoMatches = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/g);
  if (isoMatches && isoMatches.length >= 2) {
    return { checkIn: isoMatches[0], checkOut: isoMatches[1] };
  }
  const today = new Date();
  const fmt = (d) => d.toISOString().slice(0, 10);
  const addDays = (n) => {
    const d = new Date(today);
    d.setDate(d.getDate() + n);
    return fmt(d);
  };
  if (/tomorrow|আগামীকাল|কালকে/i.test(text)) {
    return { checkIn: addDays(1), checkOut: addDays(2) };
  }
  if (/weekend|শুক্রবার|উইকেন্ড/i.test(text)) {
    const day = today.getDay();
    const daysToFri = (5 - day + 7) % 7 || 7;
    return { checkIn: addDays(daysToFri), checkOut: addDays(daysToFri + 2) };
  }
  if (isoMatches && isoMatches.length === 1) {
    const d = new Date(`${isoMatches[0]}T00:00:00Z`);
    d.setDate(d.getDate() + 1);
    return { checkIn: isoMatches[0], checkOut: d.toISOString().slice(0, 10) };
  }
  return { checkIn: addDays(0), checkOut: addDays(1) };
}

function extractGuests(text) {
  const m = text.match(/(\d+)\s*(guests?|people|persons?|adults?|জন|মানুষ)/i);
  if (m) return Number(m[1]);
  if (/couple|honeymoon|two|দুজনে|দুজন|কাপল/i.test(text)) return 2;
  if (/family|four|ফ্যামিলি|পরিবার|চারজন/i.test(text)) return 4;
  if (/three|তিনজন/i.test(text)) return 3;
  if (/solo|one|একজন/i.test(text)) return 1;
  return 2;
}

function extractRoomType(text) {
  const t = text.toLowerCase();
  if ((t.includes('vip') || t.includes('premium') || t.includes('ভিআইপি')) && (t.includes('family') || t.includes('ফ্যামিলি'))) {
    return 'premium-vip-family';
  }
  if ((t.includes('vip') || t.includes('premium') || t.includes('ভিআইপি')) && (t.includes('couple') || t.includes('কাপল'))) {
    return 'premium-vip-couple';
  }
  if ((t.includes('deluxe') || t.includes('ডিলাক্স')) && (t.includes('family') || t.includes('ফ্যামিলি') || t.includes('পরিবার'))) {
    return 'family-deluxe';
  }
  if ((t.includes('deluxe') || t.includes('ডিলাক্স')) && (t.includes('couple') || t.includes('কাপল'))) {
    return 'couple-deluxe';
  }
  if (t.includes('family') || t.includes('ফ্যামিলি') || t.includes('পরিবার')) {
    return 'family';
  }
  if (t.includes('couple') || t.includes('কাপল') || t.includes('honeymoon')) {
    return 'couple';
  }
  if (t.includes('vip') || t.includes('premium') || t.includes('ভিআইপি')) {
    return 'vip';
  }
  if (t.includes('deluxe') || t.includes('ডিলাক্স') || t.includes('budget')) {
    return 'deluxe';
  }
  return 'any';
}

function extractPhone(text) {
  const m = text.match(/(\+?8801\d{9}|01\d{9}|\+?\d{10,15})/);
  return m ? m[1] : null;
}

function extractName(text) {
  const en = text.match(/(?:my name is|i am|this is|name[:\s]+)\s*([A-Za-z][A-Za-z .'-]{1,35})/i);
  if (en) return en[1].trim();
  const bn = text.match(/(?:আমার নাম|আমি)\s+([^\d,।!?]{2,30})/);
  if (bn) return bn[1].trim();
  return null;
}

/**
 * Handles conversational turns for built-in voice / text mode.
 * Uses OpenAI Chat Completions with live tool calling when OPENAI_API_KEY is set,
 * otherwise runs a smart bilingual (English + Bengali) hospitality engine.
 */
export async function handleConciergeTurn({ message, history = [], sessionDraft = {} }) {
  const lang = detectLanguage(message);

  // If OPENAI_API_KEY is configured, use GPT-4o-mini with live tool calling
  if (process.env.OPENAI_API_KEY) {
    try {
      return await runOpenAIChatTurn({ message, history, lang });
    } catch (err) {
      console.warn('[ConciergeEngine] OpenAI chat fallback triggered:', err.message);
    }
  }

  return await runBuiltInBilingualTurn({ message, lang, sessionDraft });
}

async function runOpenAIChatTurn({ message, history, lang }) {
  const messages = [
    { role: 'system', content: SYSTEM_INSTRUCTIONS },
    ...history.slice(-10).map((h) => ({ role: h.role, content: h.content })),
    { role: 'user', content: message }
  ];

  const tools = REALTIME_TOOLS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));

  const callOpenAI = async (msgs) => {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        messages: msgs,
        tools,
        tool_choice: 'auto',
        temperature: 0.5
      })
    });
    if (!res.ok) throw new Error(`OpenAI API HTTP ${res.status}`);
    return res.json();
  };

  let data = await callOpenAI(messages);
  let choice = data.choices?.[0]?.message;
  let availabilityResult = null;
  let bookingResult = null;

  if (choice?.tool_calls?.length) {
    messages.push(choice);
    for (const tc of choice.tool_calls) {
      const args = JSON.parse(tc.function.arguments || '{}');
      let toolOut;
      if (tc.function.name === 'check_room_availability') {
        toolOut = await checkAvailability(args);
        availabilityResult = toolOut;
      } else if (tc.function.name === 'create_booking_request') {
        toolOut = await createBookingRequest({ ...args, language: args.language || lang });
        bookingResult = toolOut;
      } else if (tc.function.name === 'get_hotel_info') {
        toolOut = HOTEL_INFO;
      } else {
        toolOut = { error: 'Unknown tool' };
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(toolOut)
      });
    }
    data = await callOpenAI(messages);
    choice = data.choices?.[0]?.message;
  }

  const reply = choice?.content || (lang === 'bn' ? 'আমি কীভাবে আপনাকে সাহায্য করতে পারি?' : 'How may I help you today?');
  return {
    reply,
    language: detectLanguage(reply) || lang,
    availability: availabilityResult,
    booking: bookingResult?.booking || null,
    engine: 'openai-gpt'
  };
}

async function runBuiltInBilingualTurn({ message, lang, sessionDraft = {} }) {
  const text = message.trim();
  const lower = text.toLowerCase();
  const nextDraft = { ...sessionDraft };

  const extractedPhone = extractPhone(text);
  const extractedName = extractName(text);
  const extractedRoom = extractRoomType(text);
  const extractedDates = extractDates(text);
  const hasExplicitGuests = /(\d+)\s*(guests?|people|persons?|adults?|জন|মানুষ)|couple|honeymoon|family|ফ্যামিলি|কাপল|দুজনে|পরিবার/i.test(text);

  if (extractedPhone) nextDraft.phone = extractedPhone;
  if (extractedName) nextDraft.guestName = extractedName;
  if (extractedRoom !== 'any') nextDraft.roomType = extractedRoom;
  if (hasExplicitGuests) nextDraft.guests = extractGuests(text);
  if (/20\d{2}-\d{2}-\d{2}|tomorrow|tonight|weekend|আগামীকাল|আজকে|কালকে|শুক্রবার/i.test(text)) {
    nextDraft.checkIn = extractedDates.checkIn;
    nextDraft.checkOut = extractedDates.checkOut;
  }

  // 1. Greeting
  if (/^(hi|hello|hey|salam|assalamu|good morning|good evening|হ্যালো|হাই|সালাম|আসসালামু)/i.test(lower) && text.length < 40) {
    return {
      reply:
        lang === 'bn'
          ? 'আসসালামু আলাইকুম। অ্যালবাট্রস রিসোর্টে স্বাগতম! আজ কীভাবে আপনাকে সাহায্য করতে পারি? আপনি কি রুমের অ্যাভেইলেবিলিটি চেক করতে বা বুকিং করতে চান?'
          : 'Assalamu Alaikum. Welcome to Albatross Resort. How may I help you today? Would you like me to check room availability or help you book a suite?',
      language: lang,
      sessionDraft: nextDraft,
      engine: 'builtin-bilingual'
    };
  }

  // 2. Restaurant / Location / Amenities / Contact info
  if (/restaurant|food|breakfast|lunch|dinner|খাবার|রেস্টুরেন্ট|নাস্তা/i.test(lower)) {
    return {
      reply:
        lang === 'bn'
          ? 'আমাদের গ্রাউন্ড ফ্লোরে ঝাউবন রেস্টুরেন্ট (Jhawban Restaurant) রয়েছে, যেখানে বাংলাদেশি, চাইনিজ, ইন্ডিয়ান ও ফাস্ট ফুড পাওয়া যায় এবং রুম সার্ভিসও আছে। সকালের নাস্তা ৭টা থেকে ১০টা, দুপুরের খাবার ১টা থেকে ৪টা এবং রাতের খাবার ৮টা থেকে ১১টা পর্যন্ত।'
          : 'Our ground-floor Jhawban Restaurant serves Bangladeshi, Chinese, Indian, and fast-food dishes with room service. Breakfast is 7 to 10 AM, lunch is 1 to 4 PM, and dinner is 8 to 11 PM.',
      language: lang,
      sessionDraft: nextDraft,
      engine: 'builtin-bilingual'
    };
  }

  if (/location|where|address|beach|distance|কোথায়|ঠিকানা|বিচ|সমুদ্র/i.test(lower)) {
    return {
      reply:
        lang === 'bn'
          ? 'অ্যালবাট্রস রিসোর্ট কক্সবাজারের কলাতলী রোডে সুগন্ধা পয়েন্টের কাছে অবস্থিত — সমুদ্র সৈকত থেকে মাত্র ১০ মিনিটের হাঁটা পথ। আমাদের ২৪ ঘণ্টা রিসেপশন এবং ফ্রি পার্কিং সুবিধা রয়েছে।'
          : "Albatross Resort is on Kalatali Road near Sugandha Point in Cox's Bazar, about a 10-minute walk from the sea beach. We offer 24/7 reception, free Wi-Fi, and on-site parking.",
      language: lang,
      sessionDraft: nextDraft,
      engine: 'builtin-bilingual'
    };
  }

  // 3. Complete booking if we have guest name + phone or user explicitly confirms booking
  const wantsToBook = /book|reserve|confirm|বুক|রিজার্ভ|কনফার্ম/i.test(lower);
  if ((wantsToBook || nextDraft.awaitingBookingDetails) && nextDraft.phone) {
    const avail = await checkAvailability({
      checkIn: nextDraft.checkIn,
      checkOut: nextDraft.checkOut,
      guests: nextDraft.guests || 2,
      roomType: nextDraft.roomType || 'any'
    });

    if (!avail.available) {
      return {
        reply: lang === 'bn' ? 'দুঃখিত স্যার, কোনো রুম খালি নেই।' : 'Sorry sir, no room available.',
        language: lang,
        availability: avail,
        sessionDraft: { ...nextDraft, awaitingBookingDetails: false },
        engine: 'builtin-bilingual'
      };
    }

    const result = await createBookingRequest({
      guestName: nextDraft.guestName || (lang === 'bn' ? 'সম্মানিত অতিথি' : 'Valued Guest'),
      phone: nextDraft.phone,
      checkIn: avail.checkIn,
      checkOut: avail.checkOut,
      guests: avail.guests,
      roomType: nextDraft.roomType || avail.rooms[0].id,
      language: lang
    });

    return {
      reply: lang === 'bn' ? result.messageBn : result.messageEn,
      language: lang,
      availability: avail,
      booking: result.booking || null,
      sessionDraft: {},
      engine: 'builtin-bilingual'
    };
  }

  // 4. Availability check or room inquiry
  if (
    /room|suite|availab|price|rate|cost|stay|night|vip|deluxe|couple|family|book|reserve|রুম|স্যুট|খালি|ভাড়া|দাম|বুক|থাক/i.test(lower)
  ) {
    const avail = await checkAvailability({
      checkIn: nextDraft.checkIn || extractedDates.checkIn,
      checkOut: nextDraft.checkOut || extractedDates.checkOut,
      guests: nextDraft.guests || extractGuests(text),
      roomType: nextDraft.roomType || extractedRoom
    });

    if (!avail.available) {
      return {
        reply:
          lang === 'bn'
            ? 'দুঃখিত স্যার, কোনো রুম খালি নেই। আপনি চাইলে অন্য কোনো তারিখের জন্য চেক করতে পারেন অথবা সরাসরি আমাদের রিসেপশনে (+8801715900807) কল করতে পারেন।'
            : 'Sorry sir, no room available. Would you like me to check another date, or connect you with our 24/7 front desk at +8801715900807?',
        language: lang,
        availability: avail,
        sessionDraft: nextDraft,
        engine: 'builtin-bilingual'
      };
    }

    const top = avail.rooms[0];
    const alt = avail.rooms[1];
    nextDraft.awaitingBookingDetails = wantsToBook;

    if (wantsToBook) {
      return {
        reply:
          lang === 'bn'
            ? `${avail.checkIn} থেকে ${avail.checkOut} তারিখের জন্য আমাদের ${top.nameBn} খালি আছে (প্রতি রাত ${top.rateBdt} টাকা)। বুকিং রিকোয়েস্ট কনফার্ম করতে দয়া করে আপনার নাম এবং ফোন বা হোয়াটসঅ্যাপ নম্বর বলুন।`
            : `We have the ${top.name} available from ${avail.checkIn} to ${avail.checkOut} at BDT ${top.rateBdt.toLocaleString()} per night. To place your booking request, please share your name and phone or WhatsApp number.`,
        language: lang,
        availability: avail,
        sessionDraft: nextDraft,
        engine: 'builtin-bilingual'
      };
    }

    const altEn = alt ? ` We also have the ${alt.name} at BDT ${alt.rateBdt.toLocaleString()} per night.` : '';
    const altBn = alt ? ` এছাড়া আমাদের ${alt.nameBn} রয়েছে প্রতি রাত ${alt.rateBdt} টাকায়।` : '';

    return {
      reply:
        lang === 'bn'
          ? `আপনার জন্য আমাদের ${top.nameBn} খালি আছে — ${top.bedsBn}, প্রতি রাত ${top.rateBdt} টাকা।${altBn} আপনি কি এই রুমটি বুক করতে চান?`
          : `For your stay, I recommend our ${top.name} (${top.beds}, up to ${top.maxGuests} guests) at BDT ${top.rateBdt.toLocaleString()} per night.${altEn} Would you like me to book one for you?`,
      language: lang,
      availability: avail,
      sessionDraft: nextDraft,
      engine: 'builtin-bilingual'
    };
  }

  // 5. Fallback helpful prompt
  const state = loadState();
  const anyFree = state.rooms.some((r) => r.availableUnits > 0);
  return {
    reply:
      lang === 'bn'
        ? anyFree
          ? 'আমি অ্যালবাট্রস রিসোর্টের ভয়েস অ্যাসিস্ট্যান্ট। আমি রুমের অ্যাভেইলেবিলিটি চেক করতে, রুম সাজেশন দিতে এবং বুকিং রিকোয়েস্ট নিতে পারি। আপনি কোন তারিখে এবং কতজনের জন্য রুম খুঁজছেন?'
          : 'দুঃখিত স্যার, এই মুহূর্তে কোনো রুম খালি নেই। অন্য কোনো তারিখের জন্য কি চেক করব?'
        : anyFree
          ? 'I can check live room availability from our portal, recommend the best suite for your trip, and take your booking request. What dates and how many guests are you planning for?'
          : 'Sorry sir, no room available right now. Would you like me to check another date?',
    language: lang,
    sessionDraft: nextDraft,
    engine: 'builtin-bilingual'
  };
}
