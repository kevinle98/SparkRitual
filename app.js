'use strict';

const API = 'https://api.scryfall.com';
const DECKS_KEY = 'sparkritual.decks.v2';
const LEGACY_KEY = 'sparkritual.deck.v1';
const PATH_MODE = location.protocol !== 'file:';
const APP_URL = PATH_MODE ? new URL('.', document.baseURI).href : location.href.split(/[?#]/)[0];
const BASE_PATH = new URL(APP_URL).pathname;
const hrefFor = path => PATH_MODE ? APP_URL + path : `${APP_URL}#/${path}`;
const APP_TITLE = 'SparkRitual - Commander Deck Builder';
const setTabTitle = text => { document.title = text ? `${text} - SparkRitual` : APP_TITLE; };
const PAGE_TITLES = { account: 'Account Settings', login: 'Log in', welcome: '', about: 'About', terms: 'Terms of Service', privacy: 'Privacy Policy' };
const phoneQuery = matchMedia('(max-width: 700px)');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch {  } },
};
const session = {
  set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch {  } },
  take(k) { try { const v = sessionStorage.getItem(k); sessionStorage.removeItem(k); return v; } catch { return null; } },
};

try {
  for (const k of Object.keys(localStorage)) {
    if (!k.startsWith('deckbench.')) continue;
    const nk = 'sparkritual.' + k.slice('deckbench.'.length);
    if (localStorage.getItem(nk) === null) localStorage.setItem(nk, localStorage.getItem(k));
    localStorage.removeItem(k);
  }
} catch {  }
const BASICS = new Set(['Plains', 'Island', 'Swamp', 'Mountain', 'Forest', 'Wastes',
  'Snow-Covered Plains', 'Snow-Covered Island', 'Snow-Covered Swamp', 'Snow-Covered Mountain', 'Snow-Covered Forest']);
const TYPE_ORDER = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'];
const TYPE_PRIORITY = ['Land', 'Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment'];
const COLOR_ORDER = ['Colorless', 'White', 'Blue', 'Black', 'Red', 'Green', 'Multicolor', 'Land'];
const COLOR_NAMES = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green' };
const WUBRG = 'WUBRG';

const state = {
  id: null,
  name: 'Untitled Deck',
  description: '',
  visibility: 'private',
  commanders: [],
  cards: {},
  sort: 'type',
  bracket: undefined,
};
const cache = new Map();
const search = { url: null, token: 0, text: '', list: [] };

const $ = id => document.getElementById(id);
const bodyIs = cls => document.body.classList.contains(cls);
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ESC_MAP[c]);
const cap = s => s ? s[0].toUpperCase() + s.slice(1) : '';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const signedIn = () => !!(Cloud.enabled && Cloud.user);
const canSignIn = () => Cloud.enabled && !Cloud.user;

const imgDone = img => img.complete ? Promise.resolve() : new Promise(res => {
  img.addEventListener('load', res, { once: true });
  img.addEventListener('error', res, { once: true });
});
const loadUrl = src => { const img = new Image(); img.src = src; return imgDone(img); };
const withTimeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(res, ms))]);

const BACKDROP_KEY = 'sparkritual.backdrop';
const safeUrl = u => /^https:\/\/[^"'\\\s()]+$/.test(u) ? u : '';
const artCrop = c => safeUrl((c?.faces?.[0]?.image || '').replace('/normal/', '/art_crop/'));
const backdrop = { wanted: [], shown: null, timer: 0, front: 0, tok: 0 };
try { backdrop.wanted = (JSON.parse(store.get(BACKDROP_KEY)) || []).map(safeUrl).filter(Boolean).slice(0, 1); } catch {  }

function paintBackdrop() {
  const urls = backdrop.wanted, key = urls.join(' ');
  if (key === backdrop.shown) return;
  backdrop.shown = key;
  const tok = ++backdrop.tok;
  tintStage(urls[0], tok);
  const swap = () => {
    if (tok !== backdrop.tok) return;
    backdrop.front ^= 1;
    for (const id of ['cmdBackdrop', 'cmdFade']) {
      const layers = $(id).children;
      layers[backdrop.front].replaceChildren(...urls.map(u => {
        const art = document.createElement('div');
        art.style.backgroundImage = `url("${u}")`;
        return art;
      }));
      layers[backdrop.front].classList.add('on');
      layers[backdrop.front ^ 1].classList.remove('on');
    }
  };
  Promise.all(urls.map(loadUrl)).then(swap);
}

const tintCache = new Map();
function tintStage(url, tok) {
  const set = c => {
    if (tok !== backdrop.tok) return;
    const s = document.documentElement.style;
    for (const k of ['tint', 'wash', 'bar']) {
      if (c?.[k]) s.setProperty('--art-' + k, c[k]); else s.removeProperty('--art-' + k);
    }
  };
  if (!url) return set(null);
  if (tintCache.has(url)) return set(tintCache.get(url));
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => { const c = artTint(img); tintCache.set(url, c); set(c); };
  img.onerror = () => set(null);
  img.src = url;
}
const WASH_LUMA = .26, WASH_MIN = .33, WASH_MAX = .75;
function artTint(img) {
  const n = 24, cv = document.createElement('canvas');
  cv.width = cv.height = n;
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, n, n);
  let px;
  try { px = ctx.getImageData(0, 0, n, n).data; } catch { return null; }
  let r = 0, g = 0, b = 0, w = 0, luma = 0;
  for (let i = 0; i < px.length; i += 4) {
    const wt = Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) + 16;
    r += px[i] * wt; g += px[i + 1] * wt; b += px[i + 2] * wt; w += wt;
    luma += (.299 * px[i] + .587 * px[i + 1] + .114 * px[i + 2]) / 255;
  }
  luma /= px.length / 4;
  const wash = Math.max(WASH_MIN, Math.min(WASH_MAX, 1 - WASH_LUMA / Math.max(luma, .01)));
  const pct = v => Math.round(v * 100) + '%';
  const [h, s, l] = toHsl(r / w, g / w, b / w);
  return {
    tint: `hsl(${Math.round(h)} ${pct(Math.min(s, .5))} ${pct(Math.max(.1, Math.min(l * .6, .2)))})`,
    wash: wash.toFixed(2),
    bar: artBar(px),
  };
}
const BAR_MIN_CHROMA = 28, BAR_MIN_SHARE = .06, BAR_BINS = 12;
function artBar(px) {
  const weight = new Array(BAR_BINS).fill(0), x = new Array(BAR_BINS).fill(0), y = new Array(BAR_BINS).fill(0), sat = new Array(BAR_BINS).fill(0);
  let colourful = 0;
  for (let i = 0; i < px.length; i += 4) {
    const max = Math.max(px[i], px[i + 1], px[i + 2]), chroma = max - Math.min(px[i], px[i + 1], px[i + 2]);
    if (chroma < BAR_MIN_CHROMA) continue;
    colourful++;
    const [h] = toHsl(px[i], px[i + 1], px[i + 2]), k = Math.floor(h / (360 / BAR_BINS)) % BAR_BINS, a = h * Math.PI / 180;
    const wt = chroma * chroma;
    weight[k] += wt; x[k] += Math.cos(a) * wt; y[k] += Math.sin(a) * wt; sat[k] += (chroma / max) * wt;
  }
  if (colourful < BAR_MIN_SHARE * px.length / 4) return null;
  const around = k => weight[k] + (weight[(k + 1) % BAR_BINS] + weight[(k + BAR_BINS - 1) % BAR_BINS]) / 2;
  let best = 0;
  for (let k = 1; k < BAR_BINS; k++) if (around(k) > around(best)) best = k;
  const h = (Math.atan2(y[best], x[best]) * 180 / Math.PI + 360) % 360, s = sat[best] / weight[best];
  return `hsl(${Math.round(h)} ${Math.round(Math.max(45, Math.min(s * 90, 75)))}% 60%)`;
}
function toHsl(r, g, b) {
  [r, g, b] = [r / 255, g / 255, b / 255];
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2;
  if (!d) return [0, 0, l];
  return [60 * (max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4), d / (1 - Math.abs(2 * l - 1)), l];
}

function setBackdrop(commanders) {
  const urls = (commanders || []).map(artCrop).filter(Boolean).slice(0, 1);
  backdrop.wanted = urls;
  if (urls.length) store.set(BACKDROP_KEY, JSON.stringify(urls));
  clearTimeout(backdrop.timer);
  backdrop.timer = setTimeout(paintBackdrop, 200);
}
const spinnerHtml = (label = 'Loading...') => `<div class="spinner" role="status"><svg viewBox="-232 -232 464 464" aria-hidden="true"><g><circle cx="0" cy="-136" r="94" fill="#AE76D4"/><circle cx="-117.8" cy="68" r="94" fill="#906DBD"/><circle cx="117.8" cy="68" r="94" fill="#62488F"/></g></svg><span>${esc(label)}</span></div>`;

const LOADING_LINES = ['Floating 3 mana...', 'Holding priority...', 'Untapping lands...', 'In response...',
  'Declaring attacks...', 'Declaring blocks...', 'Drawing for turn...', 'Saccing a token...',
  'Moving through phases...', 'Paying the 1...', 'Fetching a land...'];
let loadingTok = 0, bootDone = false, lineTimer = 0;
const LINE_MS = 2000;
function nextLoadingLine() {
  const text = $('loading').querySelector('.loading-text');
  const others = LOADING_LINES.filter(l => l !== text.textContent);
  text.textContent = others[Math.floor(Math.random() * others.length)];
}
function rotateLoadingLines() {
  clearInterval(lineTimer);
  lineTimer = setInterval(nextLoadingLine, LINE_MS);
}
function showLoading() {
  const el = $('loading');
  loadingTok++;
  nextLoadingLine();
  rotateLoadingLines();
  el.classList.remove('out');
  el.hidden = false;
}
function hideLoading() {
  const el = $('loading');
  if (el.hidden) return;
  const tok = ++loadingTok;
  el.classList.add('out');
  setTimeout(() => { if (tok === loadingTok) { el.hidden = true; el.classList.remove('out'); clearInterval(lineTimer); } }, 300);
}
rotateLoadingLines();
const coverReady = () => { const img = $('carousel').querySelector('.slide.sel img.cover'); return withTimeout(img ? imgDone(img) : null, 3000); };
function finishBoot() {
  if (bootDone) return;
  bootDone = true;
  if (!viewing && bodyIs('home')) coverReady().then(hideLoading);
}

const DECK_REVEAL_MAX_MS = 6000;
let revealTok = 0;
function builderImagesReady() {
  const pending = [...$('builder').querySelectorAll('img')].filter(img =>
    !img.complete && img.offsetParent !== null && (img.loading !== 'lazy' || img.getBoundingClientRect().top < innerHeight * 1.5));
  return withTimeout(Promise.all(pending.map(imgDone)), DECK_REVEAL_MAX_MS);
}
function revealDeck() {
  const tok = ++revealTok;
  setTimeout(() => builderImagesReady().then(() => {
    if (tok === revealTok && !bodyIs('home')) hideLoading();
  }), 0);
}
setTimeout(finishBoot, 8000);
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const maxCopies = memo(c => {
  if (BASICS.has(c.name) || /any number of cards named/i.test(c.oracle_text)) return Infinity;
  const m = /up to (\w+) cards named/i.exec(c.oracle_text);
  return m ? (NUM_WORDS[m[1].toLowerCase()] || parseInt(m[1], 10) || 1) : 1;
});
const ownedCounts = () => {
  const m = new Map();
  state.commanders.forEach(c => m.set(c.name, (m.get(c.name) || 0) + 1));
  Object.values(state.cards).forEach(({ card, qty }) => m.set(card.name, (m.get(card.name) || 0) + qty));
  return m;
};
const canAdd = (c, counts = ownedCounts()) => (counts.get(c.name) || 0) < maxCopies(c);
const nameClause = t => t ? ` name:${/\s/.test(t) ? JSON.stringify(t) : t}` : '';

function setMsg(el, text, bad) {
  if (typeof el === 'string') el = $(el);
  el.textContent = text;
  el.classList.toggle('err', !!bad);
}

const debounce = (fn, ms) => {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.cancel = () => clearTimeout(t);
  return d;
};

const totalCards = () => state.commanders.length + Object.values(state.cards).reduce((n, e) => n + e.qty, 0);

function refreshDeck(research) {
  persist(); renderDeck();
  if (research) runSearch(); else renderResultStates();
}

function addCard(card) {
  if (!state.commanders.length || !inIdentity(card)) return null;
  let e = Object.values(state.cards).find(x => x.card.name === card.name);
  if (e) { if (!canAdd(card)) return null; e.qty++; }
  else e = state.cards[card.id] = { card, qty: 1 };
  refreshDeck();
  return e;
}

function changeQty(id, d) {
  const e = state.cards[id];
  if (!e || (d > 0 && !canAdd(e.card))) return;
  e.qty += d;
  if (e.qty <= 0) delete state.cards[id];
  refreshDeck();
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const deckItem = id => $('deckList').querySelector(`[data-id="${CSS.escape(id)}"]`);

function popItem(el) {
  if (!el || reducedMotion.matches) return;
  el.classList.remove('pop');
  void el.offsetWidth;
  el.classList.add('pop');
  el.addEventListener('animationend', () => el.classList.remove('pop'), { once: true });
}

const FLY_MS = 480;
function flyToDeck(card, from, id) {
  let target = deckItem(id);
  if (!target) return;
  target.scrollIntoView({ block: 'nearest' });
  if (reducedMotion.matches || !from?.width) return popItem(target);
  const to = target.getBoundingClientRect();
  const w = 64, h = w * 680 / 488;
  const x0 = from.left + 10, y0 = from.top + from.height / 2 - h / 2;
  const x1 = target.classList.contains('row') ? to.left + 24 - w / 2 : to.left + to.width / 2 - w / 2;
  const y1 = to.top + to.height / 2 - h / 2;
  const fly = document.createElement('div');
  fly.className = 'flyer';
  fly.style.backgroundImage = `url("${safeUrl(card.faces[0].image || card.faces[0].small)}")`;
  document.body.append(fly);
  const land = once(() => {
    fly.remove();
    popItem(deckItem(id));
  });
  fly.animate([
    { transform: `translate(${x0}px, ${y0}px) scale(.9) rotate(-8deg)`, opacity: 0 },
    { transform: `translate(${x0}px, ${y0 - 18}px) scale(1.05) rotate(-4deg)`, opacity: 1, offset: .2 },
    { transform: `translate(${x1}px, ${y1}px) scale(.35) rotate(0deg)`, opacity: .4 },
  ], { duration: FLY_MS, easing: 'cubic-bezier(.45, 0, .2, 1)' }).finished.then(land, land);
  setTimeout(land, FLY_MS + 200);
}
const once = fn => { let done = false; return () => { if (!done) { done = true; fn(); } }; };

const REMOVE_MS = 340;
function removeCard(id) {
  const commit = once(() => { if (state.cards[id]) changeQty(id, -state.cards[id].qty); });
  const el = deckItem(id);
  if (el?.dataset.removing) return;
  if (!el || reducedMotion.matches) return commit();
  el.dataset.removing = '1';
  el.style.pointerEvents = 'none';
  const anim = el.classList.contains('row')
    ? (el.style.overflow = 'hidden', el.animate([
        { opacity: 1, transform: 'none', height: `${el.offsetHeight}px` },
        { opacity: 0, transform: 'translateX(-14px)', height: `${el.offsetHeight}px`, offset: .45 },
        { opacity: 0, transform: 'translateX(-14px)', height: '0px', paddingTop: '0px', paddingBottom: '0px' },
      ], { duration: REMOVE_MS, easing: 'ease-in-out', fill: 'forwards' }))
    : el.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.85)' }],
      { duration: 220, easing: 'ease-in', fill: 'forwards' });
  anim.finished.then(commit, commit);
  setTimeout(commit, REMOVE_MS + 150);
}

