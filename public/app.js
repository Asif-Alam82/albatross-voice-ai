(() => {
  // Detect embed mode
  if (new URLSearchParams(window.location.search).get('embed') === '1') {
    document.body.classList.add('embed-mode');
  }

  // DOM Elements
  const canvas = document.getElementById('voice-orb');
  const ctx = canvas.getContext('2d');
  const orbTrigger = document.getElementById('orb-trigger');
  const orbIcon = document.getElementById('orb-icon');
  const orbStateText = document.getElementById('orb-state-text');
  const voiceStatusLine = document.getElementById('voice-status-line');
  const startVoiceBtn = document.getElementById('start-voice-btn');
  const startVoiceLabel = document.getElementById('start-voice-label');
  const interruptBtn = document.getElementById('interrupt-btn');
  const transcriptFeed = document.getElementById('transcript-feed');
  const chatForm = document.getElementById('chat-form');
  const chatInput = document.getElementById('chat-input');
  const engineDot = document.getElementById('engine-dot');
  const engineLabel = document.getElementById('engine-label');
  const portalSyncMeta = document.getElementById('portal-sync-meta');
  const bookingsCountBadge = document.getElementById('bookings-count-badge');

  // Drawer elements
  const drawer = document.getElementById('frontdesk-drawer');
  const drawerBackdrop = document.getElementById('drawer-backdrop');
  const openDrawerBtn = document.getElementById('open-drawer-btn');
  const closeDrawerBtn = document.getElementById('close-drawer-btn');
  const inventoryList = document.getElementById('inventory-list');
  const bookingsList = document.getElementById('bookings-list');
  const simulateSoldOutBtn = document.getElementById('simulate-soldout-btn');
  const restoreRoomsBtn = document.getElementById('restore-rooms-btn');
  const portalConfigForm = document.getElementById('portal-config-form');
  const portalSaveStatus = document.getElementById('portal-save-status');
  const embedSnippet = document.getElementById('embed-snippet');

  // State
  let config = null;
  let sessionActive = false;
  let orbState = 'idle'; // idle | listening | thinking | speaking
  let preferredLang = 'auto'; // auto | en-US | bn-BD
  let lastDetectedLang = 'en';
  let conversationHistory = [];
  let sessionDraft = {};
  let audioLevel = 0;

  // Web Speech API state
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isRecognizing = false;

  // OpenAI Realtime WebRTC state
  let peerConnection = null;
  let dataChannel = null;
  let localStream = null;
  let remoteAudioEl = null;
  let audioContext = null;
  let analyser = null;
  let analyserData = null;

  // =========================================================
  // 1. Coastal Liquid Voice Orb Animation
  // =========================================================
  let animPhase = 0;

  function drawOrb() {
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    ctx.clearRect(0, 0, w, h);

    // Sample microphone level if active
    if (analyser && analyserData) {
      analyser.getByteFrequencyData(analyserData);
      let sum = 0;
      for (let i = 0; i < analyserData.length; i++) sum += analyserData[i];
      const avg = sum / analyserData.length / 255;
      audioLevel += (avg - audioLevel) * 0.25;
    } else if (orbState === 'speaking') {
      const target = 0.28 + Math.abs(Math.sin(animPhase * 4.2)) * 0.34;
      audioLevel += (target - audioLevel) * 0.18;
    } else if (orbState === 'listening') {
      const target = 0.16 + Math.abs(Math.sin(animPhase * 2.5)) * 0.14;
      audioLevel += (target - audioLevel) * 0.15;
    } else if (orbState === 'thinking') {
      audioLevel += (0.2 - audioLevel) * 0.1;
    } else {
      audioLevel += (0.04 - audioLevel) * 0.1;
    }

    const speed =
      orbState === 'speaking' ? 0.045 : orbState === 'listening' ? 0.03 : orbState === 'thinking' ? 0.055 : 0.015;
    animPhase += speed;

    // Outer coastal ripple rings
    const ringCount = 3;
    for (let r = 0; r < ringCount; r++) {
      const radius = 128 + r * 24 + audioLevel * (32 + r * 14) + Math.sin(animPhase + r * 1.4) * 5;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      const alpha = Math.max(0.03, (0.16 - r * 0.045) + audioLevel * 0.12);
      ctx.strokeStyle =
        orbState === 'speaking'
          ? `rgba(193, 135, 66, ${alpha + 0.06})`
          : `rgba(14, 77, 87, ${alpha})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Organic deformed core orb
    const baseRadius = 110 + audioLevel * 22;
    const points = 64;
    ctx.beginPath();
    for (let i = 0; i <= points; i++) {
      const angle = (i / points) * Math.PI * 2;
      const wobble =
        Math.sin(angle * 3 + animPhase * 2.1) * (4 + audioLevel * 18) +
        Math.cos(angle * 5 - animPhase * 1.6) * (2.5 + audioLevel * 10);
      const rad = baseRadius + wobble;
      const x = cx + Math.cos(angle) * rad;
      const y = cy + Math.sin(angle) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(cx - 32, cy - 36, 14, cx, cy, baseRadius + 28);
    if (orbState === 'speaking') {
      grad.addColorStop(0, '#d89d58');
      grad.addColorStop(0.55, '#156774');
      grad.addColorStop(1, '#09353c');
    } else if (orbState === 'listening') {
      grad.addColorStop(0, '#2a8f9e');
      grad.addColorStop(0.6, '#0e4d57');
      grad.addColorStop(1, '#072a30');
    } else if (orbState === 'thinking') {
      grad.addColorStop(0, '#c8924f');
      grad.addColorStop(0.65, '#0e4d57');
      grad.addColorStop(1, '#09353c');
    } else {
      grad.addColorStop(0, '#1d717e');
      grad.addColorStop(0.65, '#0e4d57');
      grad.addColorStop(1, '#082f35');
    }

    ctx.fillStyle = grad;
    ctx.fill();

    requestAnimationFrame(drawOrb);
  }
  requestAnimationFrame(drawOrb);

  function setOrbState(state, statusMsg) {
    orbState = state;
    const labels = {
      idle: { icon: '🎙️', text: 'Tap to Speak' },
      listening: { icon: '👂', text: 'Listening…' },
      thinking: { icon: '✨', text: 'Checking Portal' },
      speaking: { icon: '🔊', text: 'Speaking' }
    };
    orbIcon.textContent = labels[state].icon;
    orbStateText.textContent = labels[state].text;
    if (statusMsg) voiceStatusLine.textContent = statusMsg;
    interruptBtn.style.display = sessionActive && state === 'speaking' ? 'inline-flex' : 'none';
  }

  // =========================================================
  // 2. Transcript & Rich Cards Rendering
  // =========================================================
  function scrollToBottom() {
    transcriptFeed.scrollTop = transcriptFeed.scrollHeight;
  }

  function appendMessage(role, text, langTag) {
    const el = document.createElement('div');
    el.className = `msg ${role}`;
    const label = role === 'assistant' ? 'Albatross Concierge' : 'Guest';
    const badge = langTag ? (langTag === 'bn' ? 'বাংলা' : 'EN') : '';
    el.innerHTML = `
      <div class="msg-meta">
        <span>${label}</span>
        <span>${badge}</span>
      </div>
      <div>${escapeHtml(text)}</div>
    `;
    transcriptFeed.appendChild(el);
    scrollToBottom();
    return el;
  }

  function appendAvailabilityCard(avail) {
    if (!avail) return;
    const card = document.createElement('div');
    card.className = 'results-card';
    const sourceLabel =
      avail.source === 'portal-live' ? 'Live · portal.albatrossresort.com' : 'Synced · Front Desk Inventory';

    if (!avail.available || !avail.rooms?.length) {
      card.innerHTML = `
        <div class="results-header">
          <span>${avail.checkIn} → ${avail.checkOut} · ${avail.guests} guest(s)</span>
          <span>${sourceLabel}</span>
        </div>
        <div class="sold-out-banner">
          Sorry sir, no room available for these dates.
        </div>
      `;
    } else {
      const rows = avail.rooms
        .map(
          (room) => `
          <div class="room-row">
            <div class="room-info">
              <h4>${escapeHtml(room.name)}</h4>
              <p>${escapeHtml(room.beds)} · Up to ${room.maxGuests} guests</p>
            </div>
            <div class="room-price-col">
              <div class="room-rate">BDT ${Number(room.rateBdt).toLocaleString()}/night</div>
              <div class="room-units">${room.availableUnits} room(s) left</div>
              <button type="button" class="btn-book-mini" data-book-room="${escapeHtml(room.name)}">
                Book this suite
              </button>
            </div>
          </div>`
        )
        .join('');

      card.innerHTML = `
        <div class="results-header">
          <span>${avail.checkIn} → ${avail.checkOut} (${avail.nights} night${avail.nights > 1 ? 's' : ''})</span>
          <span>${sourceLabel}</span>
        </div>
        <div class="room-list">${rows}</div>
      `;

      card.querySelectorAll('[data-book-room]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const roomName = btn.getAttribute('data-book-room');
          sendUserMessage(`I would like to book the ${roomName} from ${avail.checkIn} to ${avail.checkOut}.`);
        });
      });
    }

    transcriptFeed.appendChild(card);
    scrollToBottom();
  }

  function appendBookingSlip(booking) {
    if (!booking) return;
    const slip = document.createElement('div');
    slip.className = 'booking-slip';
    slip.innerHTML = `
      <div class="booking-slip-title">Booking Request Logged · ${escapeHtml(booking.id)}</div>
      <div class="booking-slip-grid">
        <div><strong>Guest:</strong> ${escapeHtml(booking.guestName)}</div>
        <div><strong>Phone:</strong> ${escapeHtml(booking.phone)}</div>
        <div><strong>Suite:</strong> ${escapeHtml(booking.roomName)}</div>
        <div><strong>Dates:</strong> ${escapeHtml(booking.checkIn)} → ${escapeHtml(booking.checkOut)}</div>
        <div><strong>Guests:</strong> ${booking.guests}</div>
        <div><strong>Estimate:</strong> BDT ${Number(booking.estimatedTotalBdt).toLocaleString()}</div>
      </div>
      <a class="whatsapp-link" href="${booking.whatsappUrl}" target="_blank" rel="noreferrer">
        Confirm on WhatsApp (+8801715900807) →
      </a>
    `;
    transcriptFeed.appendChild(slip);
    scrollToBottom();
    refreshConfigAndDrawer();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================
  // 3. Built-in Bilingual Speech Synthesis & Recognition
  // =========================================================
  function pickVoice(langCode) {
    const voices = window.speechSynthesis?.getVoices?.() || [];
    if (!voices.length) return null;
    if (langCode === 'bn') {
      return (
        voices.find((v) => v.lang.toLowerCase().startsWith('bn-bd')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('bn')) ||
        null
      );
    }
    return (
      voices.find((v) => /en/i.test(v.lang) && /female|samantha|aria|jenny|google us english|zira/i.test(v.name)) ||
      voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
      voices[0]
    );
  }

  function speakText(text, langCode = 'en') {
    return new Promise((resolve) => {
      if (!('speechSynthesis' in window)) {
        resolve();
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = langCode === 'bn' ? 'bn-BD' : 'en-US';
      const voice = pickVoice(langCode);
      if (voice) utter.voice = voice;
      utter.rate = langCode === 'bn' ? 0.98 : 1.02;
      utter.pitch = 1.04;

      utter.onstart = () => {
        setOrbState('speaking', langCode === 'bn' ? 'বাংলায় উত্তর দিচ্ছে…' : 'Speaking… (tap orb to interrupt)');
      };
      utter.onend = () => {
        resolve();
      };
      utter.onerror = () => {
        resolve();
      };

      window.speechSynthesis.speak(utter);
    });
  }

  function startBrowserListening() {
    if (!SpeechRecognition) {
      setOrbState('idle', 'Microphone speech recognition not supported in this browser — type below.');
      return;
    }
    if (isRecognizing) return;

    recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang =
      preferredLang === 'auto' ? (lastDetectedLang === 'bn' ? 'bn-BD' : 'en-US') : preferredLang;

    let finalTranscript = '';

    recognition.onstart = () => {
      isRecognizing = true;
      setOrbState(
        'listening',
        recognition.lang === 'bn-BD'
          ? 'শুনছি (বাংলা)… বলুন'
          : 'Listening (English / বাংলা)… speak naturally'
      );
    };

    recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const t = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += t;
        else interim += t;
      }
      if (interim) {
        voiceStatusLine.textContent = `"${interim}"`;
      }
    };

    recognition.onerror = (event) => {
      isRecognizing = false;
      if (event.error === 'not-allowed') {
        voiceStatusLine.textContent = 'Microphone access denied — you can type your request below.';
        stopSession();
      } else if (sessionActive && event.error === 'no-speech') {
        // Gently resume listening
        setTimeout(() => {
          if (sessionActive && orbState !== 'speaking') startBrowserListening();
        }, 400);
      }
    };

    recognition.onend = async () => {
      isRecognizing = false;
      const spoken = finalTranscript.trim();
      if (spoken) {
        await sendUserMessage(spoken, true);
      } else if (sessionActive && orbState !== 'speaking') {
        setTimeout(() => {
          if (sessionActive && orbState !== 'speaking') startBrowserListening();
        }, 450);
      }
    };

    try {
      recognition.start();
    } catch {
      isRecognizing = false;
    }
  }

  function stopBrowserListening() {
    if (recognition) {
      try {
        recognition.abort();
      } catch {
        // ignore
      }
      recognition = null;
    }
    isRecognizing = false;
  }

  // =========================================================
  // 4. OpenAI Realtime WebRTC Session (ChatGPT Voice Mode)
  // =========================================================
  async function startRealtimeWebRTC() {
    setOrbState('thinking', 'Connecting to Realtime Voice AI…');
    const tokenRes = await fetch('/api/realtime/session', { method: 'POST' });
    if (!tokenRes.ok) {
      throw new Error('Realtime session unavailable');
    }
    const sessionData = await tokenRes.json();
    const ephemeralKey = sessionData.client_secret?.value;
    if (!ephemeralKey) throw new Error('Missing ephemeral key');

    peerConnection = new RTCPeerConnection();
    remoteAudioEl = document.createElement('audio');
    remoteAudioEl.autoplay = true;
    peerConnection.ontrack = (e) => {
      remoteAudioEl.srcObject = e.streams[0];
    };

    localStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStream.getTracks().forEach((track) => peerConnection.addTrack(track, localStream));

    // Attach Web Audio analyser to drive the orb
    audioContext = new AudioContext();
    const src = audioContext.createMediaStreamSource(localStream);
    analyser = audioContext.createAnalyser();
    analyser.fftSize = 128;
    analyserData = new Uint8Array(analyser.frequencyBinCount);
    src.connect(analyser);

    dataChannel = peerConnection.createDataChannel('oai-events');
    dataChannel.addEventListener('open', () => {
      setOrbState('speaking', 'Connected · Live Realtime Voice (EN / বাংলা)');
      // Trigger the exact welcome greeting immediately
      dataChannel.send(
        JSON.stringify({
          type: 'response.create',
          response: {
            instructions:
              'Greet the caller warmly right now starting with the exact sentence: "Assalamu Alaikum. Welcome to Albatross Resort." Then briefly ask how you can help them today.'
          }
        })
      );
    });

    dataChannel.addEventListener('message', async (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'input_audio_buffer.speech_started') {
          setOrbState('listening', 'Listening…');
        } else if (msg.type === 'conversation.item.input_audio_transcription.completed' && msg.transcript) {
          appendMessage('user', msg.transcript.trim());
        } else if (msg.type === 'response.audio_transcript.done' && msg.transcript) {
          appendMessage('assistant', msg.transcript.trim());
        } else if (msg.type === 'response.audio.delta') {
          setOrbState('speaking', 'Speaking… (speak anytime to interrupt)');
        } else if (msg.type === 'response.done') {
          setOrbState('listening', 'Listening…');
        } else if (msg.type === 'response.function_call_arguments.done') {
          setOrbState('thinking', 'Checking portal.albatrossresort.com…');
          const args = JSON.parse(msg.arguments || '{}');
          const toolRes = await fetch('/api/tools/execute', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: msg.name, arguments: args })
          });
          const toolOutput = await toolRes.json();

          if (msg.name === 'check_room_availability') {
            appendAvailabilityCard(toolOutput);
          } else if (msg.name === 'create_booking_request' && toolOutput.booking) {
            appendBookingSlip(toolOutput.booking);
          }

          dataChannel.send(
            JSON.stringify({
              type: 'conversation.item.create',
              item: {
                type: 'function_call_output',
                call_id: msg.call_id,
                output: JSON.stringify(toolOutput)
              }
            })
          );
          dataChannel.send(JSON.stringify({ type: 'response.create' }));
        }
      } catch (err) {
        console.error('[Realtime event error]', err);
      }
    });

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);

    const model = config?.realtimeModel || 'gpt-4o-realtime-preview';
    const sdpRes = await fetch(`https://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
      method: 'POST',
      body: offer.sdp,
      headers: {
        Authorization: `Bearer ${ephemeralKey}`,
        'Content-Type': 'application/sdp'
      }
    });
    if (!sdpRes.ok) throw new Error('WebRTC SDP negotiation failed');

    const answer = { type: 'answer', sdp: await sdpRes.text() };
    await peerConnection.setRemoteDescription(answer);
  }

  function stopRealtimeWebRTC() {
    if (dataChannel) {
      try {
        dataChannel.close();
      } catch {}
      dataChannel = null;
    }
    if (peerConnection) {
      try {
        peerConnection.close();
      } catch {}
      peerConnection = null;
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    if (audioContext) {
      try {
        audioContext.close();
      } catch {}
      audioContext = null;
      analyser = null;
      analyserData = null;
    }
    if (remoteAudioEl) {
      remoteAudioEl.srcObject = null;
      remoteAudioEl = null;
    }
  }

  // =========================================================
  // 5. Session & Message Orchestration
  // =========================================================
  async function startSession() {
    sessionActive = true;
    startVoiceBtn.classList.add('active');
    startVoiceLabel.textContent = 'End Voice Session';

    if (config?.realtimeEnabled) {
      try {
        await startRealtimeWebRTC();
        return;
      } catch (err) {
        console.warn('Falling back to built-in interactive voice:', err.message);
        stopRealtimeWebRTC();
      }
    }

    // Built-in interactive bilingual voice mode
    const welcome = 'Assalamu Alaikum. Welcome to Albatross Resort. How may I help you today?';
    if (conversationHistory.length === 0) {
      appendMessage('assistant', welcome, 'en');
      conversationHistory.push({ role: 'assistant', content: welcome });
    }
    await speakText(welcome, 'en');
    if (sessionActive) {
      startBrowserListening();
    }
  }

  function stopSession() {
    sessionActive = false;
    startVoiceBtn.classList.remove('active');
    startVoiceLabel.textContent = 'Start Voice Concierge';
    window.speechSynthesis?.cancel();
    stopBrowserListening();
    stopRealtimeWebRTC();
    setOrbState('idle', 'Session ended · Click Start Voice Concierge anytime');
  }

  async function sendUserMessage(text, shouldSpeak = true) {
    const trimmed = text.trim();
    if (!trimmed) return;

    window.speechSynthesis?.cancel();
    stopBrowserListening();

    const looksBn = /[\u0980-\u09FF]/.test(trimmed);
    appendMessage('user', trimmed, looksBn ? 'bn' : 'en');
    conversationHistory.push({ role: 'user', content: trimmed });

    setOrbState('thinking', 'Checking Albatross Resort portal…');

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: conversationHistory.slice(-10),
          sessionDraft
        })
      });
      const data = await res.json();
      const replyLang = data.language || (looksBn ? 'bn' : 'en');
      lastDetectedLang = replyLang;
      if (data.sessionDraft) sessionDraft = data.sessionDraft;

      appendMessage('assistant', data.reply, replyLang);
      conversationHistory.push({ role: 'assistant', content: data.reply });

      if (data.availability) {
        appendAvailabilityCard(data.availability);
      }
      if (data.booking) {
        appendBookingSlip(data.booking);
      }

      if (shouldSpeak) {
        await speakText(data.reply, replyLang);
      }

      if (sessionActive) {
        startBrowserListening();
      } else {
        setOrbState('idle', 'Ready · Click Start Voice Concierge or type below');
      }
    } catch (err) {
      console.error(err);
      setOrbState('idle', 'Connection issue — please try again.');
    }
  }

  // =========================================================
  // 6. Front Desk & Portal Sync Drawer
  // =========================================================
  async function refreshConfigAndDrawer() {
    try {
      const [cfgRes, bookRes, telRes] = await Promise.all([
        fetch('/api/config'),
        fetch('/api/bookings'),
        fetch('/api/telephony/config')
      ]);
      config = await cfgRes.json();
      const { bookings = [] } = await bookRes.json();
      const tel = telRes.ok ? await telRes.json() : null;

      bookingsCountBadge.textContent = `(${bookings.length})`;

      if (config.realtimeEnabled) {
        engineDot.classList.add('realtime');
        engineLabel.textContent = 'OpenAI Realtime Voice';
      } else {
        engineDot.classList.remove('realtime');
        engineLabel.textContent = 'Interactive Voice (EN / বাংলা)';
      }

      const livePortal = Boolean(config.portalConfig?.availabilityEndpoint);
      portalSyncMeta.textContent = livePortal
        ? `Live · ${config.portalConfig.portalBaseUrl.replace(/^https?:\/\//, '')}`
        : 'Synced · portal.albatrossresort.com';

      // Populate portal form
      document.getElementById('portal-base-url').value =
        config.portalConfig?.portalBaseUrl || 'https://portal.albatrossresort.com';
      document.getElementById('portal-avail-endpoint').value =
        config.portalConfig?.availabilityEndpoint || '';
      document.getElementById('portal-booking-endpoint').value =
        config.portalConfig?.bookingEndpoint || '';

      embedSnippet.textContent = `<script src="${window.location.origin}/widget.js" defer></script>`;

      // Populate Phone & SIP tab
      if (tel) {
        renderTelephonyTab(tel);
      }

      // Render inventory controls
      inventoryList.innerHTML = (config.rooms || [])
        .map(
          (room) => `
          <div class="inventory-card">
            <div>
              <strong style="font-size:0.86rem;color:var(--teal-900);">${escapeHtml(room.name)}</strong>
              <div style="font-size:0.75rem;color:var(--ink-500);">
                BDT ${Number(room.rateBdt).toLocaleString()}/night · Max ${room.maxGuests} guests
              </div>
            </div>
            <div class="stepper">
              <button type="button" data-step="${room.id}" data-delta="-1" aria-label="Decrease ${escapeHtml(room.name)}">−</button>
              <span>${room.availableUnits}</span>
              <button type="button" data-step="${room.id}" data-delta="1" aria-label="Increase ${escapeHtml(room.name)}">+</button>
            </div>
          </div>`
        )
        .join('');

      inventoryList.querySelectorAll('[data-step]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const roomId = btn.getAttribute('data-step');
          const delta = Number(btn.getAttribute('data-delta'));
          const room = config.rooms.find((r) => r.id === roomId);
          if (!room) return;
          const next = Math.max(0, Math.min(room.totalUnits, room.availableUnits + delta));
          await fetch(`/api/rooms/${roomId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ availableUnits: next })
          });
          refreshConfigAndDrawer();
        });
      });

      // Render booking requests
      if (!bookings.length) {
        bookingsList.innerHTML =
          '<p style="font-size:0.84rem;color:var(--ink-500);">No voice booking requests yet. Try asking the concierge to book a room!</p>';
      } else {
        bookingsList.innerHTML = bookings
          .map(
            (b) => `
            <div class="results-card" style="margin-bottom:12px;">
              <div class="results-header">
                <span>${escapeHtml(b.id)} · ${escapeHtml(b.guestName)}</span>
                <span>${b.language === 'bn' ? 'বাংলা' : 'EN'}</span>
              </div>
              <div style="font-size:0.8rem;color:var(--ink-700);margin-bottom:8px;">
                <div><strong>${escapeHtml(b.roomName)}</strong></div>
                <div>${escapeHtml(b.checkIn)} → ${escapeHtml(b.checkOut)} · ${b.guests} guest(s) · BDT ${Number(b.estimatedTotalBdt).toLocaleString()}</div>
                <div>Phone: ${escapeHtml(b.phone)}</div>
              </div>
              <a class="whatsapp-link" href="${b.whatsappUrl}" target="_blank" rel="noreferrer">Open in WhatsApp →</a>
            </div>`
          )
          .join('');
      }
    } catch (err) {
      console.error('Failed to load config:', err);
    }
  }

  // =========================================================
  // 7. Event Listeners
  // =========================================================
  startVoiceBtn.addEventListener('click', () => {
    if (sessionActive) stopSession();
    else startSession();
  });

  orbTrigger.addEventListener('click', () => {
    if (!sessionActive) {
      startSession();
    } else if (orbState === 'speaking') {
      window.speechSynthesis?.cancel();
      startBrowserListening();
    }
  });

  orbTrigger.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      orbTrigger.click();
    }
  });

  interruptBtn.addEventListener('click', () => {
    window.speechSynthesis?.cancel();
    if (sessionActive) startBrowserListening();
  });

  document.querySelectorAll('.lang-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.lang-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      preferredLang = btn.getAttribute('data-lang');
      if (sessionActive && isRecognizing) {
        stopBrowserListening();
        startBrowserListening();
      }
    });
  });

  document.querySelectorAll('.chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const prompt = chip.getAttribute('data-prompt');
      sendUserMessage(prompt, true);
    });
  });

  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = chatInput.value.trim();
    if (!val) return;
    chatInput.value = '';
    sendUserMessage(val, true);
  });

  // Drawer open/close & tabs
  const openDrawer = () => {
    drawer.removeAttribute('inert');
    drawer.setAttribute('aria-hidden', 'false');
    drawer.classList.add('open');
    drawerBackdrop.classList.add('open');
    refreshConfigAndDrawer();
  };
  const closeDrawer = () => {
    drawer.setAttribute('inert', '');
    drawer.setAttribute('aria-hidden', 'true');
    drawer.classList.remove('open');
    drawerBackdrop.classList.remove('open');
  };
  drawer.setAttribute('inert', '');
  drawer.setAttribute('aria-hidden', 'true');

  openDrawerBtn.addEventListener('click', openDrawer);
  closeDrawerBtn.addEventListener('click', closeDrawer);
  drawerBackdrop.addEventListener('click', closeDrawer);

  document.querySelectorAll('.drawer-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.drawer-tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.drawer-section').forEach((s) => s.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.getAttribute('data-tab')}`).classList.add('active');
    });
  });

  simulateSoldOutBtn.addEventListener('click', async () => {
    await fetch('/api/rooms/sold-out', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ soldOut: true })
    });
    refreshConfigAndDrawer();
  });

  restoreRoomsBtn.addEventListener('click', async () => {
    await fetch('/api/rooms/sold-out', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ soldOut: false })
    });
    refreshConfigAndDrawer();
  });

  portalConfigForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      portalBaseUrl: document.getElementById('portal-base-url').value.trim(),
      availabilityEndpoint: document.getElementById('portal-avail-endpoint').value.trim(),
      bookingEndpoint: document.getElementById('portal-booking-endpoint').value.trim(),
      apiKey: document.getElementById('portal-api-key').value.trim()
    };
    const res = await fetch('/api/config/portal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (res.ok) {
      portalSaveStatus.textContent = 'Portal connection saved.';
      document.getElementById('portal-api-key').value = '';
      refreshConfigAndDrawer();
      setTimeout(() => (portalSaveStatus.textContent = ''), 3000);
    }
  });

  function renderTelephonyTab(tel) {
    const numInput = document.getElementById('hotline-number-input');
    const valBox = document.getElementById('hotline-validation-box');
    const webhookSnippet = document.getElementById('webhook-url-snippet');
    const callLogsList = document.getElementById('call-logs-list');

    if (numInput && document.activeElement !== numInput) {
      numInput.value = tel.hotlineNumber || '';
    }
    if (valBox && tel.validation) {
      const ok = tel.validation.valid;
      valBox.style.padding = '10px 12px';
      valBox.style.borderRadius = '10px';
      valBox.style.background = ok ? 'var(--success-100)' : 'var(--danger-100)';
      valBox.style.color = ok ? 'var(--success-700)' : 'var(--danger-700)';
      valBox.textContent = tel.validation.message;
    }
    if (webhookSnippet) {
      const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      webhookSnippet.textContent =
        `Voice Webhook (POST): ${window.location.origin}/api/voice/incoming\n` +
        `Media Stream (WSS):   ${wsProto}//${window.location.host}/api/voice/media-stream`;
    }
    if (callLogsList) {
      const logs = tel.callLogs || [];
      if (!logs.length) {
        callLogsList.innerHTML =
          '<p style="font-size:0.8rem;color:var(--ink-500);">No phone calls logged yet. Click "Simulate Incoming Phone Call" above to test.</p>';
      } else {
        callLogsList.innerHTML = logs
          .map(
            (c) => `
            <div class="inventory-card" style="flex-direction:column;align-items:flex-start;gap:4px;">
              <div style="width:100%;display:flex;justify-content:space-between;font-size:0.78rem;font-weight:700;color:var(--teal-900);">
                <span>${escapeHtml(c.id)} · ${escapeHtml(c.from)} → ${escapeHtml(c.to)}</span>
                <span>${escapeHtml(c.mode)}</span>
              </div>
              <div style="font-size:0.74rem;color:var(--ink-500);">${new Date(c.timestamp).toLocaleString()}</div>
            </div>`
          )
          .join('');
      }
    }
  }

  const telephonyForm = document.getElementById('telephony-config-form');
  if (telephonyForm) {
    telephonyForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const hotlineNumber = document.getElementById('hotline-number-input').value.trim();
      const res = await fetch('/api/telephony/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hotlineNumber })
      });
      if (res.ok) {
        const updated = await res.json();
        renderTelephonyTab(updated);
      }
    });
  }

  const simulateCallBtn = document.getElementById('simulate-call-btn');
  if (simulateCallBtn) {
    simulateCallBtn.addEventListener('click', async () => {
      const out = document.getElementById('simulate-call-output');
      const hotline = document.getElementById('hotline-number-input')?.value?.trim() || '09345678987';
      const res = await fetch('/api/voice/incoming', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ From: '+8801700000000', To: hotline })
      });
      const twiml = await res.text();
      out.style.display = 'block';
      out.textContent = twiml;
      refreshConfigAndDrawer();
    });
  }

  // Initial load
  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => {};
  }
  refreshConfigAndDrawer();
})();
