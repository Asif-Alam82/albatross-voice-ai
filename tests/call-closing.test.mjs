import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CallClosingMachine,
  classifyClosingIntent,
  isClosingQuestionText,
  isGoodbyeMessageText,
  getGoodbyeMessage,
  getClosingQuestion,
  CLOSING_QUESTION_BN,
  CLOSING_QUESTION_EN,
  GOODBYE_MESSAGE_BN,
  GOODBYE_MESSAGE_EN,
  CLOSING_SILENCE_TIMEOUT_MS
} from '../docs/voice/callClosing.js';

test('1. Guest asks a question -> AI answers -> asks if anything else is needed (BN & EN)', () => {
  const transitions = [];
  const cc = new CallClosingMachine({
    onStateChange: (next) => transitions.push(next)
  });

  assert.equal(cc.state, 'ACTIVE');
  assert.equal(isClosingQuestionText(CLOSING_QUESTION_BN), true);
  assert.equal(isClosingQuestionText(CLOSING_QUESTION_EN), true);
  assert.equal(isClosingQuestionText('Our Deluxe room is 2500 BDT per night.'), false);

  assert.equal(cc.enterClosing('assistant-asked-closing'), true);
  assert.equal(cc.state, 'CLOSING');
  assert.deepEqual(transitions, ['CLOSING']);
});

test('2. Guest says no (Bengali) -> goodbye -> automatic disconnect only after audio ends', () => {
  const transitions = [];
  let disconnects = 0;
  const cc = new CallClosingMachine({
    onStateChange: (next) => transitions.push(next),
    onDisconnect: () => { disconnects += 1; }
  });

  assert.equal(classifyClosingIntent('না, আর কিছু জানার নেই।'), 'end_call');
  assert.equal(classifyClosingIntent('না ধন্যবাদ।'), 'end_call');
  assert.equal(classifyClosingIntent('এই পর্যন্তই।'), 'end_call');

  cc.enterClosing();
  assert.equal(cc.beginGoodbye('no-more-questions'), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');
  // Must NOT disconnect while goodbye audio is still playing
  assert.equal(disconnects, 0);

  // Exact audio playback completion event triggers disconnect once
  assert.equal(cc.onGoodbyePlaybackEnded('goodbye-audio-ended'), true);
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
  assert.deepEqual(transitions, ['CLOSING', 'GOODBYE_PLAYING', 'DISCONNECTING', 'ENDED']);

  // Duplicate disconnect event must be ignored
  assert.equal(cc.onGoodbyePlaybackEnded('duplicate'), false);
  assert.equal(disconnects, 1);
});

test('3. Guest says yes or asks another question -> conversation continues', () => {
  const cc = new CallClosingMachine();
  cc.enterClosing();
  assert.equal(cc.state, 'CLOSING');

  assert.equal(classifyClosingIntent('হ্যাঁ, আরেকটা প্রশ্ন আছে'), 'continue');
  assert.equal(classifyClosingIntent('Yes, what time is breakfast?'), 'continue');
  assert.equal(classifyClosingIntent('No thanks, but do you have a pool?'), 'continue');

  assert.equal(cc.cancelClosing('guest-asked-followup'), true);
  assert.equal(cc.state, 'ACTIVE');
});

test('4. Guest says goodbye in English -> exact English goodbye & disconnect', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  assert.equal(classifyClosingIntent("That's all."), 'end_call');
  assert.equal(classifyClosingIntent('No, thank you.'), 'end_call');
  assert.equal(classifyClosingIntent('Goodbye.'), 'end_call');
  assert.equal(
    getGoodbyeMessage('en'),
    'Thank you for contacting Albatross Resort. We appreciate your time. Have a wonderful day. Goodbye!'
  );
  assert.equal(
    getClosingQuestion('en'),
    "Sir, is there anything else you'd like to know? Is there anything more I can help you with?"
  );

  assert.equal(cc.beginGoodbye('guest_said_goodbye'), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');
  assert.equal(disconnects, 0);
  assert.equal(cc.onGoodbyePlaybackEnded(), true);
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('5. Guest remains silent or ambiguous -> no immediate disconnect', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });
  cc.enterClosing();

  assert.equal(classifyClosingIntent(''), 'ambiguous');
  assert.equal(classifyClosingIntent('   '), 'ambiguous');
  assert.equal(classifyClosingIntent('hmm'), 'ambiguous');
  assert.equal(classifyClosingIntent('আচ্ছা'), 'ambiguous');
  assert.equal(classifyClosingIntent('okay'), 'ambiguous');

  assert.equal(cc.canDisconnect(), false);
  assert.equal(cc.onGoodbyePlaybackEnded('silence'), false);
  assert.equal(disconnects, 0);
  assert.equal(cc.state, 'CLOSING');
});

