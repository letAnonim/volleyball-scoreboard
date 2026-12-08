// Spoken score: browser speech, or recorded clips that do not interrupt music (iPhone).
const $ = id => document.getElementById(id);

// Say the score aloud on this device (Web Speech API). Off by default, remembered in this browser.
const speech = 'speechSynthesis' in window ? window.speechSynthesis : null;
const LANG = 'uk-UA';
let voiceOn = false, unlocked = false, spokenScore = null, spokenSet = null, curScore = null, curSet = null;
let voice = null, voiceUk = false, voicesReady = false;
const live = new Set(); // keep utterances referenced until they end, or some browsers drop them mid-way
try { voiceOn = localStorage.getItem('vb-voice') === '1'; } catch (e) {}

function note(text) { const n = $('vnote'); n.textContent = text || ''; n.hidden = !text; }
let voiceChoice = '', rate = 1;
try { voiceChoice = localStorage.getItem('vb-voice-name') || ''; rate = parseFloat(localStorage.getItem('vb-voice-rate')) || 1; } catch (e) {}
const norm = v => (v.lang || '').replace('_', '-').toLowerCase();
function pickVoice() {
  const all = speech.getVoices();
  if (!all.length) return;
  voicesReady = true;
  voice = (voiceChoice && all.find(v => v.voiceURI === voiceChoice && norm(v).startsWith('uk')))
    || all.find(v => norm(v) === 'uk-ua') || all.find(v => norm(v).startsWith('uk'))
    || all.find(v => v.default) || all[0];
  voiceUk = norm(voice).startsWith('uk');
  fillVoices(all);
  paintVoice();
}
// Voice list: Ukrainian voices first, then the rest grouped by language
function fillVoices(all) {
  const sel = $('vpick');
  const uk = all.filter(v => norm(v).startsWith('uk'));
  sel.textContent = '';
  const group = (label, list) => {
    if (!list.length) return;
    const g = document.createElement('optgroup');
    g.label = label;
    for (const v of list) {
      const o = document.createElement('option');
      o.value = v.voiceURI;
      o.textContent = v.name + ' (' + v.lang + ')' + (v.localService ? '' : ' · онлайн');
      g.appendChild(o);
    }
    sel.appendChild(g);
  };
  group('Українські голоси', uk);
  if (voiceUk) sel.value = voice.voiceURI;
  sel.dataset.count = uk.length;
}
// Without a Ukrainian voice a foreign voice mangles Ukrainian words: read only the numbers then
function forVoice(text) {
  if (voiceUk || !voice) return text;
  return text.replace(/[^\d,.]+/g, ' ').replace(/(\s*[.,]\s*)+(?=[.,])/g, '').replace(/^[\s.,]+/, '').trim();
}
// "Don't interrupt music": iPhone's built-in speech pauses Music/Spotify and they don't come back.
// Instead play short recorded clips (voice/*.m4a) through Web Audio with the page's audio session
// set to "ambient", which mixes with other apps' audio instead of taking over (Safari 16.4+).
// Ambient sound follows the iPhone's silent switch, like a game's sound effects.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const AC = window.AudioContext || window.webkitAudioContext;
let mix = false;
try { const m = localStorage.getItem('vb-mix'); mix = AC ? (m === null ? IOS : m === '1') : false; } catch (e) { mix = IOS && !!AC; }
// A web page cannot lower ("duck") other apps' music on iPhone: WebKit gives every page audio
// session type ("transient" included) a category without AVAudioSession's duck-others option,
// and the types that are not mixable stop the music instead. So the voice is made louder
// itself: a soft saturation raises its average level by about 6 dB at the same peak.
let loud = true;
try { loud = localStorage.getItem('vb-loud') !== '0'; } catch (e) {}
const DRIVE = 3;
const LEAD = 0.4; // seconds of near-silence before the first word: the audio output wakes up during it instead of eating the first syllable
function session(type) { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch (e) {} }
const mixType = () => 'ambient';
if (mix) session(mixType());
let ctx = null, clips = null, clipsLoading = null, playing = [], clipSeq = 0;
const CLIP_NAMES = ['rahunok', 'set', 'sety', 'match', 'test'];
for (let i = 0; i <= 40; i++) CLIP_NAMES.push(String(i));
// Cut the silence the recordings start and end with, so numbers follow each other closely
function trim(buf) {
  const d = buf.getChannelData(0), th = 0.01, pad = Math.floor(buf.sampleRate * 0.02);
  let a = 0, b = d.length - 1;
  while (a < b && Math.abs(d[a]) < th) a++;
  while (b > a && Math.abs(d[b]) < th) b--;
  a = Math.max(0, a - pad); b = Math.min(d.length, b + pad);
  if (b - a < 10) return buf;
  // and make every clip as loud as it can be without distorting, so it stands out over music
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) { const x = buf.getChannelData(c); for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(x[i])); }
  const k = peak > 0 ? 0.97 / peak : 1;
  const out = ctx.createBuffer(buf.numberOfChannels, b - a, buf.sampleRate);
  const hot = ctx.createBuffer(buf.numberOfChannels, b - a, buf.sampleRate), norm = 0.97 / Math.tanh(DRIVE * 0.97);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const o = out.getChannelData(c), h = hot.getChannelData(c);
    o.set(buf.getChannelData(c).subarray(a, b));
    for (let i = 0; i < o.length; i++) { o[i] *= k; h[i] = Math.tanh(DRIVE * o[i]) * norm; }
  }
  return {plain: out, loud: hot};
}
function decode(ab) { return new Promise((ok, no) => { const p = ctx.decodeAudioData(ab, ok, no); if (p && p.catch) p.catch(no); }); }
function loadClips() {
  if (!clipsLoading) clipsLoading = Promise.all(CLIP_NAMES.map(n =>
    fetch('voice/' + n + '.m4a').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
      .then(decode).then(b => [n, trim(b)])
  )).then(list => { clips = Object.fromEntries(list); return clips; })
    .catch(e => { clipsLoading = null; throw e; });
  return clipsLoading;
}
// Must run inside a tap the first time: that is what lets the page make sound
function audioCtx() {
  session(mixType());
  if (!ctx) {
    ctx = new AC();
    const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); // a silent blip unlocks sound on older iPhones
    s.buffer = b; s.connect(ctx.destination); s.start(0);
  }
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  return ctx;
}
function stopClips() {
  clipSeq++;
  for (const s of playing) { try { s.stop(); } catch (e) {} }
  playing = [];
}
// "Сет 3. сети 2, 0. 14, 12" -> clips set 3 sety 2 0 14 12, with short pauses at commas and full stops
function toClips(text) {
  const out = [];
  const re = /(матч завершено|перевірка звуку|рахунок|сети|сет|\d+|[.,])/gi;
  let m;
  while ((m = re.exec(text.toLowerCase()))) {
    const t = m[1];
    if (t === '.') out.push(0.25);
    else if (t === ',') out.push(0.08);
    else if (/^\d+$/.test(t)) { if (+t <= 40) out.push(String(+t)); else for (const d of t) out.push(d); }
    else out.push({'матч завершено': 'match', 'перевірка звуку': 'test', 'рахунок': 'rahunok', 'сети': 'sety', 'сет': 'set'}[t]);
  }
  return out;
}
function sayClips(text) {
  audioCtx();
  stopClips(); // a newer score replaces one that is still being read
  const seq = clipSeq;
  loadClips().then(() => {
    if (seq !== clipSeq) return;
    if (ctx.state !== 'running') ctx.resume().catch(() => {});
    // Faint noise (far below hearing) for LEAD seconds first; silence alone may not wake the output
    const now = ctx.currentTime + 0.02;
    const n = Math.floor(ctx.sampleRate * (LEAD + 0.1)), wake = ctx.createBuffer(1, n, ctx.sampleRate), w = wake.getChannelData(0);
    for (let i = 0; i < n; i++) w[i] = (Math.random() * 2 - 1) * 0.0004;
    const ws = ctx.createBufferSource();
    ws.buffer = wake; ws.connect(ctx.destination); ws.start(now); playing.push(ws);
    let t = now + LEAD;
    for (const c of toClips(text)) {
      if (typeof c === 'number') { t += c / rate; continue; }
      const buf = clips[c] && clips[c][loud ? 'loud' : 'plain'];
      if (!buf) continue;
      const s = ctx.createBufferSource();
      s.buffer = buf; s.playbackRate.value = rate; s.connect(ctx.destination);
      s.onended = () => { playing = playing.filter(x => x !== s); };
      s.start(t); playing.push(s);
      t += buf.duration / rate + 0.03;
    }
    setTimeout(() => {
      if (seq === clipSeq && ctx.state !== 'running') {
        $('vnote').dataset.kind = 'err';
        note('Звук не почався: торкніться «Перевірити звук».');
      }
    }, 1500);
  }, () => {
    $('vnote').dataset.kind = 'err';
    note('Не вдалося завантажити записи голосу. Перевірте інтернет і натисніть «Перевірити звук».');
  });
}
function say(text) {
  if (!text) return;
  if (mix) { if (speech) speech.cancel(); sayClips(text); }
  else { stopClips(); sayTTS(text); }
}
let speakTimer = 0;
function sayTTS(text) {
  if (!speech || !text) return;
  if (!voicesReady) pickVoice();
  text = forVoice(text);
  if (!text) return;
  const busy = speech.speaking || speech.pending;
  if (busy) speech.cancel(); // a newer score replaces one that is still being read
  clearTimeout(speakTimer);
  // Chrome and Safari drop an utterance queued in the same tick as cancel(): give it a moment.
  // Otherwise speak right away, still inside the tap, which iPhone needs to allow sound.
  const go = () => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = LANG;
    u.rate = rate; u.volume = 1;
    let started = false;
    u.onstart = () => { started = true; if ($('vnote').dataset.kind === 'err') { $('vnote').dataset.kind = ''; paintVoice(); } };
    const done = e => {
      live.delete(u);
      if (e && e.type === 'error' && e.error !== 'interrupted' && e.error !== 'canceled') {
        $('vnote').dataset.kind = 'err';
        note(e.error === 'not-allowed' ? 'Браузер заблокував звук: торкніться кнопки «Перевірити звук».'
          : 'Не вдалося озвучити (' + e.error + ').');
      }
    };
    u.onend = done; u.onerror = done;
    live.add(u);
    speech.resume(); // Chrome can be left paused after the tab was in the background
    speech.speak(u);
    setTimeout(() => {
      if (!started && live.has(u)) {
        $('vnote').dataset.kind = 'err';
        note(/Android|iPhone|iPad/.test(navigator.userAgent) ? 'Звук не почався. Перевірте гучність і беззвучний режим телефона, потім натисніть «Перевірити звук».' : 'Звук не почався: мовлення в браузері зависло. Повністю закрийте браузер (на Mac Cmd+Q), відкрийте знову і натисніть «Перевірити звук».');
      }
    }, 2500);
  };
  if (busy) speakTimer = setTimeout(go, 150); else go();
}
// Browsers (iPhone/iPad, Chrome) only allow speech after a tap on the page: speak inside that tap.
// (A blank "unlock" utterance hangs the speech queue in Chrome on Mac, so say something real.)
function unlock() {
  if (unlocked || !speech) return;
  unlocked = true;
  speech.resume();
  hello();
}
function paintVoice() {
  const b = $('voice');
  b.setAttribute('aria-pressed', voiceOn);
  b.textContent = voiceOn ? (unlocked ? '🔊 Озвучування увімкнено' : '🔊 Торкніться, щоб чути рахунок') : '🔈 Озвучувати рахунок';
  $('vtest').hidden = !voiceOn;
  $('mix').hidden = !voiceOn || !AC;
  $('mix').setAttribute('aria-pressed', mix);
  $('loud').hidden = !voiceOn || !AC || !mix;
  $('loud').setAttribute('aria-pressed', loud);
  $('vpick').hidden = !voiceOn || mix || !voicesReady || !(+$('vpick').dataset.count > 1); // a choice only when there are several Ukrainian voices
  $('vrate').hidden = !voiceOn;
  if ($('vnote').dataset.kind === 'err') return;
  $('vnote').dataset.kind = 'info';
  if (voiceOn && mix) note(IOS ? 'Музика не зупиняється: голос звучить поверх неї (стишити музику сайт на iPhone не може, тож голос зроблено гучнішим). Якщо на iPhone увімкнено беззвучний режим, голосу не буде чути.' : '');
  else if (voiceOn && voicesReady && !voiceUk) note('Українського голосу на цьому пристрої немає, тому читаю лише цифри (' + voice.name + ').');
  else if (voiceOn && voicesReady === false && unlocked) note('Голоси ще завантажуються…');
  else note('');
}
function announce() {
  if (!voiceOn || curScore === null) return;
  let text = '';
  if (curScore !== spokenScore) text = curScore;
  if (curSet && curSet !== spokenSet && spokenSet !== null) {
    // "Сет 3 · сети 2:0" -> "Сет 3. сети 2, 0" (a colon could be read as a clock time)
    text = curSet.replace(/ · /g, '. ').replace(/(\d+):(\d+)/g, '$1, $2');
    if (curScore !== '0, 0') text += '. ' + curScore;
  }
  spokenScore = curScore; spokenSet = curSet;
  if (text) say(text);
}
function hello() { say(curScore ? 'Рахунок ' + curScore : 'Перевірка звуку. 1, 2, 3.'); }
if (speech) {
  $('voice').hidden = false;
  pickVoice(); // Safari has the list now; Chrome fills it in later and fires voiceschanged
  if (speech.addEventListener) speech.addEventListener('voiceschanged', pickVoice);
  else speech.onvoiceschanged = pickVoice;
  let tries = 0;
  const poll = setInterval(() => { if (voicesReady || ++tries > 20) { clearInterval(poll); if (!voicesReady) paintVoice(); } else pickVoice(); }, 250);
  let tapUnlocked = false;
  $('voice').addEventListener('click', () => {
    if (tapUnlocked) { // this tap only let a left-on voice start: keep it on
      tapUnlocked = false;
      paintVoice();
      return;
    }
    voiceOn = !voiceOn;
    try { localStorage.setItem('vb-voice', voiceOn ? '1' : '0'); } catch (e) {}
    $('vnote').dataset.kind = '';
    paintVoice();
    if (voiceOn) { spokenScore = curScore; spokenSet = curSet; if (unlocked) hello(); else unlock(); paintVoice(); }
    else { speech.cancel(); live.clear(); stopClips(); }
  });
  $('vrate').value = String(rate);
  if ($('vrate').value !== String(rate)) $('vrate').value = '1';
  $('vpick').addEventListener('change', e => {
    voiceChoice = e.target.value;
    try { localStorage.setItem('vb-voice-name', voiceChoice); } catch (err) {}
    $('vnote').dataset.kind = '';
    pickVoice();
    unlocked = true; hello();
  });
  $('vrate').addEventListener('change', e => {
    rate = parseFloat(e.target.value) || 1;
    try { localStorage.setItem('vb-voice-rate', String(rate)); } catch (err) {}
    unlocked = true; hello();
  });
  $('mix').addEventListener('click', () => {
    mix = !mix;
    try { localStorage.setItem('vb-mix', mix ? '1' : '0'); } catch (e) {}
    if (!mix) { stopClips(); session('auto'); if (ctx) ctx.suspend().catch(() => {}); }
    $('vnote').dataset.kind = '';
    unlocked = true; paintVoice(); hello();
  });
  $('loud').addEventListener('click', () => {
    loud = !loud;
    try { localStorage.setItem('vb-loud', loud ? '1' : '0'); localStorage.removeItem('vb-duck'); } catch (e) {}
    $('vnote').dataset.kind = '';
    unlocked = true; paintVoice(); hello();
  });
  $('vtest').addEventListener('click', () => { unlocked = true; $('vnote').dataset.kind = ''; paintVoice(); hello(); });
  // If it was left on, the first tap anywhere on the page lets the browser speak
  const firstTap = () => { if (voiceOn && !unlocked) { unlock(); tapUnlocked = true; paintVoice(); setTimeout(() => { tapUnlocked = false; }, 1000); } };
  document.addEventListener('pointerdown', firstTap, {once: true, capture: true});
  document.addEventListener('keydown', firstTap, {once: true, capture: true});
  paintVoice();
} else {
  $('vnote').hidden = false;
  note('Цей браузер не вміє озвучувати текст.');
}

// Called for every score message. asked = "Say score" pressed on the watch,
// fresh = a live message (not the one fetched when the page opened).
export function onScore(score, set, asked, fresh) {
  curScore = score; curSet = set;
  if (spokenScore === null) { spokenScore = curScore; spokenSet = curSet; } // don't read out the score already there when the page opens
  else if (asked && voiceOn && fresh) { spokenScore = curScore; spokenSet = curSet; say('Рахунок ' + curScore); }
  else announce();
}