let statusShown = { id: undefined, total: 0, ok: false };
function countHtml(total, ok) {
  const same = statusShown.id === state.id;
  const roll = same && total !== statusShown.total ? (total > statusShown.total ? ' roll-up' : ' roll-down') : '';
  const complete = same && ok && !statusShown.ok;
  statusShown = { id: state.id, total, ok };
  return { html: `<span class="count${roll}">${total}</span>`, complete };
}
function celebrateComplete() {
  const s = $('deckStatus');
  if (reducedMotion.matches) return;
  s.classList.remove('complete');
  void s.offsetWidth;
  s.classList.add('complete');
  setTimeout(() => s.classList.remove('complete'), 1000);
}

let decks = {};

let cloudChecked = false;
const deckVisible = d => !d.owner || !cloudChecked || !Cloud.enabled || d.owner === Cloud.user?.id;
const visibleDecks = () => Object.values(decks).filter(deckVisible);

let saveTimer = 0;
function writeDecks() {
  clearTimeout(saveTimer); saveTimer = 0;
  store.set(DECKS_KEY, JSON.stringify(decks));
}
function saveDecks() { if (!saveTimer) saveTimer = setTimeout(writeDecks, 400); }
const flushDecks = () => { if (saveTimer) writeDecks(); };
addEventListener('pagehide', flushDecks);
document.addEventListener('visibilitychange', () => { if (document.hidden) flushDecks(); });

function persist() {
  if (!state.id) return;
  const { id, name, description, visibility, commanders, cards, sort, bracket } = state;
  const owner = decks[id]?.owner || Cloud.user?.id || undefined;
  decks[id] = { id, name, description, visibility, owner, commanders, cards, sort, bracket, updated: Date.now() };
  saveDecks();
  if (owner) queueCloud(id);
}

function loadDecks() {
  try { decks = JSON.parse(store.get(DECKS_KEY)) || {}; } catch { decks = {}; }
  try {
    const old = JSON.parse(store.get(LEGACY_KEY));
    if (old && (old.commanders || []).length) {
      const id = newId();
      decks[id] = { id, name: old.name || 'Untitled Deck', commanders: old.commanders, cards: old.cards || {}, sort: old.sort || 'type', updated: Date.now() };
      writeDecks();
    }
    store.set(LEGACY_KEY, null);
  } catch {  }
  for (const d of Object.values(decks)) {
    for (const c of allCards(d.commanders || [], d.cards || {})) if (isCurrent(c) && !cache.has(c.id)) cache.set(c.id, c);
  }
}
const isCurrent = c => c.game_changer !== undefined && c.tokens !== undefined;

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function go(path, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', hrefFor(path));
  route();
}
const gotoDeck = id => go(`decks/${encodeURIComponent(id)}`);
const openDeckPage = d => { if (d) gotoDeck(d.id); };

function createDeck(name, commanders, cards = {}, visibility = 'private') {
  const id = newId();
  const owner = Cloud.user?.id;
  decks[id] = { id, name, commanders, cards, sort: 'type', visibility, owner, updated: Date.now() };
  saveDecks();
  if (owner) queueCloud(id);
  gotoDeck(id);
}

function resetBuilder() {
  selectedCard = null;
  setTray('curve', false);
  dealHand();
  showDefaultPreview();
  renderDeck();
}

function openDeck(id) {
  showLoading();
  const d = decks[id];
  Object.assign(state, { id, name: d.name, description: d.description || '', visibility: d.visibility || 'private', commanders: d.commanders || [], cards: d.cards || {}, sort: d.sort || 'type', bracket: d.bracket });
  allCards(state.commanders, state.cards).forEach(c => { if (isCurrent(c) || !cache.has(c.id)) cache.set(c.id, c); });
  document.body.classList.remove('home');
  showDeckTitle();
  clearSearch();
  resetBuilder();
  runSearch();
  refreshStale();
  revealDeck();
}

function showHome() {
  persist();
  setTabTitle();
  state.id = null;
  revealTok++;
  if (!bootDone) showLoading();
  else hideLoading();
  document.body.classList.add('home');
  homeSel = 0;
  homeList = [];
  renderHome();
}

function currentPath() {
  if (!PATH_MODE) return location.hash.startsWith('#/') ? location.hash.slice(2).replace(/\/+$/, '') : '';
  const p = (location.pathname.startsWith(BASE_PATH) ? location.pathname.slice(BASE_PATH.length) : '').replace(/\/+$/, '');
  return p === 'index.html' ? '' : p;
}

function legacyPath() {
  const q = new URLSearchParams(location.search), h = location.hash;
  if (h.startsWith('#deck=')) return `decks/${encodeURIComponent(h.slice(6))}`;
  if (h === '#account') return 'account';
  if (q.get('d')) return `decks/${encodeURIComponent(q.get('d'))}`;
  if (q.get('u')) return `users/${encodeURIComponent(q.get('u'))}`;
  return null;
}

function route() {
  closeSheet();
  const legacy = legacyPath();
  if (legacy !== null) return go(legacy, true);
  const path = currentPath();
  let m;
  if (path && !path.startsWith('decks/') && !path.startsWith('users/')) hideLoading();
  if ((m = path.match(/^users\/([^/]+)$/))) return openProfile(decodeURIComponent(m[1]));
  if ((m = path.match(/^decks\/([^/]+)$/)) && m[1] !== 'personal') {
    const id = decodeURIComponent(m[1]);
    if (!decks[id] || !deckVisible(decks[id])) return openShared(id);
    leaveViewer();
    profileCache.clear();
    return openDeck(id);
  }
  leaveViewer();
  profileCache.clear();
  if (path === 'account') return showAccount();
  if (path === 'login') return showLogin();
  if (path === 'welcome') return showWelcome();
  if (DOC_PAGES.includes(path)) return showDocPage(path);
  if (!path && !location.search && location.hash.length < 2 && !Object.keys(decks).length) return go('welcome', true);
  if (path !== 'decks/personal' && (path || (!location.search && location.hash.length < 2))) return go('decks/personal', true);
  showHome();
}

let homeList = [], homeSel = 0, homeRadius = 0;
let viewing = null;
const profileEmptyText = () => viewing.error || (viewing.decks ? `${viewing.owner} hasn't shared any decks yet.` : 'Loading decks...');
const profileLoading = () => !!viewing && !viewing.decks && !viewing.error;
let homeTarget = 0, stepTimer = 0;
const homeSlides = new Map();
const STEP_MS = 160, CATCHUP_MS = 90;

const deckCover = d => d.commanders?.[0]?.faces[0].image;
const commanderName = d => (d.commanders || []).map(c => c.name).join(' + ');
const deckIdentity = d => identityOf(d.commanders || []);

function slideTransform(o) {
  const a = Math.abs(o), s = Math.sign(o), t = Math.min(a, 1);
  const x = a <= 1 ? 0.75 * a : 0.75 + (a - 1) * 0.3;
  const z = 0.26 - 0.72 * t;
  return `translateX(calc(var(--w) * ${s * x})) translateZ(calc(var(--w) * ${z})) rotateY(${-s * 62 * t}deg)`;
}

function createHomeSlide(i) {
  const d = homeList[i];
  const img = deckCover(d);
  const slide = document.createElement('div');
  slide.className = 'slide';
  slide.dataset.i = i;
  slide.innerHTML = img ? `<img class="cover" src="${esc(img)}" alt="${esc(d.name)}" decoding="async" draggable="false"><div class="refl"><img src="${esc(img)}" alt="" decoding="async" draggable="false"></div>` : '<div class="cover blank"></div>';
  return slide;
}

function updateHomeRadius() {
  const carousel = $('carousel');
  const slide = homeSlides.values().next().value;
  const width = slide && parseFloat(getComputedStyle(slide).width);
  if (width > 0 && carousel.clientWidth > 0) homeRadius = Math.ceil(carousel.clientWidth / 2 / (width * 0.3)) + 2;
  else homeRadius = 8;
}

function stopStepping() {
  clearTimeout(stepTimer);
  stepTimer = 0;
  homeTarget = homeSel;
}

function renderHomeSlides() {
  const carousel = $('carousel');
  const start = Math.max(0, homeSel - homeRadius);
  const end = Math.min(homeList.length - 1, homeSel + homeRadius);
  for (const [i, slide] of homeSlides) {
    if (i < start || i > end) { slide.remove(); homeSlides.delete(i); }
  }
  for (let i = start; i <= end; i++) {
    let slide = homeSlides.get(i);
    if (!slide) {
      slide = createHomeSlide(i);
      homeSlides.set(i, slide);
      const next = [...carousel.children].find(child => +child.dataset.i > i);
      carousel.insertBefore(slide, next || null);
    }
    const o = i - homeSel;
    slide.classList.toggle('sel', o === 0);
    if (!slide.style.zIndex) slide.style.zIndex = 100 - Math.abs(o);
    slide.style.transform = slideTransform(o);
  }
  trackStacking();
}

let zFrame = 0, zUntil = 0;
function trackStacking() {
  zUntil = performance.now() + 650;
  if (!zFrame) zFrame = requestAnimationFrame(restack);
}
function restack() {
  const c = $('carousel').getBoundingClientRect(), cx = c.left + c.width / 2;
  [...homeSlides.values()]
    .map(el => { const r = el.getBoundingClientRect(); return [el, Math.abs(r.left + r.width / 2 - cx)]; })
    .sort((a, b) => a[1] - b[1])
    .forEach(([el], k) => { const z = String(100 - k); if (el.style.zIndex !== z) el.style.zIndex = z; });
  zFrame = performance.now() < zUntil && homeSlides.size ? requestAnimationFrame(restack) : 0;
}

const EMPTY_GHOSTS = 8;
const PLUS_ICON = '<svg class="plus-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5"/><path d="M12 7v10M7 12h10"/></svg>';
const NEW_DECK_FACE = `${PLUS_ICON}<span class="ph-label">New deck</span>`;
const onboardHtml = () => `<div class="onboard">
    <div class="title">Build your first deck</div>
    <p class="lede">Pick a commander and card search stays inside its color identity. Check the bracket and draw test hands as you go.</p>
    <div class="onboard-actions"><button class="pill-btn primary" data-new>New deck</button><button class="pill-btn" data-login${
      canSignIn() ? '' : ' hidden'}>Log in to load your decks</button></div>
  </div>`;
const infoHtml = (title, rows) => `<div class="info-text"><div class="title-row">${title}</div>${rows.map(([l, v]) => `<div class="meta"><span class="lbl">${l}:</span> ${v}</div>`).join('')}</div>`;

function renderHome() {
  const keepId = homeList[homeSel]?.id;
  homeList = sortDecks(viewing ? [...(viewing.decks || [])] : visibleDecks());
  const kept = keepId ? homeList.findIndex(d => d.id === keepId) : -1;
  const fresh = !keepId ? (homeView === 'carousel' ? Math.floor((homeList.length - 1) / 2) : 0) : homeSel;
  homeSel = Math.max(0, Math.min(kept >= 0 ? kept : fresh, homeList.length - 1));
  if (homeList.length) setBackdrop(homeList[homeSel].commanders);
  else if (!(viewing && profileLoading())) {
    store.set(BACKDROP_KEY, null);
    setBackdrop([]);
  }
  stopStepping();
  deckMenu.close();
  const carousel = $('carousel');
  homeSlides.clear();
  carousel.replaceChildren();
  $('deckInfo').innerHTML = '';
  $('home').dataset.view = homeView;
  if (homeView === 'gallery') return renderGallery();
  if (homeView === 'list') return renderList();
  if (!homeList.length) {
    const ghosts = [];
    for (let a = EMPTY_GHOSTS; a >= 1; a--) {
      for (const sign of [-1, 1]) {
        ghosts.push(`<div class="slide ghost" aria-hidden="true" style="z-index: ${100 - a}; transform: ${slideTransform(sign * a)}">
          <div class="cover blank"></div><div class="refl"><div class="blank"></div></div></div>`);
      }
    }
    carousel.innerHTML = ghosts.join('') + (viewing
      ? `<div class="slide sel" aria-hidden="true" style="z-index: 100; transform: ${slideTransform(0)}">`
      : `<div class="slide sel placeholder" role="button" tabindex="0" aria-label="Create a new deck" title="Create a new deck" style="z-index: 100; transform: ${slideTransform(0)}">`)
      + `<div class="cover blank">${viewing ? '' : NEW_DECK_FACE}</div>
      <div class="refl"><div class="blank"></div></div></div>`;
    $('prevBtn').hidden = $('nextBtn').hidden = true;
    $('deckInfo').innerHTML = viewing
      ? (profileLoading() ? spinnerHtml('Loading decks...') : infoHtml(`<div class="title muted">${esc(profileEmptyText())}</div>`, []))
      : onboardHtml();
    return;
  }
  $('prevBtn').hidden = $('nextBtn').hidden = false;
  const selected = createHomeSlide(homeSel);
  homeSlides.set(homeSel, selected);
  carousel.appendChild(selected);
  updateHomeRadius();
  renderHomeSlides();
  renderInfo();
}

function selectSlide(i) {
  if (!homeList.length) return;
  homeTarget = Math.max(0, Math.min(i, homeList.length - 1));
  if (!stepTimer) stepToward();
}

function stepToward() {
  if (!bodyIs('home') || homeView !== 'carousel' || homeTarget === homeSel) { stepTimer = 0; return; }
  const far = Math.abs(homeTarget - homeSel) > 1;
  deckMenu.close();
  homeSel += Math.sign(homeTarget - homeSel);
  renderHomeSlides();
  renderInfo();
  stepTimer = setTimeout(stepToward, far ? CATCHUP_MS : STEP_MS);
}

let resizeEnd = 0, resizeFrame = 0;
window.addEventListener('resize', () => {
  if (!bodyIs('home') || homeView !== 'carousel' || !homeList.length) return;
  const carousel = $('carousel');
  carousel.classList.add('resizing');
  clearTimeout(resizeEnd);
  resizeEnd = setTimeout(() => carousel.classList.remove('resizing'), 150);
  if (resizeFrame) return;
  resizeFrame = requestAnimationFrame(() => {
    resizeFrame = 0;
    updateHomeRadius();
    renderHomeSlides();
  });
});

const withManualBracket = (est, manual) => manual ? { ...est, level: manual, manual: true, estimate: est.level } : est;
const deckBracket = memo(d => withManualBracket(estimateBracket(d.commanders, d.cards), d.bracket));
const deckValue = memo(d => deckEntries(d.commanders, d.cards).reduce((sum, { card, qty }) => sum + (parseFloat(card.prices?.usd) || 0) * qty, 0));

function deckCreated(d) {
  const t = parseInt(String(d.id).slice(0, 8), 36);
  return t > 1.4e12 && t < Date.now() + 864e5 ? t : (d.created || d.updated || 0);
}

function colorKey(d) {
  const idx = deckIdentity(d).map(x => WUBRG.indexOf(x));
  return [idx.length, ...idx];
}
const cmpArr = (a, b) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = (a[i] ?? -1) - (b[i] ?? -1); if (x) return x; } return 0; };
const cmpText = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

const HOME_SORTS = {
  commander: { desc: 0, cmp: (a, b) => cmpText(commanderName(a) || '￿', commanderName(b) || '￿') },
  name:      { desc: 0, cmp: (a, b) => cmpText(a.name || '', b.name || '') },
  created:   { desc: 0, cmp: (a, b) => deckCreated(a) - deckCreated(b) },
  recent:    { desc: 1, cmp: (a, b) => a.updated - b.updated },
  color:     { desc: 0, cmp: (a, b) => cmpArr(colorKey(a), colorKey(b)) },
  bracket:   { desc: 0, cmp: (a, b) => deckBracket(a).level - deckBracket(b).level },
  cost:      { desc: 1, cmp: (a, b) => deckValue(a) - deckValue(b) },
};

let homeSort = { key: 'recent', reversed: false };
try {
  const saved = JSON.parse(store.get('sparkritual.homeSort'));
  if (saved && HOME_SORTS[saved.key]) homeSort = { key: saved.key, reversed: !!saved.reversed };
} catch {  }

const sortIsDesc = () => !!HOME_SORTS[homeSort.key].desc !== homeSort.reversed;