test('6. Guest interrupts goodbye -> disconnect cancelled cleanly', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });
  cc.enterClosing();
  assert.equal(cc.beginGoodbye('explicit-end'), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');

  // Guest interrupts while goodbye is playing
  assert.equal(cc.cancelClosing('guest-interrupted'), true);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(cc.onGoodbyePlaybackEnded('stale-audio-end'), false);
  assert.equal(disconnects, 0);

  // Later, a genuine goodbye still works (goodbyeSent was reset on cancel)
  assert.equal(cc.beginGoodbye('second-genuine-goodbye'), true);
  assert.equal(cc.onGoodbyePlaybackEnded(), true);
  assert.equal(disconnects, 1);
});

test('7. New call can start cleanly after previous call ends', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  cc.beginGoodbye();
  cc.onGoodbyePlaybackEnded();
  assert.equal(cc.state, 'ENDED');
  assert.equal(disconnects, 1);

  // Start a completely new call
  cc.reset();
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(cc.goodbyeSent, false);
  assert.equal(cc.disconnectStarted, false);
  assert.equal(cc.pendingTools, 0);
  assert.equal(cc.userSpeaking, false);

  cc.enterClosing();
  assert.equal(cc.beginGoodbye(), true);
  assert.equal(cc.onGoodbyePlaybackEnded(), true);
  assert.equal(disconnects, 2);
});

test('8. Safety guards: never disconnect while tool/API pending or guest speaking; block duplicate goodbye', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  // Pending tool blocks goodbye & disconnect
  cc.beginToolCall();
  assert.equal(cc.beginGoodbye('during-tool'), false);
  assert.equal(cc.canDisconnect(), false);
  cc.endToolCall();

  // Guest speaking blocks goodbye & disconnect
  cc.setUserSpeaking(true);
  assert.equal(cc.beginGoodbye('while-speaking'), false);
  cc.setUserSpeaking(false);

  // Duplicate goodbye blocked
  assert.equal(cc.beginGoodbye('first-goodbye'), true);
  assert.equal(cc.beginGoodbye('duplicate-goodbye'), false);

  // Tool starts while goodbye is playing -> disconnect blocked until done
  cc.beginToolCall();
  assert.equal(cc.onGoodbyePlaybackEnded('premature'), false);
  assert.equal(disconnects, 0);
  cc.endToolCall();

  assert.equal(cc.onGoodbyePlaybackEnded('safe-now'), true);
  assert.equal(disconnects, 1);
});

test('9. Exact BN/EN prompts and end_call tool declaration are wired in backend and frontend', () => {
  const promptSrc = fs.readFileSync('api/_shared/systemPrompt.js', 'utf8');
  const tokenSrc = fs.readFileSync('api/live-token.js', 'utf8');
  const htmlSrc = fs.readFileSync('docs/index.html', 'utf8');

  assert.ok(promptSrc.includes(CLOSING_QUESTION_BN));
  assert.ok(promptSrc.includes(CLOSING_QUESTION_EN));
  assert.ok(promptSrc.includes(GOODBYE_MESSAGE_BN));
  assert.ok(promptSrc.includes(GOODBYE_MESSAGE_EN));
  assert.ok(promptSrc.includes('end_call'));

  assert.ok(tokenSrc.includes("name: 'end_call'"));

  assert.ok(htmlSrc.includes('CallClosingMachine'));
  assert.ok(htmlSrc.includes("fc.name === 'end_call'"));
  assert.ok(htmlSrc.includes('onGoodbyePlaybackEnded'));
  assert.ok(htmlSrc.includes('cancelClosing'));
  assert.ok(htmlSrc.includes('allowClosingUtterance: true'));
  assert.ok(htmlSrc.includes("closingIntent !== 'end_call'"));
  assert.ok(htmlSrc.includes("'empty_transcript'"));
  assert.ok(htmlSrc.includes("'ambiguous_intent'"));
});

