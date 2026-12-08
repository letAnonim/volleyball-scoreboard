import {clean, fromUrl, topicOf} from './room.js';

const $ = id => document.getElementById(id);

// Team names are remembered in this browser only
for (const id of ['nUs', 'nThem']) {
  try { const v = localStorage.getItem('vb-' + id); if (v) $(id).value = v; } catch (e) {}
  $(id).addEventListener('input', () => { try { localStorage.setItem('vb-' + id, $(id).value.trim()); } catch (e) {} });
  $(id).addEventListener('keydown', e => { if (e.key === 'Enter') e.target.blur(); });
}

// Light theme by default; the button switches to dark and back, remembered in this browser
function paintTheme() {
  const dark = document.documentElement.dataset.theme === 'dark';
  $('theme').textContent = dark ? '☀️ Світла тема' : '🌙 Темна тема';
  document.querySelector('meta[name=theme-color]').content = dark ? '#0d0f14' : '#f2f3f6';
}
$('theme').addEventListener('click', () => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  if (dark) document.documentElement.dataset.theme = 'dark'; else delete document.documentElement.dataset.theme;
  try { localStorage.setItem('vb-theme', dark ? 'dark' : 'light'); } catch (e) {}
  paintTheme();
});
paintTheme();

// iPhone has no fullscreen API for pages (iPad only the webkit one): hide the button where it can't work
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const fsReq = document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen;
if (!fsReq) $('fs').hidden = true;
$('fs').addEventListener('click', () => {
  try {
    if (fsEl()) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else fsReq.call(document.documentElement);
  } catch (e) {}
});

const room = fromUrl();
if (room) start(room);
else askRoom();

// No room in the link: ask for the code shown on the watch
function askRoom() {
  document.body.classList.add('noroom');
  $('room').hidden = false;
  const input = $('rcode');
  $('rform').addEventListener('submit', e => {
    e.preventDefault();
    const code = clean(input.value);
    if (code.length !== 4) {
      $('rerr').textContent = 'Введіть 4 символи з годинника.';
      input.focus();
      return;
    }
    const u = new URL(location.href);
    u.search = '?r=' + code;
    location.href = u.href;
  });
  input.addEventListener('input', () => { input.value = clean(input.value); $('rerr').textContent = ''; });
  input.focus();
}

async function start({code, topic}) {
  $('room').hidden = true;
  $('board').hidden = false;
  if (code) {
    $('rchip').textContent = 'Кімната ' + code;
    $('rchip').hidden = false;
    $('rchip').addEventListener('click', () => { location.href = location.pathname; });
  }
  const BASE = 'https://ntfy.sh/' + encodeURIComponent(topic);
  const voice = await import('./voice.js'); // loaded after the board is up: the first paint doesn't wait for it
  let lastId = null, es = null;

  // Team color names sent by the watch -> display name and color
  const TEAM = {
    GREEN: ['Зелені', '#2ecc71'], ORANGE: ['Помаранчеві', '#ff7a1a'], BLUE: ['Сині', '#3399ff'],
    RED: ['Червоні', '#ff4444'], YELLOW: ['Жовті', '#ffd23f'], WHITE: ['Білі', '#ffffff'],
    PINK: ['Рожеві', '#ff77cc'], PURPLE: ['Фіолетові', '#aa77ff']
  };
  function teams(a, b) {
    for (const [id, key, name] of [['nUs', a, 'vb-nUs'], ['nThem', b, 'vb-nThem']]) {
      const t = TEAM[key];
      const side = $(id).closest('.side');
      if (t) side.style.setProperty('--c', t[1]);
      let saved = null;
      try { saved = localStorage.getItem(name); } catch (e) {}
      if (!saved && t && document.activeElement !== $(id)) $(id).value = t[0];
    }
  }

  function setPts(el, v) {
    if (el.textContent === v) return;
    el.textContent = v;
    el.classList.add('bump');
    setTimeout(() => el.classList.remove('bump'), 250);
  }

  function show(m, fresh = true) {
    if (!m || m.event !== 'message' || m.id === lastId) return;
    lastId = m.id;
    // "GREEN 14 : 12 ORANGE ·GREEN" (names are the team color names; older versions sent Ukrainian words)
    const r = /^(\S+) (\d+) : (\d+) (\S+?)(?: ·(\S+))?$/.exec(m.message || '');
    if (!r) return;
    teams(r[1], r[4]);
    setPts($('pUs'), r[2]);
    setPts($('pThem'), r[3]);
    $('sUs').classList.toggle('on', r[5] === r[1]);
    $('sThem').classList.toggle('on', r[5] === r[4]);
    $('set').textContent = m.title || '';
    // The serving team's points are said first: 4-3 with the serve going to the 3 side is read "3, 4"
    const score = r[5] === r[4] ? r[3] + ', ' + r[2] : r[2] + ', ' + r[3]; // a comma reads as a short pause
    const asked = Array.isArray(m.tags) && m.tags.includes('say'); // "Say score" in the watch menu
    voice.onScore(score, m.title || '', asked, fresh);
    const t = new Date(m.time * 1000);
    $('stext').textContent = 'Наживо · оновлено ' + t.toLocaleTimeString('uk-UA', {hour: '2-digit', minute: '2-digit', second: '2-digit'});
  }

  function online(on) {
    $('dot').classList.toggle('on', on);
    if (!on) $('stext').textContent = 'Немає зʼєднання, перепідключаюсь…';
  }

  async function latest() {
    try {
      const res = await fetch(BASE + '/json?poll=1&since=12h');
      const lines = (await res.text()).trim().split('\n').filter(Boolean);
      if (lines.length) show(JSON.parse(lines[lines.length - 1]), false); // an old request to speak is not repeated
    } catch (e) {}
  }

  function connect() {
    if (es) es.close();
    es = new EventSource(BASE + '/sse');
    es.onopen = () => { online(true); latest(); };
    es.onmessage = e => { try { show(JSON.parse(e.data)); } catch (err) {} };
    es.onerror = () => online(false);
  }

  latest();
  connect();
}