function sortDecks(list) {
  const dir = sortIsDesc() ? -1 : 1, cmp = HOME_SORTS[homeSort.key].cmp;
  return list.sort((a, b) => dir * cmp(a, b) || cmpText(a.name || '', b.name || '') || (a.id < b.id ? -1 : 1));
}

const SORT_ASC_ICON = '<svg class="sort-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 20V4M3 8l4-4 4 4M12 7h3M12 12h6M12 17h9"/></svg>';
const SORT_DESC_ICON = '<svg class="sort-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16M3 16l4 4 4-4M12 7h9M12 12h6M12 17h3"/></svg>';

function showHomeSort() {
  const desc = sortIsDesc();
  $('homeSort').value = homeSort.key;
  $('homeSortDir').innerHTML = desc ? SORT_DESC_ICON : SORT_ASC_ICON;
  $('homeSortDir').title = `${desc ? 'Descending' : 'Ascending'}: click to reverse`;
  $('homeSortDir').setAttribute('aria-label', `Sort order: ${desc ? 'descending' : 'ascending'}. Click to reverse`);
}

function setHomeSort(key, reversed) {
  homeSort = { key, reversed };
  store.set('sparkritual.homeSort', JSON.stringify(homeSort));
  showHomeSort();
  if (bodyIs('home')) renderHome();
}

$('homeSort').addEventListener('change', e => setHomeSort(e.target.value, false));
$('homeSortDir').addEventListener('click', () => setHomeSort(homeSort.key, !homeSort.reversed));
showHomeSort();

const radioItems = (sel, prefix) => [...$(sel).options]
  .map(o => `<button role="menuitemradio" aria-checked="false" data-act="${prefix}:${o.value}">${esc(o.text)}</button>`).join('');
const homeMenu = makeMenu('home-menu',
  '<div class="menu-label" role="presentation">View</div>' + radioItems('homeView', 'view') +
  '<hr role="separator"><div class="menu-label" role="presentation">Sort by</div>' + radioItems('homeSort', 'sort') +
  '<hr role="separator"><div class="menu-label" role="presentation">Order</div>' +
  '<button role="menuitemradio" aria-checked="false" data-act="dir:asc">Ascending</button>' +
  '<button role="menuitemradio" aria-checked="false" data-act="dir:desc">Descending</button>',
  act => {
    const [kind, value] = act.split(':');
    const pick = id => { $(id).value = value; $(id).dispatchEvent(new Event('change')); };
    if (kind === 'view') pick('homeView');
    else if (kind === 'sort') pick('homeSort');
    else if ((value === 'desc') !== sortIsDesc()) $('homeSortDir').click();
  });
$('homeMore').addEventListener('click', e => {
  const now = { view: homeView, sort: homeSort.key, dir: sortIsDesc() ? 'desc' : 'asc' };
  homeMenu.el.querySelectorAll('[data-act]').forEach(b => {
    const [kind, value] = b.dataset.act.split(':');
    b.setAttribute('aria-checked', String(now[kind] === value));
  });
  homeMenu.toggle(e.currentTarget, true);
});

const fmtUsd = n => '$' + n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDate = t => new Date(t).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function renderInfo() {
  const d = homeList[homeSel];
  setBackdrop(d.commanders);
  $('prevBtn').disabled = homeSel === 0;
  $('nextBtn').disabled = homeSel === homeList.length - 1;
  const rows = [['Commander', esc(commanderName(d))], ['Bracket', deckBracket(d).level], ['Color Identity', identitySymbols(deckIdentity(d))]];
  const extra = { cost: ['Value', fmtUsd(deckValue(d))], created: ['Created', fmtDate(deckCreated(d))], recent: ['Last edited', fmtDate(d.updated)] }[homeSort.key];
  if (extra) rows.push([extra[0], esc(extra[1])]);
  const by = viewing?.owner ? ` <span class="by">by ${esc(viewing.owner)}</span>` : '';
  $('deckInfo').innerHTML = infoHtml(`<div class="title">${esc(d.name)}${by}</div>${optsBtn(d)}`, rows);
}

const optsBtn = d => viewing ? '' : `<button class="opts-btn" data-deck-menu="${esc(d.id)}" aria-label="Options for ${esc(d.name)}" aria-haspopup="menu" aria-expanded="false">&#8943;</button>`;
const activateSlide = () => openDeckPage(homeList[homeSel]);

function deleteDeck(d) {
  if (!confirm(`Delete "${d.name}"? This cannot be undone.`)) return;
  delete decks[d.id];
  lastPushed.delete(d.id);
  saveDecks();
  if (d.owner && Cloud.user) Cloud.removeDeck(d.id).catch(e => setSync('Online delete failed: ' + e.message, true));
  renderHome();
}

function makeMenu(cls, html, onAct) {
  const el = document.createElement('div');
  el.className = cls ? `card-menu ${cls}` : 'card-menu';
  el.hidden = true;
  el.setAttribute('role', 'menu');
  el.innerHTML = html;
  document.body.appendChild(el);
  const m = { anchor: null, el, isOpen: () => !el.hidden };
  m.open = (btn, alignRight = false) => {
    m.close();
    m.anchor = btn;
    btn.setAttribute('aria-expanded', 'true');
    el.hidden = false;
    const r = btn.getBoundingClientRect();
    el.style.top = `${Math.min(r.bottom + 4, innerHeight - el.offsetHeight - 4)}px`;
    el.style.left = `${Math.max(4, Math.min(alignRight ? r.right - el.offsetWidth : r.left, innerWidth - el.offsetWidth - 4))}px`;
    el.querySelector('button').focus();
  };
  m.close = (refocus = false) => {
    if (el.hidden) return;
    el.hidden = true;
    if (m.anchor) {
      m.anchor.setAttribute('aria-expanded', 'false');
      if (refocus && m.anchor.isConnected) m.anchor.focus();
    }
    m.anchor = null;
  };
  m.toggle = (btn, alignRight) => { if (m.anchor === btn) m.close(); else m.open(btn, alignRight); };
  el.addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const btn = m.anchor;
    m.close();
    onAct(act.dataset.act, btn);
  });
  document.addEventListener('pointerdown', e => { if (!el.hidden && !el.contains(e.target) && !m.anchor.contains(e.target)) m.close(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !el.hidden) m.close(true); });
  document.addEventListener('scroll', () => m.close(), true);
  window.addEventListener('resize', () => m.close());
  return m;
}

const deckMenu = makeMenu('deck-menu',
  '<button role="menuitem" data-act="edit">Edit</button><button role="menuitem" class="danger" data-act="delete">Delete</button>',
  (act, btn) => {
    const d = decks[btn.dataset.deckMenu];
    if (!d) return;
    if (act === 'edit') openDeckPage(d);
    else if (act === 'delete') deleteDeck(d);
  });

const cardMenu = makeMenu('',
  '<button role="menuitem" data-act="print">Switch Printing</button><button role="menuitem" data-act="remove">Remove Card</button>',
  (act, btn) => {
    const id = btn.closest('[data-id]').dataset.id;
    if (act === 'remove') removeCard(id);
    else if (cache.get(id)) openPrintings(cache.get(id));
  });

const builderMenu = makeMenu('builder-menu',
  '<div class="menu-label" role="presentation">Sort by</div>' +
  radioItems('sortSelect', 'sort') +
  '<hr role="separator"><button role="menuitem" data-act="view">View Options</button>' +
  '<button role="menuitem" data-act="settings">Deck Settings</button><button role="menuitem" data-act="list">Import / Export</button>' +
  '<hr role="separator" class="shared-item"><button role="menuitem" class="shared-item" data-act="copy">Copy to my decks</button>',
  act => {
    if (act.startsWith('sort:')) {
      $('sortSelect').value = act.slice(5);
      $('sortSelect').dispatchEvent(new Event('change'));
    } else $(`${act}Btn`).click();
  });
$('builderMore').addEventListener('click', e => {
  builderMenu.el.querySelectorAll('[data-act^="sort:"]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.act === `sort:${state.sort}`)));
  builderMenu.el.querySelector('[data-act="copy"]').textContent = $('copyBtn').textContent;
  builderMenu.toggle(e.currentTarget, true);
});

const HOME_VIEWS = ['carousel', 'gallery', 'list'];
let homeView = 'carousel';
{
  const saved = store.get('sparkritual.homeView');
  if (HOME_VIEWS.includes(saved)) homeView = saved;
}
$('homeView').value = homeView;
$('homeView').addEventListener('change', e => {
  homeView = HOME_VIEWS.includes(e.target.value) ? e.target.value : 'carousel';
  store.set('sparkritual.homeView', homeView);
  $('home').scrollTop = 0;
  if (homeView === 'carousel') homeList = [];
  if (bodyIs('home')) renderHome();
});

function renderGallery() {
  $('galleryView').innerHTML = homeList.length
    ? homeList.map((d, i) => {
      const img = deckCover(d);
      return `<div class="tile" data-i="${i}">
        <button class="tile-art" data-open title="Open ${esc(d.name)}">${img ? `<img src="${esc(img)}" alt="${esc(d.name)}" loading="lazy" decoding="async" draggable="false">` : '<div class="blank"></div>'}</button>
        <div class="tile-row"><div class="tile-text"><div class="tile-name">${esc(d.name)}</div><div class="tile-sub">${esc(commanderName(d))}</div></div>${optsBtn(d)}</div>
      </div>`;
    }).join('')
    : viewing ? (profileLoading() ? spinnerHtml('Loading decks...') : `<div class="msg">${esc(profileEmptyText())}</div>`)
    : `<div class="tile"><button class="tile-art placeholder" data-new aria-label="Create a new deck" title="Create a new deck">${NEW_DECK_FACE}</button></div>`;
}

const LIST_COLS = [
  ['name', 'Deck Name'], ['commander', 'Commander'], ['color', 'Color Identity'], ['bracket', 'Bracket'],
  ['cost', 'Value'], ['created', 'Created'], ['recent', 'Last Edited'],
];

function renderList() {
  const desc = sortIsDesc();
  const head = LIST_COLS.map(([k, label]) => {
    const on = k === homeSort.key;
    return `<th class="c-${k}" aria-sort="${on ? (desc ? 'descending' : 'ascending') : 'none'}"><button data-sort="${k}">${label}<span class="dir">${on ? (desc ? '↓' : '↑') : ''}</span></button></th>`;
  }).join('');
  const body = homeList.length
    ? homeList.map((d, i) => `<tr data-i="${i}"${i === homeSel ? ' class="sel"' : ''}>
        <td class="c-name">${esc(d.name)}</td>
        <td class="c-commander">${esc(commanderName(d))}</td>
        <td class="c-color">${identitySymbols(deckIdentity(d))}</td>
        <td class="c-bracket">${deckBracket(d).level}</td>
        <td class="c-cost">${fmtUsd(deckValue(d))}</td>
        <td class="c-created">${fmtDate(deckCreated(d))}</td>
        <td class="c-recent">${fmtDate(d.updated)}</td>
        <td class="c-opts">${optsBtn(d)}</td>
      </tr>`).join('')
    : `<tr><td colspan="${LIST_COLS.length + 1}" class="list-empty">${viewing ? (profileLoading() ? spinnerHtml('Loading decks...') : esc(profileEmptyText())) : 'No decks yet. <button data-new>Create a New Deck</button> to get started.'}</td></tr>`;
  $('deckTable').innerHTML = `<thead><tr>${head}<th class="c-opts"><span class="sr-only">Options</span></th></tr></thead><tbody>${body}</tbody>`;
  listDeck = null;
  showHomePreview(homeList[homeSel]);
}

let listDeck = null;
function showHomePreview(d) {
  if (listDeck === d) return;
  listDeck = d;
  const c = d?.commanders?.[0];
  if (c) listPreview.show(c);
  else listPreview.clear(homeList.length ? 'Hover over a deck to preview its commander.' : viewing ? profileEmptyText() : 'Your decks will appear here.');
}

function selectListRow(i) {
  if (!homeList.length) return;
  homeSel = homeTarget = Math.max(0, Math.min(i, homeList.length - 1));
  setBackdrop(homeList[homeSel].commanders);
  const rows = $('deckTable').tBodies[0].rows;
  for (const r of rows) r.classList.toggle('sel', +r.dataset.i === homeSel);
  if (rows[homeSel]) rows[homeSel].scrollIntoView({ block: 'nearest' });
  showHomePreview(homeList[homeSel]);
}

$('deckTableWrap').addEventListener('mouseover', e => {
  const row = e.target.closest('tr[data-i]');
  showHomePreview(homeList[row ? +row.dataset.i : homeSel]);
});
$('deckTableWrap').addEventListener('mouseleave', () => showHomePreview(homeList[homeSel]));
$('deckTable').addEventListener('dblclick', e => {
  const row = e.target.closest('tr[data-i]');
  if (row && !e.target.closest('button')) openDeckPage(homeList[+row.dataset.i]);
});

$('home').addEventListener('click', e => {
  const menuBtn = e.target.closest('[data-deck-menu]');
  if (menuBtn) { deckMenu.toggle(menuBtn); return; }
  if (e.target.closest('[data-new]')) { openNewDeck(); return; }
  if (e.target.closest('[data-login]')) { go('login'); return; }
  const sortBtn = e.target.closest('[data-sort]');
  if (sortBtn) { const k = sortBtn.dataset.sort; setHomeSort(k, k === homeSort.key ? !homeSort.reversed : false); return; }
  const open = e.target.closest('#galleryView [data-open]');
  if (open) { openDeckPage(homeList[+open.closest('[data-i]').dataset.i]); return; }
  const row = e.target.closest('#deckTable tr[data-i]');
  if (!row) return;
  if (touchQuery.matches && +row.dataset.i === homeSel && row.classList.contains('sel')) openDeckPage(homeList[homeSel]);
  else selectListRow(+row.dataset.i);
});
const touchQuery = matchMedia('(hover: none)');

$('carousel').addEventListener('click', e => {
  if (swipeSuppressClick) { swipeSuppressClick = false; return; }
  const s = e.target.closest('.slide');
  if (!s) return;
  if (s.classList.contains('placeholder')) { openNewDeck(); return; }
  if (+s.dataset.i === homeSel) activateSlide(); else selectSlide(+s.dataset.i);
});

const WHEEL_STEP_PX = 60;
let wheelAcc = 0, wheelIdle = 0;
$('carousel').addEventListener('wheel', e => {
  e.preventDefault();
  const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
  const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * k;
  clearTimeout(wheelIdle);
  wheelIdle = setTimeout(() => { wheelAcc = 0; }, 120);
  if (Math.sign(d) !== Math.sign(wheelAcc)) wheelAcc = 0;
  wheelAcc += d;
  if (Math.abs(wheelAcc) >= WHEEL_STEP_PX) {
    selectSlide(homeTarget + Math.sign(wheelAcc));
    wheelAcc = 0;
  }
}, { passive: false });

const DRAG_START_PX = 8;
const DRAG_STEP = 0.6;
const FLICK_MS = 300;
const FLICK_MAX = 6;
const EDGE_GIVE = 0.35;
let drag = null, swipeSuppressClick = false;

function placeDrag(pos) {
  const near = Math.max(0, Math.min(homeList.length - 1, Math.round(pos)));
  if (near !== homeSel) { homeSel = homeTarget = near; renderHomeSlides(); renderInfo(); }
  for (const [i, slide] of homeSlides) {
    const o = i - pos;
    slide.style.transform = slideTransform(o);
    slide.style.filter = `brightness(${1 - 0.4 * Math.min(Math.abs(o), 1)})`;
  }
  trackStacking();
}

function endDrag(cancelled) {
  const d = drag;
  drag = null;
  $('carousel').classList.remove('dragging');
  homeSlides.forEach(s => { s.style.filter = ''; });
  const recent = d.samples.filter(p => d.samples.at(-1).t - p.t <= 100);
  const first = recent[0], last = d.samples.at(-1);
  const v = !cancelled && last.t > first.t ? (last.pos - first.pos) / (last.t - first.t) : 0;
  const n = homeList.length;
  const settle = Math.max(0, Math.min(n - 1, Math.round(d.pos)));
  const target = Math.max(0, Math.min(n - 1, Math.round(d.pos + Math.max(-FLICK_MAX, Math.min(FLICK_MAX, v * FLICK_MS)))));
  homeSel = homeTarget = settle;
  renderHomeSlides();
  renderInfo();
  if (target !== settle) selectSlide(target);
}

$('carousel').addEventListener('pointerdown', e => {
  if (e.button !== 0 || !homeList.length || drag) return;
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pos0: homeSel, pos: homeSel, active: false, samples: [] };
});
$('carousel').addEventListener('pointermove', e => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
  if (!drag.active) {
    if (Math.abs(dx) < DRAG_START_PX) { if (Math.abs(dy) > DRAG_START_PX) drag = null; return; }
    if (Math.abs(dy) > Math.abs(dx)) { drag = null; return; }
    drag.active = true;
    stopStepping();
    deckMenu.close();
    $('carousel').classList.add('dragging');
    try { $('carousel').setPointerCapture(e.pointerId); } catch {  }
  }
  const slide = homeSlides.get(homeSel);
  const stepPx = (slide ? slide.offsetWidth : 200) * DRAG_STEP;
  const raw = drag.pos0 - dx / stepPx, hi = homeList.length - 1;
  const give = over => Math.min(EDGE_GIVE, over * 0.35);
  drag.pos = raw < 0 ? -give(-raw) : raw > hi ? hi + give(raw - hi) : raw;
  drag.samples.push({ t: e.timeStamp, pos: drag.pos });
  if (drag.samples.length > 20) drag.samples.shift();
  placeDrag(drag.pos);
});
const releaseDrag = cancelled => e => {
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.active) { drag = null; return; }
  swipeSuppressClick = true;
  setTimeout(() => { swipeSuppressClick = false; }, 0);
  endDrag(cancelled);
};
$('carousel').addEventListener('pointerup', releaseDrag(false));
$('carousel').addEventListener('pointercancel', releaseDrag(true));