test('10. Regression: "No, thank you. Goodbye." with userSpeaking=true still initiates end_call and disconnects after audio ends', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  // Guest closing utterance arrives via inputTranscription -> userSpeaking becomes true
  const utterance = 'No, thank you. Goodbye.';
  cc.setUserSpeaking(true);
  assert.equal(classifyClosingIntent(utterance), 'end_call');

  // Gemini Live fires end_call BEFORE turnComplete arrives
  assert.equal(cc.beginGoodbye('end_call-tool', { allowClosingUtterance: true }), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');
  assert.equal(cc.userSpeaking, false);
  assert.equal(disconnects, 0);

  // Audio playback finishes -> automatic disconnect fires once
  assert.equal(cc.onGoodbyePlaybackEnded('goodbye-audio-ended'), true);
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('11. Regression: accidental end_call on ordinary guest question is rejected by classifyClosingIntent', () => {
  const cc = new CallClosingMachine();
  const question = 'What is the room price for Deluxe Couple?';
  assert.equal(classifyClosingIntent(question), 'continue');

  // Mirror client-side end_call guard in docs/index.html
  const rejected = classifyClosingIntent(question) === 'continue';
  assert.equal(rejected, true);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(cc.canDisconnect(), false);
});

test('12. Regression: guest speaking while availability API is pending keeps call active', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  cc.beginToolCall(); // availability API in flight
  cc.setUserSpeaking(true);
  assert.equal(cc.beginGoodbye('end_call-during-api', { allowClosingUtterance: true }), false);
  assert.equal(cc.canDisconnect(), false);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(disconnects, 0);

  cc.endToolCall();
  cc.setUserSpeaking(false);
  assert.equal(cc.state, 'ACTIVE');
});

test('13. Regression: goodbye audio finishes before turnComplete -> disconnect waits until BOTH complete', () => {
  let disconnects = 0;
  let liveSourcesCount = 1;
  let liveGoodbyeTurnComplete = false;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  cc.beginGoodbye('end_call-tool', { allowClosingUtterance: true });
  // Audio finishes first (src.onended) while turnComplete is still false
  liveSourcesCount = 0;
  if (!liveSourcesCount && liveGoodbyeTurnComplete) cc.onGoodbyePlaybackEnded();
  assert.equal(disconnects, 0);
  assert.equal(cc.state, 'GOODBYE_PLAYING');

  // Now turnComplete arrives -> both conditions met -> disconnect fires once
  liveGoodbyeTurnComplete = true;
  if (!liveSourcesCount && liveGoodbyeTurnComplete) cc.onGoodbyePlaybackEnded();
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('14. Regression: turnComplete arrives before goodbye audio finishes -> disconnect waits for final src.onended', () => {
  let disconnects = 0;
  let liveSourcesCount = 2;
  let liveGoodbyeTurnComplete = false;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  cc.beginGoodbye('end_call-tool', { allowClosingUtterance: true });
  // turnComplete arrives while 2 audio chunks are still playing
  liveGoodbyeTurnComplete = true;
  if (!liveSourcesCount && liveGoodbyeTurnComplete) cc.onGoodbyePlaybackEnded();
  assert.equal(disconnects, 0);
  assert.equal(cc.state, 'GOODBYE_PLAYING');

  // First chunk ends (1 still playing)
  liveSourcesCount = 1;
  if (!liveSourcesCount && liveGoodbyeTurnComplete) cc.onGoodbyePlaybackEnded();
  assert.equal(disconnects, 0);

  // Final chunk ends -> disconnect fires once
  liveSourcesCount = 0;
  if (!liveSourcesCount && liveGoodbyeTurnComplete) cc.onGoodbyePlaybackEnded();
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('15. Regression: guest speaking during GOODBYE_PLAYING blocks disconnect until cancelled or resolved', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  cc.beginGoodbye('end_call-tool', { allowClosingUtterance: true });
  // Guest speaks while goodbye is playing (genuine barge-in)
  cc.setUserSpeaking(true);
  assert.equal(cc.canDisconnect(), false);
  assert.equal(cc.onGoodbyePlaybackEnded('blocked-by-barge-in'), false);
  assert.equal(disconnects, 0);

  // Interruption cancels closing cleanly
  assert.equal(cc.cancelClosing('guest-interrupted'), true);
  assert.equal(cc.state, 'ACTIVE');
});

test('16. Regression: duplicate end_call calls produce only one goodbye and one disconnect', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });

  assert.equal(cc.beginGoodbye('first', { allowClosingUtterance: true }), true);
  assert.equal(cc.beginGoodbye('second', { allowClosingUtterance: true }), false);
  assert.equal(cc.onGoodbyePlaybackEnded('first-end'), true);
  assert.equal(cc.onGoodbyePlaybackEnded('second-end'), false);
  assert.equal(disconnects, 1);
});

test('17. Regression: empty and ambiguous transcripts strictly reject end_call without goodbye or disconnect', () => {
  const cc = new CallClosingMachine();
  const shouldAllowEndCall = (raw) => {
    const t = String(raw || '').trim();
    if (!t) return false;
    return classifyClosingIntent(t) === 'end_call';
  };

  assert.equal(shouldAllowEndCall(''), false);
  assert.equal(shouldAllowEndCall('   '), false);
  assert.equal(shouldAllowEndCall('hmm'), false);
  assert.equal(shouldAllowEndCall('okay'), false);
  assert.equal(shouldAllowEndCall('আচ্ছা'), false);
  assert.equal(shouldAllowEndCall('What is the price?'), false);
  assert.equal(shouldAllowEndCall('No, thank you. Goodbye.'), true);
  assert.equal(shouldAllowEndCall('না, আর কিছু জানার নেই।'), true);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(cc.canDisconnect(), false);
});

test('18. Regression: spoken goodbye fallback detects BN/EN goodbyes even without end_call tool call', () => {
  const htmlSrc = fs.readFileSync('docs/index.html', 'utf8');
  assert.ok(htmlSrc.includes('isGoodbyeMessageText'));
  assert.ok(htmlSrc.includes('lastLiveGuestUtterance'));
  assert.ok(htmlSrc.includes('spoken-goodbye-detected'));

  // Exact BN & EN goodbye strings
  assert.equal(isGoodbyeMessageText(GOODBYE_MESSAGE_BN), true);
  assert.equal(isGoodbyeMessageText(GOODBYE_MESSAGE_EN), true);
  assert.equal(isGoodbyeMessageText('ধন্যবাদ স্যার, ভালো থাকবেন। আল্লাহ হাফেজ।'), true);
  assert.equal(isGoodbyeMessageText('Thank you for contacting Albatross Resort. Have a great day. Goodbye!'), true);

  // Ordinary answers must NEVER trigger spoken goodbye fallback
  assert.equal(isGoodbyeMessageText('Our Couple Deluxe Suite is 2500 BDT per night.'), false);
  assert.equal(isGoodbyeMessageText(CLOSING_QUESTION_BN), false);
  assert.equal(isGoodbyeMessageText(CLOSING_QUESTION_EN), false);

  // Expanded natural closing phrases
  assert.equal(classifyClosingIntent('আর লাগবে না'), 'end_call');
  assert.equal(classifyClosingIntent('থাক ধন্যবাদ'), 'end_call');
  assert.equal(classifyClosingIntent('No, nothing'), 'end_call');
  assert.equal(classifyClosingIntent('Thanks, bye'), 'end_call');
  assert.equal(classifyClosingIntent('Ok bye'), 'end_call');
  assert.equal(classifyClosingIntent('ভালো থাকবেন'), 'end_call');
});

test('19. Regression: spoken-goodbye fallback strictly requires guestIntent === end_call and clears stale transcript', () => {
  const htmlSrc = fs.readFileSync('docs/index.html', 'utf8');
  assert.ok(htmlSrc.includes("if (guestIntent === 'end_call')"));
  assert.ok(htmlSrc.includes("if (!liveInBuf) lastLiveGuestUtterance = '';"));
  assert.ok(!htmlSrc.includes("if (guestIntent !== 'continue')"));

  // Mirrors the exact fallback decision in sc.turnComplete
  const runFallback = (cc, turnUserText, lastLiveGuestUtterance, turnOutText) => {
    if (!turnOutText || !isGoodbyeMessageText(turnOutText)) return false;
    if (cc.state !== 'ACTIVE' && cc.state !== 'CLOSING') return false;
    const lastGuest = (turnUserText || lastLiveGuestUtterance || '').trim();
    const guestIntent = lastGuest ? classifyClosingIntent(lastGuest) : 'ambiguous';
    if (guestIntent === 'end_call') {
      return cc.beginGoodbye('spoken-goodbye-detected', { allowClosingUtterance: true });
    }
    return false;
  };

  // Empty transcript + accidental AI goodbye -> NO disconnect
  let disconnects = 0;
  let cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });
  assert.equal(runFallback(cc, '', '', GOODBYE_MESSAGE_EN), false);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(disconnects, 0);

  // Ambiguous transcript ("ধন্যবাদ") + AI goodbye -> NO disconnect
  assert.equal(runFallback(cc, 'ধন্যবাদ', '', GOODBYE_MESSAGE_BN), false);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(disconnects, 0);

  // Stale previous goodbye cleared on new guest turn -> NO disconnect
  let lastUtterance = 'No, thank you. Goodbye.';
  let liveInBuf = '';
  // New guest turn starts
  if (!liveInBuf) lastUtterance = '';
  liveInBuf += 'ধন্যবাদ';
  assert.equal(runFallback(cc, liveInBuf, lastUtterance, GOODBYE_MESSAGE_BN), false);
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(disconnects, 0);

  // Normal conversation -> call remains connected
  assert.equal(runFallback(cc, 'রুমের দাম কত?', '', 'Couple Deluxe Suite is 2500 BDT per night.'), false);
  assert.equal(cc.state, 'ACTIVE');

  // New explicit goodbye -> enters GOODBYE_PLAYING -> disconnects after final audio
  assert.equal(runFallback(cc, 'আর কিছু লাগবে না, আল্লাহ হাফেজ', '', GOODBYE_MESSAGE_BN), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');
  assert.equal(disconnects, 0);

  // Guest interruption cancels pending disconnect
  assert.equal(cc.cancelClosing('guest-interrupted'), true);
  lastUtterance = '';
  assert.equal(cc.state, 'ACTIVE');
  assert.equal(cc.onGoodbyePlaybackEnded('cancelled'), false);
  assert.equal(disconnects, 0);

  // Fresh explicit goodbye completes -> disconnects once
  assert.equal(runFallback(cc, 'No, thank you. Goodbye.', '', GOODBYE_MESSAGE_EN), true);
  assert.equal(cc.onGoodbyePlaybackEnded('goodbye-audio-ended'), true);
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('20. Regression: negated closing phrases return end_call while "but tell me..." stays continue', () => {
  assert.equal(classifyClosingIntent("No, thank you. I don't need anything else. Goodbye."), 'end_call');
  assert.equal(classifyClosingIntent("I don't want anything else, bye."), 'end_call');
  assert.equal(classifyClosingIntent("I don't have any more questions, thank you."), 'end_call');
  assert.equal(classifyClosingIntent('Allah hafiz'), 'end_call');
  assert.equal(classifyClosingIntent('No thanks, but tell me the breakfast time'), 'continue');
  assert.equal(classifyClosingIntent('No thanks, but what is the breakfast time?'), 'continue');
});

test('21. Regression: real live transcript "না, ঠিক আছে।" + exact BN goodbye triggers disconnect', () => {
  let disconnects = 0;
  const cc = new CallClosingMachine({ onDisconnect: () => { disconnects += 1; } });
  cc.enterClosing('assistant-asked-closing');

  assert.equal(classifyClosingIntent('না, ঠিক আছে।'), 'end_call');
  assert.equal(classifyClosingIntent('না, থাক।'), 'end_call');
  assert.equal(classifyClosingIntent('আর কিছু নাই'), 'end_call');
  assert.equal(classifyClosingIntent('এটুকুই'), 'end_call');
  assert.equal(classifyClosingIntent('na, thik ache'), 'end_call');
  assert.equal(classifyClosingIntent("No, I'm fine"), 'end_call');
  assert.equal(classifyClosingIntent('No, all good'), 'end_call');
  assert.equal(classifyClosingIntent('Nothing, thanks'), 'end_call');

  assert.equal(isGoodbyeMessageText(GOODBYE_MESSAGE_BN), true);
  assert.equal(cc.beginGoodbye('spoken-goodbye-detected', { allowClosingUtterance: true }), true);
  assert.equal(cc.state, 'GOODBYE_PLAYING');
  assert.equal(disconnects, 0);
  assert.equal(cc.onGoodbyePlaybackEnded('goodbye-audio-ended'), true);
  assert.equal(disconnects, 1);
  assert.equal(cc.state, 'ENDED');
});

test('22. Closing silence timeout defaults to 15s and fires when guest stays silent in CLOSING', async () => {
  assert.equal(CLOSING_SILENCE_TIMEOUT_MS, 15_000);
  let timedOut = 0;
  const cc = new CallClosingMachine({
    closingTimeoutMs: 25,
    onClosingSilenceTimeout: () => { timedOut += 1; }
  });

  // Must NOT arm while in ACTIVE state
  assert.equal(cc.startClosingSilenceTimer(), false);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(timedOut, 0);

  // Arms in CLOSING state and fires after timeout
  cc.enterClosing('assistant-asked-closing');
  assert.equal(cc.startClosingSilenceTimer(), true);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(timedOut, 1);
});

test('23. Closing silence timeout cancels immediately on guest speech, tool call, cancelClosing, or end', async () => {
  let timedOut = 0;
  const cc = new CallClosingMachine({
    closingTimeoutMs: 25,
    onClosingSilenceTimeout: () => { timedOut += 1; }
  });

  // Guest speaks -> cancels timer
  cc.enterClosing();
  assert.equal(cc.startClosingSilenceTimer(), true);
  cc.setUserSpeaking(true);
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(timedOut, 0);
  cc.setUserSpeaking(false);

  // Tool call starts -> cancels timer
  assert.equal(cc.startClosingSilenceTimer(), true);
  cc.beginToolCall();
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(timedOut, 0);
  cc.endToolCall();

  // Guest continues -> cancelClosing cancels timer
  assert.equal(cc.startClosingSilenceTimer(), true);
  cc.cancelClosing('guest-continued');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(timedOut, 0);

  // Reset / end cancels timer
  cc.enterClosing();
  assert.equal(cc.startClosingSilenceTimer(), true);
  cc.markEnded('manual-end');
  await new Promise((r) => setTimeout(r, 45));
  assert.equal(timedOut, 0);

  // Verify index.html wires the timer
  const htmlSrc = fs.readFileSync('docs/index.html', 'utf8');
  assert.ok(htmlSrc.includes('onClosingSilenceTimeout'));
  assert.ok(htmlSrc.includes('startClosingSilenceTimer'));
});

test('24. isClosingQuestionText matches natural paraphrases and never matches initial greeting', () => {
  assert.equal(isClosingQuestionText('স্যার, আপনার কি আর কিছু জানতে চান?'), true);
  assert.equal(isClosingQuestionText('স্যার, আর কিছু লাগবে?'), true);
  assert.equal(isClosingQuestionText('আর কোনো প্রশ্ন আছে?'), true);
  assert.equal(isClosingQuestionText('Is there anything else I can help you with today?'), true);
  assert.equal(isClosingQuestionText('Any other questions?'), true);

  // Initial greetings MUST NOT trigger CLOSING state
  assert.equal(
    isClosingQuestionText('আসসালামু আলাইকুম! অ্যালবাট্রস রিসোর্টে আপনাকে আন্তরিক স্বাগতম। স্যার, বলুন, আমি আপনাকে কীভাবে সাহায্য করতে পারি?'),
    false
  );
  assert.equal(
    isClosingQuestionText('Assalamu Alaikum. Welcome to Albatross Resort. Sir, how may I help you?'),
    false
  );
});