$('prevBtn').addEventListener('click', () => selectSlide(homeTarget - 1));
$('nextBtn').addEventListener('click', () => selectSlide(homeTarget + 1));

const CAROUSEL_KEYS = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
const LIST_KEYS = { ArrowDown: 1, ArrowUp: -1 };
document.addEventListener('keydown', e => {
  if (!bodyIs('home') || document.querySelector('dialog[open]') || deckMenu.isOpen() || homeMenu.isOpen()) return;
  if (e.target.closest && e.target.closest('select, input, textarea')) return;
  if (homeView === 'gallery') return;
  const list = homeView === 'list';
  const select = list ? selectListRow : selectSlide;
  const step = (list ? LIST_KEYS : CAROUSEL_KEYS)[e.key];
  if (step) { e.preventDefault(); select(homeTarget + step); }
  else if (e.key === 'Home') { e.preventDefault(); select(0); }
  else if (e.key === 'End') { e.preventDefault(); select(homeList.length - 1); }
  else if (e.key === 'Enter' && !e.target.closest('button')) {
    if (homeList.length) activateSlide(); else if (!viewing) openNewDeck();
  }
});
window.addEventListener('popstate', route);

async function refreshStale() {
  const stale = allCards(state.commanders, state.cards).filter(c => !isCurrent(c));
  if (!stale.length) return;
  try {
    const fresh = stale.map(c => cache.get(c.id)).filter(c => c && isCurrent(c));
    const need = stale.filter(c => !isCurrent(cache.get(c.id) || c));
    const fetched = need.length ? await collection(need.map(c => ({ id: c.id }))) : [];
    [...fresh, ...fetched].forEach(n => {
      if (state.cards[n.id]) state.cards[n.id].card = n;
      const k = state.commanders.findIndex(c => c.id === n.id);
      if (k >= 0) state.commanders[k] = n;
    });
  } catch { return; }
  persist(); renderDeck();
}

const primaryType = memo(c => {
  const front = c.type_line.split(' // ')[0];
  return TYPE_PRIORITY.find(t => front.includes(t)) || 'Other';
});

function colorGroup(c) {
  if (primaryType(c) === 'Land') return 'Land';
  if (c.colors.length === 0) return 'Colorless';
  if (c.colors.length > 1) return 'Multicolor';
  return COLOR_NAMES[c.colors[0]];
}

const collator = new Intl.Collator();
const byName = (a, b) => collator.compare(a.name, b.name);
const byCmcName = (a, b) => a.cmc - b.cmc || byName(a, b);

function groupCards(entries) {
  const groups = new Map();
  const put = (key, e) => { if (!groups.has(key)) groups.set(key, []); groups.get(key).push(e); };
  let order, cmp = byCmcName;
  switch (state.sort) {
    case 'name': entries.forEach(e => put('All Cards', e)); order = ['All Cards']; cmp = byName; break;
    case 'cmc': entries.forEach(e => put(e.card.cmc >= 7 ? '7+' : String(e.card.cmc), e)); order = ['0', '1', '2', '3', '4', '5', '6', '7+']; cmp = byName; break;
    case 'color': entries.forEach(e => put(colorGroup(e.card), e)); order = COLOR_ORDER; break;
    default: entries.forEach(e => put(primaryType(e.card), e)); order = [...TYPE_ORDER, 'Other']; cmp = byName;
  }
  return order.filter(k => groups.has(k)).map(k => [k, groups.get(k).sort((a, b) => cmp(a.card, b.card))]);
}

function renderCommanders() {
  const slots = state.commanders.map((c, i) => `<div class="slot filled${selectedCard?.id === c.id ? ' sel' : ''}" data-id="${c.id}">
      <span class="nm">${esc(c.name)}</span><span class="cost">${symbols(c.mana_cost)}</span>
      <button class="x-btn" data-remove-cmd="${i}" title="Remove" aria-label="Remove"><svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div>`);
  if (!state.commanders.length) {
    slots.push('<div class="slot"><span class="nm label">No commander set.</span><button data-pick-cmd>Add</button></div>');
  } else if (secondSlotAvailable()) {
    slots.push('<div class="slot"><span class="nm label">Partner / Background (optional)</span><button data-pick-cmd>Add</button></div>');
  }
  $('commanderSlots').innerHTML = slots.join('');
  setBackdrop(state.commanders);
  $('identityLabel').innerHTML = state.commanders.length ? 'Identity: ' + identitySymbols(identity()) : '';
}

function renderDeck() {
  renderCommanders();
  setSearchEnabled();
  const entries = Object.values(state.cards);
  const total = totalCards();
  const bad = entries.filter(e => !inIdentity(e.card)).length;
  const cls = total === 100 && !bad ? 'ok' : total > 100 || bad ? 'bad' : '';
  const br = withManualBracket(estimateBracket(), state.bracket);
  const brTip = br.manual ? `Set in Deck Settings (estimate: Bracket ${br.estimate}) | ${br.notes}` : br.notes;
  const count = countHtml(total, cls === 'ok');
  $('deckStatus').innerHTML = `<span class="${cls}">${count.html} / 100 cards</span>` +
    (state.commanders.length ? `<span title="${esc(brTip)}">Bracket ${br.level} &middot; ${br.gc} ${GC_ICON}</span>` : '') +
    (bad ? `<span class="bad">${bad} outside color identity</span>` : '') +
    (state.commanders.length ? '' : '<span class="bad">Commander required</span>');
  if (count.complete) celebrateComplete();

  const grid = viewMode.startsWith('grid');
  const item = grid ? deckTile : deckRow, owned = ownedCounts();
  const html = groupCards(entries).map(([name, list]) => {
    const n = list.reduce((s, e) => s + e.qty, 0);
    return `<div class="group"><h3>${esc(name)} (${n})</h3><div class="items">${list.map(e => item(e, owned)).join('')}</div></div>`;
  }).join('');
  $('deckList').className = `view-${viewMode}${viewStack && grid ? ' stacked' : ''}`;
  $('deckList').innerHTML = html || '<div class="msg">Deck is empty.</div>';
  $('sortSelect').value = state.sort;
  renderCurve();
  renderTokens();
}

const hand = { cards: [], library: [] };

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function dealHand() {
  const lib = Object.values(state.cards).flatMap(({ card, qty }) => Array(qty).fill(card));
  hand.library = shuffle(lib);
  hand.cards = hand.library.splice(0, 7);
  renderHand(true);
}

const DEAL_MIN_MS = 400, DEAL_MAX_MS = 6000;
const imagesLoaded = imgs => withTimeout(Promise.all(imgs.map(imgDone)), DEAL_MAX_MS);
const DEAL_STEP_MS = 70, DEAL_SPREAD_MS = 700;
const dealStep = n => Math.min(DEAL_STEP_MS, DEAL_SPREAD_MS / Math.max(1, n - 1));
const dealtAttrs = i => ` dealt" style="--i: ${i}`;
function dealRow(row, label, minMs = 0) {
  const imgs = [...row.querySelectorAll('img')];
  row.style.setProperty('--step', `${dealStep(row.querySelectorAll('.dealt').length)}ms`);
  if (minMs || imgs.some(img => !img.complete)) row.insertAdjacentHTML('beforeend', spinnerHtml(label));
  Promise.all([imagesLoaded(imgs), new Promise(res => setTimeout(res, minMs))]).then(() => {
    row.classList.remove('dealing');
    row.querySelector('.spinner')?.remove();
  });
}

function renderHand(reveal = false, drew = false) {
  const has = hand.cards.length > 0, dealing = reveal && has;
  const info = has ? `${hand.library.length} cards in library` : '';
  const last = hand.cards.length - 1;
  const cards = hand.cards.map((c, i) => {
    const dealt = dealing ? dealtAttrs(i) : drew && i === last ? ' dealt held' : '';
    return `<div class="hc${dealt}" data-id="${c.id}"><img src="${esc(c.faces[0].small)}" alt="${esc(c.name)}"></div>`;
  }).join('');
  $('hand').innerHTML = `<div class="curve-title hand-actions"><span class="hand-info">${info}</span>
      <button data-h="new">New Hand</button>
      <button data-h="draw" ${has && hand.library.length ? '' : 'disabled'}>Draw Card</button></div>
    <div class="hand-cards${dealing ? ' dealing' : ''}">${cards || '<div class="hand-empty">Draw a random 7-card hand from your deck.</div>'}</div>`;
  fitHand();
  const row = $('hand').querySelector('.hand-cards');
  if (dealing) dealRow(row, 'Shuffling...', DEAL_MIN_MS);
  else if (drew && has) {
    const card = row.querySelector('.hc.held');
    imagesLoaded([card.querySelector('img')]).then(() => card.classList.remove('held'));
  }
}

function fitCardRow(box, n) {
  const W = box ? box.clientWidth : 0;
  if (!n || W <= 0 || box.clientHeight <= 0) return;
  const gap = 6, ratio = 488 / 680;
  const h = box.clientHeight;
  const cw = h * ratio;
  const step = n > 1 ? Math.min(cw + gap, (W - cw) / (n - 1)) : 0;
  box.style.setProperty('--ch', `${h}px`);
  box.style.setProperty('--gap', `${step - cw}px`);
}
function fitHand() { fitCardRow(document.querySelector('#hand .hand-cards'), hand.cards.length); }
function fitTokens() {
  const box = document.querySelector('#tokens .token-cards');
  fitCardRow(box, box ? box.querySelectorAll('.tk').length : 0);
}
new ResizeObserver(fitHand).observe($('hand'));
new ResizeObserver(fitTokens).observe($('tokens'));

$('hand').addEventListener('click', e => {
  const b = e.target.closest('[data-h]');
  if (!b) return;
  if (b.dataset.h === 'new') dealHand();
  else if (hand.library.length) { hand.cards.push(hand.library.shift()); renderHand(false, true); }
});

const TRAY_PANELS = ['curve', 'hand', 'tokens'];
function setTray(tab, open) {
  const tray = $('tray');
  tray.dataset.tab = tab;
  tray.classList.toggle('collapsed', !open);
  document.querySelectorAll('#tray .tabs button').forEach(b => {
    const on = open && b.dataset.tab === tab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  placeTrayPill();
  for (const id of TRAY_PANELS) $(id).hidden = id !== tab;
  const t = $('trayToggle');
  t.title = open ? 'Hide' : 'Show';
  t.setAttribute('aria-label', open ? 'Hide panel' : 'Show panel');
  t.setAttribute('aria-expanded', String(open));
  fitHand();
  renderCurve();
  renderTokens();
}
function placeTrayPill(instant = false) {
  const tabs = $('tray').querySelector('.tabs'), on = tabs.querySelector('button.active');
  const shown = tabs.classList.contains('has-pill');
  tabs.classList.toggle('has-pill', !!on);
  if (!on) return;
  const snap = instant || !shown;
  if (snap) tabs.classList.add('no-slide');
  const t = tabs.getBoundingClientRect(), b = on.getBoundingClientRect();
  tabs.style.setProperty('--pill-x', `${b.left - t.left - tabs.clientLeft}px`);
  tabs.style.setProperty('--pill-w', `${b.width}px`);
  if (snap) { void tabs.offsetWidth; tabs.classList.remove('no-slide'); }
}
new ResizeObserver(() => placeTrayPill(true)).observe($('tray').querySelector('.tabs'));
$('trayToggle').addEventListener('click', () => setTray($('tray').dataset.tab, $('tray').classList.contains('collapsed')));
$('tray').addEventListener('click', e => {
  const b = e.target.closest('.tabs [data-tab]');
  if (b) setTray(b.dataset.tab, true);
});

let curveShown = null;
const trayShows = tab => $('tray').dataset.tab === tab && !$('tray').classList.contains('collapsed');
const curveOpen = () => trayShows('curve');
const CURVE_RISE_MS = 900;

function renderCurve() {
  const bins = Array(8).fill(0);
  let sum = 0, n = 0;
  for (const { card, qty } of Object.values(state.cards)) {
    if (primaryType(card) === 'Land') continue;
    bins[Math.min(7, Math.floor(card.cmc))] += qty;
    sum += card.cmc * qty; n += qty;
  }
  const max = Math.max(1, ...bins);
  const open = curveOpen(), rising = open && !curveShown;
  const from = open ? curveShown || {} : null;
  const heights = {};
  const bars = bins.map((c, i) => {
    if (i === 0 && !c) return '';
    heights[i] = c / max * 100;
    const h = from ? from[i] ?? 0 : heights[i];
    return `<div class="bar" style="--i: ${i}"><div class="track"><div class="fill" data-mv="${i}" style="height:${h}%"><span class="cnt">${c || ''}</span></div></div><span class="lbl">${i === 7 ? '7+' : i}</span></div>`;
  }).join('');
  $('curve').innerHTML = `<div class="curve-title"><span>${n ? `Avg MV ${(sum / n).toFixed(2)} &middot; ${n} nonland` : 'No nonland cards'}</span></div>
    <div class="bars${rising ? ' rising' : ''}">${bars}</div>`;
  curveShown = open ? heights : null;
  if (!from) return;
  const fills = $('curve').querySelectorAll('.fill');
  void $('curve').offsetHeight;
  fills.forEach(f => { f.style.height = `${heights[f.dataset.mv]}%`; });
  if (rising) {
    const bars = $('curve').querySelector('.bars');
    setTimeout(() => bars.classList.remove('rising'), CURVE_RISE_MS);
  }
}

const tokenSources = new Map();
const tokensMissing = new Set();
const tokenMakers = new Map();
let tokensTok = 0;
let tokensShown = null;
const tokensOpen = () => trayShows('tokens');

async function renderTokens() {
  if (!tokensOpen()) { tokensShown = null; return; }
  const tok = ++tokensTok;
  const box = $('tokens');
  const loading = () => { if (!box.querySelector('.spinner')) box.innerHTML = `<div class="curve-title"></div>${spinnerHtml('Finding tokens...')}`; };
  const cards = allCards(state.commanders, state.cards);
  try {
    const unknown = cards.filter(c => !c.tokens && !tokenSources.has(c.id));
    if (unknown.length) {
      loading();
      const found = await collection(unknown.map(c => ({ id: c.id })));
      unknown.forEach(c => tokenSources.set(c.id, []));
      found.forEach(n => tokenSources.set(n.id, n.tokens));
      if (tok !== tokensTok) return;
    }
    const makers = new Map();
    for (const c of cards) {
      for (const id of c.tokens || tokenSources.get(c.id) || []) {
        if (!makers.has(id)) makers.set(id, new Set());
        makers.get(id).add(c.name);
      }
    }
    const need = [...makers.keys()].filter(id => !cache.has(id) && !tokensMissing.has(id));
    if (need.length) {
      loading();
      await collection(need.map(id => ({ id })));
      need.forEach(id => { if (!cache.has(id)) tokensMissing.add(id); });
      if (tok !== tokensTok) return;
    }
    const groups = new Map();
    for (const [id, names] of makers) {
      const t = cache.get(id);
      if (!t) continue;
      const f = t.faces[0];
      const key = [t.name, t.type_line, f.power, f.toughness, t.oracle_text].join('|');
      const g = groups.get(key);
      if (g) names.forEach(n => g.from.add(n));
      else groups.set(key, { card: t, from: new Set(names) });
    }
    const list = [...groups.values()].sort((a, b) => byName(a.card, b.card));
    tokenMakers.clear();
    const shown = list.map(g => g.card.id).join(' ');
    const deal = list.length > 0 && shown !== tokensShown;
    tokensShown = shown;
    const tiles = list.map(({ card, from }, i) => {
      const by = [...from].sort(collator.compare).join(', ');
      tokenMakers.set(card.id, by);
      return `<div class="tk${deal ? dealtAttrs(i) : ''}" data-id="${card.id}" title="Made by ${esc(by)}"><img src="${esc(card.faces[0].small)}" alt="${esc(card.name)}"></div>`;
    }).join('');
    box.innerHTML = `<div class="curve-title"><span>${list.length
      ? `${plural(list.length, 'token')} from this deck &middot; ${touchQuery.matches ? "tap" : "hover"} one for details`
      : 'No cards in this deck make tokens.'}</span></div>
      <div class="token-cards${deal ? ' dealing' : ''}">${tiles}</div>`;
    fitTokens();
    if (deal) dealRow(box.querySelector('.token-cards'), 'Finding tokens...');
  } catch (e) {
    if (tok === tokensTok) box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
  }
}

const VIEW_MODES = ['list', 'grid-m', 'grid-l'];
let viewMode = store.get('sparkritual.view');
if (viewMode === 'grid-s') viewMode = 'grid-m';
if (viewMode === 'list2') viewMode = 'list';
if (!VIEW_MODES.includes(viewMode)) viewMode = phoneQuery.matches ? 'grid-m' : 'list';
let viewStack = store.get('sparkritual.stack') === '1';
let gridSize = viewMode.startsWith('grid') ? viewMode.slice(5) : store.get('sparkritual.gridSize') || 'm';

const itemClass = card => `${inIdentity(card) ? '' : ' illegal'}${selectedCard?.id === card.id ? ' sel' : ''}`;
const ACT_ICON = d => `<svg class="act-icon" viewBox="0 0 16 16" aria-hidden="true">${d}</svg>`;
const MINUS_ICON = ACT_ICON('<path d="M4 8h8"/>'), ADD_ICON = ACT_ICON('<path d="M8 4v8M4 8h8"/>');
const MORE_ICON = ACT_ICON('<circle cx="3.5" cy="8" r="1.25"/><circle cx="8" cy="8" r="1.25"/><circle cx="12.5" cy="8" r="1.25"/>');
const itemActs = (card, owned) => `<span class="acts">${maxCopies(card) > 1
  ? `<button data-qty="-1" title="Remove one" aria-label="Remove one">${MINUS_ICON}</button><button data-qty="1" title="Add one" aria-label="Add one"${canAdd(card, owned) ? '' : ' disabled'}>${ADD_ICON}</button>`
  : ''}<button data-menu title="Options" aria-label="Options" aria-haspopup="menu" aria-expanded="false">${MORE_ICON}</button></span>`;

function deckTile({ card, qty }, owned) {
  return `<div class="tile${itemClass(card)}" data-id="${card.id}">
    <img loading="lazy" src="${esc(card.faces[0].image || card.faces[0].small)}" alt="${esc(card.name)}">
    ${qty > 1 ? `<span class="tq">${qty}</span>` : ''}${itemActs(card, owned)}</div>`;
}

function deckRow({ card, qty }, owned) {
  return `<div class="row${itemClass(card)}" data-id="${card.id}">
    <span class="qty">${qty}</span><span class="nm">${esc(card.name)}</span>${card.game_changer ? GC_ICON : ''}
    <span class="cost">${symbols(card.mana_cost)}</span>
    <span class="price">${card.prices.usd ? '$' + esc(card.prices.usd) : '&mdash;'}</span>${itemActs(card, owned)}</div>`;
}

const lineIcon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PV_CLOSE = `<button class="pv-close" data-close-sheet aria-label="Close preview">${lineIcon('M6 6l12 12M18 6L6 18')}</button>`;
const PV_NAV = `<button class="pv-nav prev" data-nav="-1" aria-label="Previous card">${lineIcon('M15 5l-7 7 7 7')}</button>`
  + `<button class="pv-nav next" data-nav="1" aria-label="Next card">${lineIcon('M9 5l7 7-7 7')}</button>`;

function previewHtml(card, face, { identity = false, change = false, close = false, madeBy = '' } = {}) {
  const f = card.faces[face] || card.faces[0];
  const rules = f.oracle_text.split('\n').map(p => `<p>${symbols(p)}</p>`).join('');
  const stats = f.power != null ? `${esc(f.power)}/${esc(f.toughness)}` : f.loyalty ? `Loyalty ${esc(f.loyalty)}` : '';
  return `<div class="pv">
    ${close ? PV_CLOSE : ''}
    <div class="pv-art">
      ${close ? PV_NAV : ''}
      ${f.image ? `<img class="art" src="${esc(f.image)}" alt="${esc(f.name)}">` : ''}
    </div>
    <div class="pv-text"><div class="pv-text-inner">
      <h2><span>${esc(f.name)}</span><span>${symbols(f.mana_cost)}</span></h2>
      <div class="type">${esc(f.type_line)}</div>
      <div class="rules">${rules || '<p>&nbsp;</p>'}</div>
      <dl>
        ${stats ? `<dt>P/T</dt><dd>${stats}</dd>` : ''}
        ${identity ? `<dt>Identity</dt><dd>${identitySymbols(card.color_identity)}</dd>` : ''}
        ${madeBy ? `<dt>Made by</dt><dd>${esc(madeBy)}</dd>` : ''}
        <dt>Set</dt><dd>${esc(card.set_name)} (${esc(card.set)}${card.collector ? ' #' + esc(card.collector) : ''}), ${esc(cap(card.rarity))}</dd>
      </dl>
    </div>
    </div>${pvActions(card, change)}</div>`;
}
function pvActions(card, change) {
  const flip = card.faces.length > 1, print = change;
  if (!flip && !print) return '';
  return `<div class="pv-actions">${flip ? '<button class="flip" data-flip>Flip card</button>' : ''}${
    print ? '<button class="print-btn" data-print>Change Printing</button>' : ''}</div>`;
}

function makePreview(id, opts, onShow) {
  const el = $(id);
  const pv = { card: null, face: 0, tok: 0 };
  pv.show = (card, face = 0) => {
    pv.tok++;
    pv.card = card; pv.face = face;
    el.innerHTML = previewHtml(card, face, typeof opts === 'function' ? opts(card) : opts);
    onShow?.();
  };
  pv.clear = text => { pv.tok++; pv.card = null; pv.face = 0; el.innerHTML = `<div class="preview-empty">${esc(text)}</div>`; };
  el.addEventListener('click', e => {
    if (pv.card && e.target.closest('[data-flip]')) flipPreview(pv, el);
  });
  return pv;
}

const FLIP_MS = 170;
async function flipPreview(pv, el) {
  const card = pv.card, face = (pv.face + 1) % card.faces.length;
  if (reducedMotion.matches) return pv.show(card, face);
  if (pv.flipping) return;
  const tok = ++pv.tok, refocus = el.contains(document.activeElement) && document.activeElement.matches('[data-flip]');
  const img = card.faces[face].image, turn = img && img !== (card.faces[pv.face] || card.faces[0]).image;
  pv.flipping = true;
  try {
    const loaded = turn && loadUrl(img);
    const parts = () => ({ art: el.querySelector('img.art'), text: el.querySelector('.pv-text-inner') });
    const out = parts(), opts = { duration: FLIP_MS, fill: 'forwards' };
    await Promise.all([
      loaded,
      turn && out.art?.animate([{ transform: 'perspective(1000px) rotateY(0)' }, { transform: 'perspective(1000px) rotateY(90deg)' }], { ...opts, easing: 'ease-in' }).finished,
      out.text?.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-6px)' }], { ...opts, easing: 'ease-in' }).finished,
    ].map(p => p && p.catch(() => {})));
    if (tok !== pv.tok) return;
    pv.show(card, face);
    pv.tok = tok;
    const inn = parts(), back = { duration: FLIP_MS + 60, easing: 'cubic-bezier(.2, .7, .2, 1)' };
    if (refocus) el.querySelector('[data-flip]')?.focus();
    turn && inn.art?.animate([{ transform: 'perspective(1000px) rotateY(-90deg)' }, { transform: 'perspective(1000px) rotateY(0)' }], back);
    inn.text?.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], back);
  } finally { pv.flipping = false; }
}

const inDeck = c => !!state.cards[c.id] || state.commanders.some(x => x.id === c.id);
const preview = makePreview('preview', card => ({ change: inDeck(card) && !bodyIs('shared'), close: true, madeBy: tokenMakers.get(card.id) }), syncSheetNav);
const listPreview = makePreview('homePreview', { identity: true });
const draftPreview = makePreview('newPreview', { identity: true });
let selectedCard = null;

function showDefaultPreview() {
  const c = selectedCard || state.commanders[0];
  if (c) preview.show(c); else preview.clear('Hover over a card to preview it.');
}

function markSelected(c, el) {
  selectedCard = c;
  document.querySelectorAll('#builder .sel').forEach(x => x.classList.remove('sel'));
  if (c && el?.dataset.id === c.id) el.classList.add('sel');
}

function selectCard(c, el) {
  markSelected(c, el);
  preview.show(c);
  openSheet(el);
}

const SHEET_LISTS = '#deckList, #commanderSlots, #hand, #tokens, #searchResults';
let sheetSeq = null;

function openSheet(fromEl) {
  if (!phoneQuery.matches) return;
  const item = fromEl?.closest('[data-id]'), box = item?.closest(SHEET_LISTS);
  if (box) {
    const items = [...box.querySelectorAll('[data-id]')];
    sheetSeq = { box: box.id, ids: items.map(x => x.dataset.id), i: items.indexOf(item) };
  } else sheetSeq = null;
  document.body.classList.add('pv-sheet');
  $('sheetBackdrop').hidden = false;
  $('preview').scrollTop = 0;
  syncSheetNav();
}

function stepSheet(d) {
  if (!sheetSeq) return;
  const i = sheetSeq.i + d, c = cache.get(sheetSeq.ids[i]);
  if (!c) return;
  sheetSeq.i = i;
  if (sheetSeq.box === 'deckList' || sheetSeq.box === 'commanderSlots') {
    markSelected(c, $(sheetSeq.box).querySelectorAll('[data-id]')[i]);
  }
  preview.show(c);
  $('preview').scrollTop = 0;
}

function syncSheetNav() {
  const n = sheetSeq ? sheetSeq.ids.length : 0;
  $('preview').querySelectorAll('[data-nav]').forEach(b => {
    const to = (sheetSeq?.i ?? 0) + +b.dataset.nav;
    b.hidden = n < 2;
    b.disabled = to < 0 || to >= n;
  });
}
$('preview').addEventListener('click', e => {
  const b = e.target.closest('[data-nav]');
  if (b) stepSheet(+b.dataset.nav);
});
document.addEventListener('keydown', e => {
  if (!bodyIs('pv-sheet') || document.querySelector('dialog[open]')) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); stepSheet(e.key === 'ArrowLeft' ? -1 : 1); }
});
function closeSheet() {
  document.body.classList.remove('pv-sheet');
  $('sheetBackdrop').hidden = true;
}
phoneQuery.addEventListener('change', closeSheet);
$('sheetBackdrop').addEventListener('click', closeSheet);
$('preview').addEventListener('click', e => { if (e.target.closest('[data-close-sheet]')) closeSheet(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && bodyIs('pv-sheet') && !document.querySelector('dialog[open]')) closeSheet();
});
['hand', 'tokens'].forEach(id => $(id).addEventListener('click', e => {
  const item = e.target.closest('[data-id]'), c = cache.get(item?.dataset.id);
  if (c) { preview.show(c); openSheet(item); }
}));

function buildQuery(text) {
  return `id<=${identity().join('') || 'c'} f:commander ${text}`;
}

function rank(list, text) {
  const t = text.toLowerCase();
  const score = c => { const n = c.name.toLowerCase(); return n === t ? 0 : n.startsWith(t) ? 1 : n.includes(t) ? 2 : 3; };
  return list.map(c => [score(c), c]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

function resetResults() {
  $('searchResults').innerHTML = '';
  $('moreBtn').hidden = true;
  search.list = [];
}

async function runSearch() {
  const text = $('searchInput').value.trim();
  search.text = text;
  resetResults();
  const token = ++search.token;
  if (!state.commanders.length || !text) { setMsg('searchMsg', ''); return []; }
  setMsg('searchMsg', 'Searching...');
  try {
    const data = await scry(searchUrl(buildQuery(text)));
    if (token !== search.token) return [];
    const list = rank(data.data, text);
    search.list = list;
    setMsg('searchMsg', list.length ? '' : 'No cards found.');
    search.url = data.next_page;
    appendResults(list);
    return list;
  } catch (e) {
    if (token === search.token) setMsg('searchMsg', e.message, true);
    return [];
  }
}

async function loadMore() {
  if (!search.url) return;
  const token = search.token;
  $('moreBtn').disabled = true;
  try {
    const data = await scry(search.url);
    if (token !== search.token) return;
    search.url = data.next_page;
    appendResults(data.data);
  } catch (e) {
    setMsg('searchMsg', e.message, true);
  } finally { $('moreBtn').disabled = false; }
}

function appendResults(cards) {
  $('searchResults').insertAdjacentHTML('beforeend', cards.map(resultRow).join(''));
  $('moreBtn').hidden = !search.url;
  renderResultStates();
}

function resultRow(c) {
  return `<div class="row" data-id="${c.id}">
    <span class="nm">${esc(c.name)}</span>${c.game_changer ? GC_ICON : ''}<span class="set">${esc(c.set)}</span>
    <span class="cost">${symbols(c.mana_cost)}</span><button class="info-btn" data-info title="Preview" aria-label="Preview ${esc(c.name)}">i</button></div>`;
}

function renderResultStates() {
  const owned = ownedCounts();
  let top = null;
  for (const row of $('searchResults').children) {
    const addable = canAdd(cache.get(row.dataset.id), owned);
    row.classList.toggle('owned', !addable);
    const isTop = addable && !top;
    if (isTop) top = row;
    row.classList.toggle('top', isTop);
  }
}

function pickResult(card) {
  const from = $('searchResults').querySelector(`[data-id="${CSS.escape(card.id)}"]`)?.getBoundingClientRect();
  const entry = addCard(card);
  clearSearch();
  if (entry) flyToDeck(card, from, entry.card.id);
}

const dlg = $('cmdDialog');
let partnerToken = 0;

function openPartnerDialog() {
  $('cmdTitle').textContent = state.commanders.length ? 'Choose Partner / Background' : 'Choose Commander';
  $('cmdInput').value = '';
  $('cmdResults').innerHTML = '';
  dlg.showModal();
  searchPartners();
}

async function searchPartners() {
  setMsg('cmdMsg', 'Searching...');
  const token = ++partnerToken;
  try {
    const list = (await searchCommanders(state.commanders[0], $('cmdInput').value.trim())).slice(0, 60);
    if (token !== partnerToken) return;
    setMsg('cmdMsg', list.length ? '' : 'No matching cards.');
    $('cmdResults').innerHTML = list.map(c => `<button class="cmd-card" data-cmd="${c.id}" title="${esc(c.name)}">${cardImg(c)}<div>${esc(c.name)}</div></button>`).join('');
  } catch (e) { if (token === partnerToken) setMsg('cmdMsg', e.message, true); }
}

function setPartner(card) {
  state.commanders.push(card);
  delete state.cards[card.id];
  dlg.close();
  refreshDeck(true);
  if (!selectedCard) showDefaultPreview();
}

const printDlg = $('printDialog');
const printsCache = new Map();
let printTarget = null, printList = [];

async function openPrintings(card) {
  if (bodyIs('shared')) return;
  printTarget = card;
  $('printTitle').textContent = `Choose Printing: ${card.name}`;
  $('printFilter').value = '';
  $('printGrid').innerHTML = '';
  setMsg('printMsg', '');
  const tok = ++printTok;
  $('printLoading').innerHTML = spinnerHtml('Loading printings...');
  $('printBody').classList.add('busy');
  printDlg.showModal();
  try {
    if (!printsCache.has(card.name)) {
      const all = [];
      let url = `${API}/cards/search?unique=prints&order=released&dir=desc&include_extras=true&q=${encodeURIComponent(`!"${card.name.replace(/"/g, '\\"')}"`)}`;
      while (url && all.length < 700) { const d = await scry(url); all.push(...d.data); url = d.next_page; }
      printsCache.set(card.name, all);
    }
    if (tok !== printTok) return;
    printList = printsCache.get(card.name);
    renderPrintings();
    const imgs = [...$('printGrid').querySelectorAll('img')].slice(0, PRINT_FIRST_SCREEN);
    await withTimeout(Promise.all(imgs.map(imgDone)), 5000);
  } catch (e) { if (tok === printTok) setMsg('printMsg', e.message, true); }
  if (tok === printTok) $('printBody').classList.remove('busy');
}
let printTok = 0;
const PRINT_FIRST_SCREEN = 24;

function renderPrintings() {
  const q = $('printFilter').value.trim().toLowerCase();
  const rows = printList.filter(c => !q || `${c.set_name} ${c.set} ${c.collector} ${c.released.slice(0, 4)}`.toLowerCase().includes(q));
  setMsg('printMsg', rows.length ? plural(rows.length, 'printing') : 'No matching printings.');
  $('printGrid').innerHTML = rows.map(c => `<button class="cmd-card ${c.id === printTarget.id ? 'cur' : ''}" data-id="${c.id}">${cardImg(c, c.set_name)}
    <div class="pcap">${esc(c.set_name)}<br>${esc(c.set)} #${esc(c.collector)} &middot; ${c.prices.usd ? '$' + esc(c.prices.usd) : 'n/a'}</div></button>`).join('');
}

function swapPrinting(oldCard, nu) {
  if (bodyIs('shared')) return;
  const e = state.cards[oldCard.id];
  if (e) { delete state.cards[oldCard.id]; state.cards[nu.id] = { card: nu, qty: e.qty }; }
  else {
    const i = state.commanders.findIndex(c => c.id === oldCard.id);
    if (i < 0) return;
    state.commanders[i] = nu;
  }
  refreshDeck();
  if (selectedCard?.id === oldCard.id) selectedCard = nu;
  preview.show(nu);
}

$('printFilter').addEventListener('input', renderPrintings);
$('printGrid').addEventListener('click', e => {
  const b = e.target.closest('[data-id]');
  const nu = b && cache.get(b.dataset.id);
  if (nu && nu.id !== printTarget.id) swapPrinting(printTarget, nu);
  printDlg.close();
});

function hoverPreview(list, pv, onLeave) {
  list.addEventListener('mouseover', e => {
    const row = e.target.closest('[data-id]');
    const c = row && cache.get(row.dataset.id);
    if (c && c !== pv.card) pv.show(c);
  });
  list.addEventListener('mouseleave', onLeave);
}
['deckList', 'searchResults', 'commanderSlots', 'hand', 'tokens'].forEach(id => hoverPreview($(id), preview, () => {
  if (bodyIs('pv-sheet')) return;
  const back = selectedCard || state.commanders[0];
  if (back && back !== preview.card) showDefaultPreview();
}));

$('preview').addEventListener('click', e => {
  if (e.target.closest('[data-print]')) openPrintings(preview.card);
});

function clearSearch() {
  onSearchInput.cancel();
  $('searchInput').value = '';
  search.text = '';
  resetResults();
  setMsg('searchMsg', '');
  setDrop(false);
}

$('searchResults').addEventListener('click', e => {
  const row = e.target.closest('[data-id]');
  if (!row) return;
  if (e.target.closest('[data-info]')) { preview.show(cache.get(row.dataset.id)); openSheet(row); return; }
  if (!row.classList.contains('owned')) pickResult(cache.get(row.dataset.id));
});

document.addEventListener('click', e => {
  if (!selectedCard || bodyIs('home')) return;
  if (e.target.closest('[data-id], [data-menu], button, input, textarea, select, a, label, summary, [tabindex], dialog, .card-menu')) return;
  markSelected(null);
  showDefaultPreview();
});

$('deckList').addEventListener('click', e => {
  const m = e.target.closest('[data-menu]');
  if (m) return cardMenu.toggle(m, true);
  const b = e.target.closest('[data-qty]');
  if (b) {
    const id = b.closest('[data-id]').dataset.id;
    const d = +b.dataset.qty;
    changeQty(id, d);
    if (d > 0) popItem(deckItem(id));
    return;
  }
  const item = e.target.closest('[data-id]');
  const c = item && cache.get(item.dataset.id);
  if (c) selectCard(c, item);
});

$('commanderSlots').addEventListener('click', e => {
  if (e.target.closest('[data-pick-cmd]')) return openPartnerDialog();
  const r = e.target.closest('[data-remove-cmd]');
  if (r) {
    const i = +r.dataset.removeCmd;
    const removed = state.commanders.splice(i, i === 0 ? state.commanders.length : 1);
    if (removed.some(c => c.id === selectedCard?.id)) selectedCard = null;
    refreshDeck(true);
    showDefaultPreview();
    return;
  }
  const slot = e.target.closest('.slot[data-id]');
  const c = slot && cache.get(slot.dataset.id);
  if (c) selectCard(c, slot);
});

$('cmdResults').addEventListener('click', e => {
  const b = e.target.closest('[data-cmd]');
  if (b) setPartner(cache.get(b.dataset.cmd));
});
$('cmdInput').addEventListener('input', debounce(searchPartners, 300));

const setDrop = open => $('searchDrop').classList.toggle('open', open);
const onSearchInput = debounce(runSearch, 350);
$('searchInput').addEventListener('input', () => { setDrop(!!$('searchInput').value.trim()); onSearchInput(); });
$('searchInput').addEventListener('focus', () => { if ($('searchInput').value.trim()) setDrop(true); });
$('searchInput').addEventListener('keydown', async e => {
  if (e.key === 'Escape') return setDrop(false);
  if (e.key !== 'Enter') return;
  e.preventDefault();
  onSearchInput.cancel();
  if ($('searchInput').value.trim() !== search.text) await runSearch();
  const owned = ownedCounts();
  const hit = search.list.find(c => canAdd(c, owned));
  if (hit) pickResult(hit);
});
$('searchBar').addEventListener('focusout', e => { if (!$('searchBar').contains(e.relatedTarget)) setDrop(false); });
$('searchDrop').addEventListener('mousedown', e => e.preventDefault());
$('moreBtn').addEventListener('click', loadMore);

document.addEventListener('click', e => {
  const close = e.target.closest('dialog [data-close]');
  if (close) return close.closest('dialog').close();
  const open = e.target.closest('[data-dialog]');
  if (open) $(open.dataset.dialog).showModal();
});

function bindCopy(btnId, srcId, label) {
  const b = $(btnId), src = $(srcId);
  b.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(src.value); b.textContent = 'Copied!'; }
    catch { src.select(); b.textContent = 'Press Ctrl+C'; }
    setTimeout(() => { b.textContent = label; }, 1500);
  });
}

function syncViewDialog() {
  const grid = viewMode.startsWith('grid');
  document.querySelector(`input[name="viewLayout"][value="${grid ? 'grid' : 'list'}"]`).checked = true;
  document.querySelector(`input[name="gridSize"][value="${gridSize}"]`).checked = true;
  $('viewStack').checked = viewStack;
  $('gridOpts').disabled = !grid;
}
$('viewBtn').addEventListener('click', () => {
  syncViewDialog();
  $('viewDialog').showModal();
});
$('viewDialog').addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'viewStack') {
    viewStack = t.checked;
    store.set('sparkritual.stack', viewStack ? '1' : '0');
  } else if (t.name === 'gridSize') {
    gridSize = t.value;
    store.set('sparkritual.gridSize', gridSize);
    viewMode = `grid-${gridSize}`;
  } else if (t.name === 'viewLayout') {
    viewMode = t.value === 'grid' ? `grid-${gridSize}` : 'list';
  }
  store.set('sparkritual.view', viewMode);
  syncViewDialog();
  renderDeck();
});

$('sortSelect').addEventListener('change', e => { state.sort = e.target.value; persist(); renderDeck(); });

function showDeckTitle() {
  $('deckTitle').textContent = state.name;
  setTabTitle(state.name);
  $('deckTitle').title = state.description;
  if (document.activeElement !== $('deckNameInput')) $('deckNameInput').value = state.name;
  sizeDeckNameInput();
}

const nameCtx = document.createElement('canvas').getContext('2d');
function sizeDeckNameInput() {
  const input = $('deckNameInput');
  const cs = getComputedStyle(input);
  nameCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const text = nameCtx.measureText(input.value || input.placeholder).width;
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const borderX = parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth);
  input.style.width = `${Math.ceil(text + padX + borderX) + 2}px`;
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth)}px`;
}
addEventListener('resize', sizeDeckNameInput);

function commitDeckName() {
  const input = $('deckNameInput');
  const name = input.value.trim() || 'Untitled Deck';
  input.value = name;
  if (name !== state.name && state.id) {
    state.name = name;
    persist();
  }
  showDeckTitle();
}

$('deckNameInput').placeholder = 'Untitled Deck';
$('deckNameInput').addEventListener('input', () => {
  const input = $('deckNameInput');
  if (/[\r\n]/.test(input.value)) input.value = input.value.replace(/\s*[\r\n]+\s*/g, ' ');
  sizeDeckNameInput();
});
$('deckNameInput').addEventListener('change', commitDeckName);
$('deckNameInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); $('deckNameInput').blur(); }
  else if (e.key === 'Escape') { $('deckNameInput').value = state.name; sizeDeckNameInput(); $('deckNameInput').blur(); }
});
$('deckNameInput').addEventListener('focus', () => $('deckNameInput').select());

$('settingsBtn').addEventListener('click', () => {
  $('setName').value = state.name;
  $('setDesc').value = state.description;
  $('setBracketAuto').textContent = state.commanders.length ? `Auto (estimated: Bracket ${estimateBracket().level})` : 'Auto';
  $('setBracket').value = state.bracket || '';
  $('shareBox').hidden = !signedIn();
  $('setVis').value = state.visibility;
  $('shareHidden').hidden = Cloud.profile?.decks_visible !== false;
  $('settingsDialog').showModal();
});
$('settingsSave').addEventListener('click', () => {
  state.name = $('setName').value.trim() || 'Untitled Deck';
  state.description = $('setDesc').value.trim();
  state.visibility = $('setVis').value;
  const bracket = $('setBracket').value ? +$('setBracket').value : null;
  if (bracket !== (state.bracket ?? null)) state.bracket = bracket;
  persist();
  flushDeck(state.id);
  showDeckTitle();
  renderDeck();
  $('settingsDialog').close();
});
$('shareHidden').querySelector('a').href = hrefFor('account');
$('shareHidden').addEventListener('click', e => {
  if (!e.target.closest('a')) return;
  e.preventDefault();
  $('settingsDialog').close();
  go('account');
});

const listDlg = $('listDialog');

function exportText() {
  const lines = [];
  if (state.commanders.length) lines.push('Commander', ...state.commanders.map(c => `1 ${c.name}`), '', 'Deck');
  Object.values(state.cards).sort((a, b) => byName(a.card, b.card)).forEach(e => lines.push(`${e.qty} ${e.card.name}`));
  return lines.join('\n');
}

function parseList(text) {
  const out = { commanders: [], cards: [] };
  let section = 'deck';
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const head = line.toLowerCase().replace(/:$/, '');
    if (head === 'commander' || head === 'commanders') { section = 'commander'; continue; }
    if (['deck', 'main', 'mainboard'].includes(head)) { section = 'deck'; continue; }
    if (['sideboard', 'maybeboard', 'companion'].includes(head)) { section = 'skip'; continue; }
    if (section === 'skip') continue;
    const m = line.match(/^(?:(\d+)x?\s+)?(.+?)(?:\s+\([^)]*\).*)?$/);
    if (!m) continue;
    if (section === 'commander') out.commanders.push(m[2].trim());
    else out.cards.push({ name: m[2].trim(), qty: m[1] ? +m[1] : 1 });
  }
  return out;
}

async function fetchByNames(names) {
  const unique = [...new Set(names.map(n => n.toLowerCase()))];
  const byKey = new Map();
  (await collection(unique.map(name => ({ name })))).forEach(c => {
    c.name.toLowerCase().split(' // ').concat(c.name.toLowerCase()).forEach(k => byKey.set(k, c));
  });
  return byKey;
}

function buildCards(entries, cmdIds) {
  const cards = {};
  let dupes = 0;
  for (const { card: c, qty } of entries) {
    if (!c || cmdIds.has(c.id)) continue;
    const have = cards[c.id]?.qty || 0, room = maxCopies(c) - have;
    if (room <= 0) { dupes++; continue; }
    const add = Math.min(qty, room);
    if (cards[c.id]) cards[c.id].qty += add; else cards[c.id] = { card: c, qty: add };
  }
  return { cards, dupes };
}

async function importList(textId, msgId, btnId, apply) {
  const msg = $(msgId), btn = $(btnId);
  const parsed = parseList($(textId).value);
  const names = [...parsed.commanders, ...parsed.cards.map(c => c.name)];
  if (!names.length) return setMsg(msg, 'Nothing to import.');
  setMsg(msg, 'Importing...'); btn.disabled = true;
  try {
    const found = await fetchByNames(names);
    const find = n => found.get(n.toLowerCase());
    const missing = [...new Set(names.filter(n => !find(n)))];
    const entries = parsed.cards.map(e => ({ card: find(e.name), qty: e.qty }));
    await apply({ parsed, find, missing, entries });
  } catch (e) {
    setMsg(msg, e.message, true);
  } finally { btn.disabled = false; }
}

function applyList() {
  return importList('listText', 'listMsg', 'listApply', ({ parsed, find, missing, entries }) => {
    const commanders = parsed.commanders.length ? parsed.commanders.map(find).filter(Boolean).slice(0, 2) : state.commanders;
    if (!commanders.length) throw new Error('A valid commander is required (add a "Commander" heading).');
    if (commanders.length === 2 && !canPair(commanders[0], commanders[1])) throw new Error('Those two commanders cannot be paired.');
    const { cards, dupes } = buildCards(entries, new Set(commanders.map(c => c.id)));
    Object.assign(state, { commanders, cards });
    refreshDeck(true);
    const notes = [];
    if (missing.length) notes.push(`Not found: ${missing.join(', ')}`);
    if (dupes) notes.push(`${dupes} duplicate(s) skipped (copy limit)`);
    if (notes.length) { setMsg('listMsg', `Imported. ${notes.join('. ')}.`); $('listText').value = exportText(); }
    else listDlg.close();
  });
}

$('listBtn').addEventListener('click', () => {
  $('listText').value = exportText();
  setMsg('listMsg', '');
  listDlg.showModal();
});
$('listApply').addEventListener('click', applyList);
bindCopy('listCopy', 'listText', 'Copy');

const newDlg = $('newDialog');
const draft = { card: null, partner: null, target: 'cmd', token: 0, importText: '', imported: [] };

const DRAFT_HINT = 'Search for a commander above to get started.';
function restoreDraftPreview() {
  const selected = (draft.target === 'partner' && draft.partner) || draft.card;
  if (!selected) { if (draftPreview.card) draftPreview.clear(DRAFT_HINT); }
  else if (selected !== draftPreview.card) draftPreview.show(selected);
}

function updateDraftUi() {
  const canPartner = draft.card && pairQuery(draft.card) !== null;
  $('tabPartner').hidden = !canPartner;
  $('tabCmd').parentElement.hidden = !canPartner;
  $('tabCmd').textContent = draft.card ? `Commander: ${draft.card.name}` : 'Commander';
  $('tabPartner').textContent = draft.partner ? `Partner: ${draft.partner.name}` : 'Partner / Background (optional)';
  $('tabCmd').classList.toggle('active', draft.target === 'cmd');
  $('tabPartner').classList.toggle('active', draft.target === 'partner');
  $('newSearch').placeholder = draft.target === 'cmd' ? 'Search for a commander' : 'Search for a partner or background';
  $('newImport').textContent = draft.imported.length ? `Import cards (${draft.imported.length})` : 'Import cards';
  $('newCreate').disabled = !draft.card;
}

function setDraftTarget(t) {
  draft.target = t;
  $('newSearch').value = '';
  updateDraftUi();
  restoreDraftPreview();
  if (t === 'partner') { $('newSearch').focus(); refreshNewDrop(); } else setNewDrop(false);
}

function openNewDeck() {
  Object.assign(draft, { card: null, partner: null, target: 'cmd', importText: '', imported: [] });
  $('newName').value = '';
  $('newSearch').value = '';
  $('newVis').value = 'public';
  $('newVis').hidden = !signedIn();
  updateDraftUi();
  setNewDrop(false);
  draftPreview.clear(DRAFT_HINT);
  newDlg.showModal();
  $('newName').focus();
}

const setNewDrop = open => $('newDrop').classList.toggle('open', open);
const newDropWanted = () => !!$('newSearch').value.trim() || draft.target === 'partner';
function refreshNewDrop() {
  const want = newDropWanted();
  setNewDrop(want);
  if (want) searchNewCommander(); else { ++draft.token; draft.searched = null; $('newResults').innerHTML = ''; setMsg('newMsg', ''); }
}

async function searchNewCommander() {
  const second = draft.target === 'partner' && draft.card;
  setMsg('newMsg', 'Searching...');
  const token = ++draft.token;
  try {
    const text = $('newSearch').value.trim();
    const list = (await searchCommanders(second || null, text)).slice(0, 80);
    if (token !== draft.token) return;
    draft.searched = text;
    const picked = second ? draft.partner : draft.card;
    setMsg('newMsg', list.length ? '' : 'No legal matches found.');
    $('newResults').innerHTML = list.map((c, i) => `<div class="row${i === 0 ? ' top' : ''}${picked?.id === c.id ? ' sel' : ''}" data-id="${c.id}">
      <span class="nm">${esc(c.name)}</span>
      <span class="cost">${identitySymbols(c.color_identity)}</span></div>`).join('');
  } catch (e) {
    if (token === draft.token) setMsg('newMsg', e.message, true);
  }
}

$('newBtn').addEventListener('click', openNewDeck);
const onNewSearch = debounce(refreshNewDrop, 300);
$('newSearch').addEventListener('input', () => {
  if (!newDropWanted()) { onNewSearch.cancel(); return refreshNewDrop(); }
  setNewDrop(true);
  onNewSearch();
});
$('newSearch').addEventListener('focus', () => { if (newDropWanted()) refreshNewDrop(); });
$('newSearch').addEventListener('keydown', async e => {
  if (e.key === 'Escape' && $('newDrop').classList.contains('open')) { e.preventDefault(); return setNewDrop(false); }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  onNewSearch.cancel();
  if (draft.searched !== $('newSearch').value.trim()) await searchNewCommander();
  const top = $('newResults').querySelector('.row');
  if (top) pickDraft(cache.get(top.dataset.id));
});
$('newSearchBox').addEventListener('focusout', e => { if (!$('newSearchBox').contains(e.relatedTarget)) setNewDrop(false); });
$('newDrop').addEventListener('mousedown', e => e.preventDefault());
$('tabCmd').addEventListener('click', () => setDraftTarget('cmd'));
$('tabPartner').addEventListener('click', () => setDraftTarget('partner'));

hoverPreview($('newResults'), draftPreview, restoreDraftPreview);
$('newResults').addEventListener('click', e => {
  const row = e.target.closest('[data-id]');
  if (row) pickDraft(cache.get(row.dataset.id));
});
function pickDraft(c) {
  if (!c) return;
  if (draft.target === 'partner') draft.partner = draft.partner?.id === c.id ? null : c;
  else {
    draft.card = c;
    if (draft.partner && !canPair(c, draft.partner)) draft.partner = null;
  }
  onNewSearch.cancel();
  $('newSearch').value = '';
  setNewDrop(false);
  updateDraftUi();
  draftPreview.show(c);
}

$('newCreate').addEventListener('click', () => {
  if (!draft.card) return;
  const commanders = draft.partner ? [draft.card, draft.partner] : [draft.card];
  newDlg.close();
  const { cards } = buildCards(draft.imported, new Set(commanders.map(c => c.id)));
  createDeck($('newName').value.trim() || 'Untitled Deck', commanders, cards, $('newVis').hidden ? 'private' : $('newVis').value);
});

const importDlg = $('newImportDialog');

function applyNewImport() {
  return importList('newImportText', 'newImportMsg', 'newImportApply', ({ parsed, find, missing, entries }) => {
    if (!draft.card && parsed.commanders.length) {
      const [first, second] = parsed.commanders.map(find).filter(Boolean);
      if (first) {
        draft.card = first;
        draft.partner = second && canPair(first, second) ? second : null;
        setDraftTarget('cmd');
      }
    }
    draft.importText = $('newImportText').value;
    draft.imported = entries.filter(e => e.card);
    updateDraftUi();
    if (missing.length) setMsg('newImportMsg', `Not found: ${missing.join(', ')}. The rest will be added when the deck is created.`, true);
    else importDlg.close();
  });
}

$('newImport').addEventListener('click', () => {
  $('newImportText').value = draft.importText;
  setMsg('newImportMsg', '');
  importDlg.showModal();
});
$('newImportClear').addEventListener('click', () => {
  $('newImportText').value = '';
  draft.importText = ''; draft.imported = [];
  setMsg('newImportMsg', '');
  updateDraftUi();
});
$('newImportApply').addEventListener('click', applyNewImport);

function setSearchEnabled() {
  const on = state.commanders.length > 0;
  $('searchInput').disabled = !on;
  $('searchInput').placeholder = on ? 'Search for cards to add to the deck' : 'Create a deck to start searching';
}

const cloudTimers = new Map();
const lastPushed = new Map();
let sharedInfo = null, sharedTok = 0, sharedId = null;

const rowSig = row => JSON.stringify({ ...row, updated_at: 0 });
const setSync = (text, bad) => { setMsg('syncState', text, bad); $('syncState').title = text; };

function updateAuthUi() {
  $('accountBtn').hidden = !signedIn();
  $('loginBtn').hidden = !canSignIn();
  document.querySelectorAll('#home [data-login]').forEach(b => { b.hidden = !canSignIn(); });
  $('logoutBtn').hidden = !Cloud.user;
  updateCopyBtn();
}

function updateCopyBtn() {
  if (!sharedInfo) return;
  const own = Cloud.user?.id === sharedInfo.ownerId;
  $('copyBtn').textContent = own ? 'Open in editor' : 'Copy to my decks';
}

function queueCloud(id) {
  if (!Cloud.user) return;
  clearTimeout(cloudTimers.get(id));
  cloudTimers.set(id, setTimeout(() => pushNow(id), 1500));
}

function flushDeck(id) {
  if (!Cloud.user) return;
  clearTimeout(cloudTimers.get(id));
  pushNow(id);
}

async function pushNow(id) {
  cloudTimers.delete(id);
  const d = decks[id];
  if (!d || !Cloud.user || d.owner !== Cloud.user.id) return;
  const row = Cloud.toRow(d), sig = rowSig(row);
  if (lastPushed.get(id) === sig) return;
  setSync('Saving...');
  try {
    await Cloud.pushRow(row);
    lastPushed.set(id, sig);
    setSync('Saved online');
  } catch (e) {
    setSync('Online save failed, retrying', true);
    cloudTimers.set(id, setTimeout(() => pushNow(id), 15000));
  }
}

async function hydrate(row) {
  const ids = [...new Set([...row.commanders, ...Object.keys(row.cards)])];
  await collection(ids.filter(id => !cache.has(id)).map(id => ({ id })));
  const cards = {};
  for (const [id, qty] of Object.entries(row.cards)) if (cache.has(id)) cards[id] = { card: cache.get(id), qty };
  return {
    id: row.id, name: row.name, description: row.description, visibility: row.visibility,
    commanders: row.commanders.map(id => cache.get(id)).filter(Boolean), cards, sort: row.sort, bracket: row.bracket ?? undefined,
    updated: Date.parse(row.updated_at) || Date.now(),
  };
}

const SYNC_RETRY_MS = 5000, SYNC_RETRIES = 4;
let syncRetries = 0, syncRetryTimer = 0;
async function syncDown(askUpload) {
  const user = Cloud.user;
  if (!user) return;
  clearTimeout(syncRetryTimer);
  setSync('Syncing...');
  try {
    const rows = await Cloud.listDecks();
    const incoming = rows.filter(row => {
      const local = decks[row.id];
      if (local && local.owner !== user.id) return false;
      return !local || (local.updated < Date.parse(row.updated_at) - 1000 && state.id !== row.id);
    });
    const need = [...new Set(incoming.flatMap(r => [...r.commanders, ...Object.keys(r.cards)]))].filter(id => !cache.has(id));
    let lookupFailed = false;
    if (need.length) {
      try { await collection(need.map(id => ({ id }))); } catch { lookupFailed = true; }
    }
    const cached = row => [...row.commanders, ...Object.keys(row.cards)].every(id => cache.has(id));
    let waiting = 0;
    for (const row of incoming) {
      if (lookupFailed && !cached(row)) { waiting++; continue; }
      const d = { ...(await hydrate(row)), owner: user.id };
      decks[row.id] = d;
      lastPushed.set(row.id, rowSig(Cloud.toRow(d)));
    }
    for (const row of rows) {
      const local = decks[row.id];
      if (local && local.owner === user.id && local.updated > Date.parse(row.updated_at) + 1000) queueCloud(row.id);
    }
    const remote = new Set(rows.map(r => r.id));
    Object.values(decks).forEach(d => { if (d.owner === user.id && !remote.has(d.id)) queueCloud(d.id); });
    const guest = Object.values(decks).filter(d => !d.owner);
    const n = guest.length;
    if (askUpload && n && confirm(`Found ${plural(n, 'locally cached deck')}. Upload ${plural(n, 'deck')} saved in this browser to your SparkRitual account?`)) {
      guest.forEach(d => { d.owner = user.id; queueCloud(d.id); });
    }
    writeDecks();
    if (bodyIs('home')) renderHome();
    if (bodyIs('shared') && sharedId && decks[sharedId] && deckVisible(decks[sharedId])) route();
    if (waiting && syncRetries < SYNC_RETRIES) {
      syncRetries++;
      setSync(`${plural(waiting, 'deck')} still loading, retrying...`, true);
      syncRetryTimer = setTimeout(() => syncDown(false), SYNC_RETRY_MS * syncRetries);
    } else {
      syncRetries = 0;
      setSync(waiting ? `${plural(waiting, 'deck')} couldn't load from Scryfall. Reload to try again.` : 'Synced', !!waiting);
    }
  } catch (e) { setSync('Sync failed: ' + e.message, true); }
}

function signedOutCleanup() {
  lastPushed.clear();
  cloudTimers.forEach(clearTimeout);
  cloudTimers.clear();
  const mine = Object.keys(decks).filter(id => decks[id].owner);
  mine.forEach(id => delete decks[id]);
  if (mine.length) writeDecks();
  setSync('');
  if (bodyIs('shared')) return;
  if (bodyIs('account')) { go('decks/personal', true); return; }
  if (state.id && !decks[state.id]) {
    state.id = null;
    go('decks/personal', true);
  } else if (bodyIs('home')) renderHome();
}

function leaveViewer() {
  document.body.classList.remove('shared', 'profile');
  setPage('account', false);
  setPage('login', false);
  setPage('welcome', false);
  DOC_PAGES.forEach(id => setPage(id, false));
  sharedInfo = null;
  sharedId = null;
  viewing = null;
  sharedTok++;
  profileTok++;
  setTabTitle();
}

let profileTok = 0;
const profileCache = new Map();

function setProfileTabTitle() {
  const text = viewing.notFound ? 'Player not found' : `${viewing.owner || viewing.name}'s decks`;
  setTabTitle(text);
}

async function openProfile(name) {
  persist();
  leaveViewer();
  const tok = ++profileTok, key = name.toLowerCase();
  state.id = null;
  document.body.classList.add('home', 'profile');
  viewing = profileCache.get(key) || { name, decks: null };
  if (!viewing.decks) showLoading();
  setProfileTabTitle();
  homeSel = 0;
  homeList = [];
  renderHome();
  if (viewing.decks) return hideLoading();
  try {
    await Cloud.ready;
    if (!Cloud.enabled) throw new Error('Online decks are not set up on this site.');
    const p = await Cloud.getProfile(name);
    if (!p) {
      if (tok !== profileTok) return;
      viewing = { name, decks: null, notFound: true, error: `There's no public page for "${name}". The name may be wrong, or this player keeps their decks hidden.` };
      setProfileTabTitle(); renderHome(); hideLoading();
      return;
    }
    const ids = [...new Set(p.decks.flatMap(r => [...r.commanders, ...Object.keys(r.cards)]))].filter(id => !cache.has(id));
    await collection(ids.map(id => ({ id })));
    const list = (await Promise.all(p.decks.map(r => hydrate(r).catch(() => null)))).filter(Boolean);
    if (tok !== profileTok) return;
    viewing = { name, owner: p.owner, ownerId: p.owner_id, decks: list };
    profileCache.set(key, viewing);
  } catch (e) {
    if (tok !== profileTok) return;
    viewing = { name, decks: null, error: e.message };
  }
  setProfileTabTitle();
  renderHome();
  coverReady().then(hideLoading);
}

async function openShared(id) {
  persist();
  leaveViewer();
  sharedId = id;
  const tok = ++sharedTok;
  showLoading();
  document.body.classList.remove('home');
  document.body.classList.add('shared');
  state.id = null;
  $('deckTitle').textContent = 'Loading deck...';
  $('sharedDesc').textContent = '';
  $('deckList').innerHTML = spinnerHtml('Loading deck...');
  $('commanderSlots').innerHTML = $('deckStatus').innerHTML = '';
  try {
    await Cloud.ready;
    if (!Cloud.enabled) throw new Error('Online decks are not set up on this site.');
    const row = await Cloud.getDeck(id);
    if (!row) throw new Error('This deck was not found, or it is private.');
    const d = await hydrate(row);
    if (tok !== sharedTok) return;
    Object.assign(state, { id: null, name: d.name, description: d.description, visibility: d.visibility, commanders: d.commanders, cards: d.cards, sort: d.sort || 'type', bracket: d.bracket });
    sharedInfo = { source: d, owner: row.owner, ownerId: row.owner_id };
    setTabTitle(d.name);
    const profile = `users/${encodeURIComponent(row.owner)}`;
    $('deckTitle').innerHTML = `${esc(d.name)} by <a class="owner-link" href="${esc(hrefFor(profile))}" data-route="${esc(profile)}" title="View ${esc(row.owner)}'s decks">${esc(row.owner)}</a>`;
    $('sharedDesc').textContent = d.description || '';
    resetBuilder();
    updateCopyBtn();
    revealDeck();
  } catch (e) {
    if (tok !== sharedTok) return;
    $('deckTitle').textContent = 'Deck unavailable';
    setTabTitle('Deck unavailable');
    $('deckList').innerHTML = `<div class="msg err">${esc(e.message)}</div>`;
    hideLoading();
  }
}

$('deckTitle').addEventListener('click', e => {
  const a = e.target.closest('a[data-route]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
  e.preventDefault();
  go(a.dataset.route);
});

$('copyBtn').addEventListener('click', () => {
  const s = sharedInfo;
  if (!s) return;
  const own = Cloud.user?.id === s.ownerId;
  const id = own ? s.source.id : newId();
  if (!decks[id]) {
    const d = structuredClone(s.source);
    Object.assign(d, { id, name: own ? d.name : `${d.name} (copy)`, visibility: own ? d.visibility : 'private', owner: Cloud.user?.id, updated: Date.now() });
    decks[id] = d;
    writeDecks();
    if (d.owner) queueCloud(id);
  }
  gotoDeck(id);
});

const homeLink = document.querySelector('.topbar h1 a');
homeLink.href = hrefFor('decks/personal');
homeLink.addEventListener('click', e => {
  e.preventDefault();
  go('decks/personal', currentPath() === 'decks/personal');
});

const sideNav = $('sideNav');
$('menuBtn').addEventListener('click', () => {
  deckMenu.close();
  sideNav.showModal();
  $('menuBtn').setAttribute('aria-expanded', 'true');
});
sideNav.addEventListener('close', () => $('menuBtn').setAttribute('aria-expanded', 'false'));
const SIDE_NAV_OUT_MS = 200;
function dismissSideNav() {
  if (!sideNav.open || sideNav.classList.contains('closing')) return;
  if (reducedMotion.matches) return sideNav.close();
  sideNav.classList.add('closing');
  const finish = once(() => {
    sideNav.classList.remove('closing');
    sideNav.close();
  });
  sideNav.addEventListener('animationend', finish, { once: true });
  setTimeout(finish, SIDE_NAV_OUT_MS + 100);
}
sideNav.addEventListener('cancel', e => { e.preventDefault(); dismissSideNav(); });
sideNav.addEventListener('click', e => {
  if (e.target === sideNav) return dismissSideNav();
  if (e.target.closest('[data-close]')) { e.stopPropagation(); return dismissSideNav(); }
  if (e.target.closest('.side-nav-item')) sideNav.close();
}, true);

store.set('sparkritual.theme', null);
paintBackdrop();

const loginMsg = (t, bad) => setMsg('loginMsg', t, bad);
let loginNotice = null;

function setPage(id, on) {
  document.body.classList.toggle(id, on);
  $(id).hidden = !on;
  if (on) { setBackdrop([]); setTabTitle(PAGE_TITLES[id]); }
  if (on && FOOTER_PAGES.includes(id)) { $(id).appendChild(siteFooter); siteFooter.hidden = false; }
}
const DOC_PAGES = ['about', 'terms', 'privacy'];
const FOOTER_PAGES = ['login', 'account', ...DOC_PAGES];
const siteFooter = $('siteFooter');
siteFooter.querySelectorAll('a[data-route]').forEach(a => {
  a.href = hrefFor(a.dataset.route);
  a.addEventListener('click', e => { e.preventDefault(); go(a.dataset.route); });
});

function showDocPage(id) {
  persist();
  state.id = null;
  document.body.classList.remove('home');
  setPage(id, true);
  $(id).scrollTop = 0;
}

function requireLogin(msg, bad) {
  loginNotice = msg ? [msg, bad] : null;
  go('login', true);
}

async function showLogin() {
  persist();
  state.id = null;
  document.body.classList.remove('home');
  setPage('login', true);
  loginMsg(...(loginNotice || ['']));
  loginNotice = null;
  setOAuthBusy(false);
  await Cloud.ready;
  if (!bodyIs('login')) return;
  if (Cloud.user || !Cloud.enabled) go('decks/personal', true);
}

function showWelcome() {
  persist();
  state.id = null;
  document.body.classList.remove('home');
  setPage('welcome', true);
}
$('welcomeLogin').addEventListener('click', () => go('login'));
$('welcomeStart').addEventListener('click', () => go('decks/personal'));

$('accountBtn').addEventListener('click', () => go('account'));
$('aboutBtn').addEventListener('click', () => go('about'));
$('termsBtn').addEventListener('click', () => go('terms'));
$('privacyBtn').addEventListener('click', () => go('privacy'));
$('loginBtn').addEventListener('click', () => go('login'));
$('logoutBtn').addEventListener('click', async () => {
  for (const id of [...cloudTimers.keys()]) { clearTimeout(cloudTimers.get(id)); await pushNow(id); }
  try { await Cloud.signOut(); } catch (e) { alert(`Sign-out failed: ${e.message}`); }
});

const oauthBtns = $('login').querySelectorAll('[data-provider]');
const setOAuthBusy = on => oauthBtns.forEach(x => { x.disabled = on; });
const SIGNIN_KEY = 'sparkritual-signin', SIGNIN_RETRY_KEY = 'sparkritual-signin-retry';
async function startSignIn(provider) {
  session.set(SIGNIN_KEY, provider);
  await Cloud.signInOAuth(provider);
}
oauthBtns.forEach(b => b.addEventListener('click', async () => {
  setOAuthBusy(true);
  loginMsg('Redirecting...');
  session.set(SIGNIN_RETRY_KEY, null);
  try { await startSignIn(b.dataset.provider); }
  catch (e) {
    session.set(SIGNIN_KEY, null);
    setOAuthBusy(false); loginMsg(e.message, true);
  }
}));

const PROVIDERS = { google: 'Google', discord: 'Discord' };
const LINKING_KEY = 'sparkritual-linking';
const NAME_HINT = 'Shown on decks you share.';
const acctMsg = (t, bad) => setMsg('acctMsg', t, bad);
const linkMsg = (t, bad) => setMsg('acctLinkMsg', t, bad);
let acctSaved = null;
let acctNotice = null;
let nameOk = true, nameTimer = 0, nameTok = 0, linkTok = 0;

async function showAccount() {
  persist();
  state.id = null;
  document.body.classList.remove('home');
  setPage('account', true);
  await Cloud.ready;
  if (!bodyIs('account')) return;
  if (!Cloud.user) {
    if (Cloud.enabled) requireLogin('Sign in to see your account settings.'); else go('decks/personal', true);
    return;
  }
  loadAccountForm();
  linkMsg(...(acctNotice || ['']));
  acctNotice = null;
  renderLinks();
}

const acctForm = () => ({
  display_name: $('acctName').value.trim(),
  decks_visible: document.querySelector('input[name="acctVis"]:checked')?.value !== '0',
});
function acctChanges() {
  const form = acctForm(), changes = {};
  for (const k in form) if (form[k] !== acctSaved[k]) changes[k] = form[k];
  return changes;
}
function updateAcctActions() {
  const dirty = Object.keys(acctChanges()).length > 0;
  $('acctSave').disabled = !dirty || !nameOk;
  $('acctDiscard').disabled = !dirty;
}
function setNameMsg(text, state) {
  setMsg('acctNameMsg', text, state === 'bad');
  $('acctNameMsg').classList.toggle('ok', state === 'ok');
}
function loadAccountForm() {
  acctSaved = { display_name: Cloud.profile?.display_name || '', decks_visible: Cloud.profile?.decks_visible !== false };
  $('acctName').value = acctSaved.display_name;
  document.querySelector(`input[name="acctVis"][value="${acctSaved.decks_visible ? 1 : 0}"]`).checked = true;
  $('acctEmail').textContent = Cloud.user.email ? `Signed in as ${Cloud.user.email}` : '';
  const pub = acctSaved.decks_visible && !!acctSaved.display_name;
  $('acctPublic').hidden = !pub;
  $('acctPublicLink').value = pub ? hrefFor(`users/${encodeURIComponent(acctSaved.display_name)}`) : '';
  clearTimeout(nameTimer);
  nameTok++;
  nameOk = true;
  setNameMsg(NAME_HINT);
  acctMsg('');
  updateAcctActions();
}

$('acctName').addEventListener('input', () => {
  clearTimeout(nameTimer);
  const tok = ++nameTok, name = $('acctName').value.trim();
  if (name === acctSaved.display_name) { nameOk = true; setNameMsg(NAME_HINT); }
  else if (!Cloud.validName(name)) { nameOk = false; setNameMsg(Cloud.NAME_RULE, 'bad'); }
  else {
    nameOk = false;
    setNameMsg('Checking availability...');
    nameTimer = setTimeout(async () => {
      let free;
      try { free = await Cloud.nameAvailable(name); }
      catch (e) { if (tok === nameTok) setNameMsg(`Couldn't check this name: ${e.message}`, 'bad'); return; }
      if (tok !== nameTok) return;
      nameOk = free;
      setNameMsg(free ? `"${name}" is available.` : `"${name}" is already taken.`, free ? 'ok' : 'bad');
      updateAcctActions();
    }, 400);
  }
  updateAcctActions();
});
$('acctName').addEventListener('keydown', e => { if (e.key === 'Enter' && !$('acctSave').disabled) $('acctSave').click(); });
document.querySelectorAll('input[name="acctVis"]').forEach(r => r.addEventListener('change', updateAcctActions));

$('acctSave').addEventListener('click', async () => {
  const changes = acctChanges();
  if (!Object.keys(changes).length || !nameOk) return;
  $('acctSave').disabled = $('acctDiscard').disabled = true;
  acctMsg('Saving...');
  try {
    await Cloud.updateProfile(changes);
    loadAccountForm();
    updateAuthUi();
    acctMsg('Saved.');
  } catch (e) {
    acctMsg(e.message, true);
    if ('display_name' in changes && /taken/.test(e.message)) { nameOk = false; setNameMsg(e.message, 'bad'); }
    updateAcctActions();
  }
});
$('acctDiscard').addEventListener('click', loadAccountForm);
bindCopy('acctPublicCopy', 'acctPublicLink', 'Copy link');

async function renderLinks() {
  const box = $('authLinks'), tok = ++linkTok;
  box.innerHTML = spinnerHtml();
  let ids;
  try { ids = await Cloud.identities(); }
  catch (e) { if (tok === linkTok) box.innerHTML = `<div class="msg err">${esc(e.message)}</div>`; return; }
  if (tok !== linkTok) return;
  box.innerHTML = Object.entries(PROVIDERS).map(([p, label]) => {
    const id = ids.find(i => i.provider === p);
    const detail = id ? (id.identity_data?.email || 'Linked') : 'Not linked';
    const btn = !id ? `<button data-link="${p}">Link</button>`
      : ids.length < 2 ? '<button disabled title="This is your only sign-in method">Unlink</button>'
      : `<button data-unlink="${p}">Unlink</button>`;
    return `<div class="link-row"><svg aria-hidden="true"><use href="#ico-${p}"/></svg>`
      + `<span class="who">${label}<small>${esc(detail)}</small></span>${btn}</div>`;
  }).join('');
}

$('authLinks').addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b) return;
  const { link, unlink } = b.dataset;
  if (link) {
    if (Object.keys(acctChanges()).length && !confirm('Linking leaves this page. Your unsaved changes will be lost. Continue?')) return;
    $('authLinks').querySelectorAll('button').forEach(x => { x.disabled = true; });
    linkMsg('Redirecting...');
    session.set(LINKING_KEY, link);
    try { await Cloud.linkOAuth(link); }
    catch (err) { linkMsg(err.message, true); renderLinks(); }
  } else if (unlink) {
    if (!confirm(`Unlink ${PROVIDERS[unlink]}? You won't be able to sign in with it until you link it again.`)) return;
    b.disabled = true;
    try {
      const id = (await Cloud.identities()).find(i => i.provider === unlink);
      if (id) await Cloud.unlink(id);
      linkMsg(`${PROVIDERS[unlink]} unlinked.`);
    } catch (err) { linkMsg(err.message, true); }
    renderLinks();
  }
});

window.addEventListener('pageshow', e => {
  if (!e.persisted) return;
  setOAuthBusy(false);
  loginMsg('');
  session.set(LINKING_KEY, null);
  if (bodyIs('account') && Cloud.user) { linkMsg(''); renderLinks(); }
});

const OLD_ORIGIN = 'https://sparkritual.io', MIGRATED_KEY = 'sparkritual.migrated', MIGRATE_TRIES = 3, MIGRATE_WAIT_MS = 4000;
function migrateFromApex() {
  const tries = +(store.get(MIGRATED_KEY) || 0);
  if (location.origin !== 'https://www.sparkritual.io' || store.get(MIGRATED_KEY) === 'done' || tries >= MIGRATE_TRIES) return Promise.resolve(false);
  return new Promise(resolve => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    const finish = data => {
      clearTimeout(timer);
      removeEventListener('message', onMessage);
      frame.remove();
      if (!data) { store.set(MIGRATED_KEY, String(tries + 1)); return resolve(false); }
      store.set(MIGRATED_KEY, 'done');
      resolve(mergeOldData(data));
    };
    const onMessage = e => {
      if (e.origin !== OLD_ORIGIN || e.source !== frame.contentWindow || e.data?.type !== 'sparkritual-migrate') return;
      const d = e.data.data;
      finish(d && typeof d === 'object' ? d : {});
    };
    const timer = setTimeout(() => finish(null), MIGRATE_WAIT_MS);
    addEventListener('message', onMessage);
    frame.src = `${OLD_ORIGIN}/migrate.html`;
    document.body.appendChild(frame);
  });
}
function mergeOldData(data) {
  let changed = false;
  for (const [k, v] of Object.entries(data)) {
    if (typeof v !== 'string' || !k.startsWith('sparkritual.') || k === MIGRATED_KEY) continue;
    if (k === DECKS_KEY) {
      let old, mine;
      try { old = JSON.parse(v) || {}; mine = JSON.parse(store.get(DECKS_KEY)) || {}; } catch { continue; }
      for (const [id, d] of Object.entries(old)) {
        if (!d || typeof d !== 'object') continue;
        if (!mine[id] || (d.updated || 0) > (mine[id].updated || 0)) { mine[id] = d; changed = true; }
      }
      if (changed) store.set(DECKS_KEY, JSON.stringify(mine));
    } else if (store.get(k) === null) { store.set(k, v); changed = true; }
  }
  return changed;
}

const booted = migrateFromApex().then(moved => {
  if (moved && !/[?&#](code|error|access_token)=/.test(location.href)) { location.reload(); return new Promise(() => {}); }
  loadDecks();
  route();
});
Cloud.onAuth(async user => {
  await booted;
  updateAuthUi();
  if (user && bodyIs('login')) go('decks/personal', true);
  if (user) await syncDown(true); else signedOutCleanup();
});
Cloud.ready.then(async () => {
  await booted;
  const signInProvider = session.take(SIGNIN_KEY), retried = session.take(SIGNIN_RETRY_KEY) === '1';
  if (Cloud.enabled && !Cloud.user && Cloud.signInReturn && signInProvider && !retried) {
    session.set(SIGNIN_RETRY_KEY, '1');
    try { await startSignIn(signInProvider); return; } catch { session.set(SIGNIN_KEY, null);  }
  }
  updateAuthUi();
  cloudChecked = true;
  if (!Cloud.user) {
    if (bodyIs('home')) renderHome();
    else if (state.id && decks[state.id] && !deckVisible(decks[state.id])) route();
  }
  if (!currentPath()) go('decks/personal', true);
  await syncDown(!!signInProvider);
  finishBoot();
  const linking = session.take(LINKING_KEY);
  if (!Cloud.enabled) return;
  if (!Cloud.user) {
    if (Cloud.authError) requireLogin(`Sign-in failed: ${Cloud.authError}`, true);
    return;
  }
  if (Cloud.authError) acctNotice = [`Linking failed: ${Cloud.authError}`, true];
  else if (linking) {
    const ids = await Cloud.identities().catch(() => []);
    if (ids.some(i => i.provider === linking)) acctNotice = [`${PROVIDERS[linking] || linking} linked. You can now sign in with it.`];
  }
  if (!acctNotice) return;
  if (bodyIs('account')) { linkMsg(...acctNotice); acctNotice = null; }
  else go('account');
});
