'use strict';

/* Deck rules: commander pairing, color identity and the bracket estimate.
   Loaded before app.js; uses state, WUBRG, scry and friends from there only when called. */

// Memoize a pure function of an object (card or deck) for that object's lifetime.
const memo = fn => { const m = new WeakMap(); return o => { let v = m.get(o); if (v === undefined) m.set(o, v = fn(o)); return v; }; };

/* ---------- Commander / partner rules ---------- */

const hasKw = (c, k) => c.keywords.some(keyword => keyword.toLowerCase() === k.toLowerCase());
const isBackground = c => /\bBackground\b/.test(c.type_line);
const isDoctor = c => /Time Lord Doctor/.test(c.type_line);
const partnerWithName = c => hasKw(c, 'Partner with') ? (c.oracle_text.match(/Partner with ([^\n(]+)/) || [])[1]?.trim() : null;

function canPair(a, b) {
  if (a.id === b.id) return false;
  if (hasKw(a, 'Partner') && hasKw(b, 'Partner')) return true;
  const pa = partnerWithName(a), pb = partnerWithName(b);
  if (pa && pa === b.name) return true;
  if (pb && pb === a.name) return true;
  if (hasKw(a, 'Choose a Background') && isBackground(b)) return true;
  if (hasKw(b, 'Choose a Background') && isBackground(a)) return true;
  if (hasKw(a, 'Friends forever') && hasKw(b, 'Friends forever')) return true;
  if (isDoctor(a) && hasKw(b, "Doctor's companion")) return true;
  if (isDoctor(b) && hasKw(a, "Doctor's companion")) return true;
  return false;
}

function pairQuery(a) {
  const parts = [];
  if (hasKw(a, 'Partner')) parts.push('keyword:partner');
  const pw = partnerWithName(a);
  if (pw) parts.push(`!"${pw}"`);
  if (hasKw(a, 'Choose a Background')) parts.push('t:background');
  if (isBackground(a)) parts.push('keyword:"choose a background"');
  if (hasKw(a, 'Friends forever')) parts.push('keyword:"friends forever"');
  if (isDoctor(a)) parts.push(`keyword:"doctor's companion"`);
  if (hasKw(a, "Doctor's companion")) parts.push('t:"time lord doctor"');
  return parts.length ? `(${parts.join(' or ')})` : null;
}

// Legal commanders (no `first`), or cards that can pair with `first`, optionally filtered by name.
async function searchCommanders(first, text) {
  const q = (first ? `f:commander ${pairQuery(first)}` : 'is:commander -t:background') + nameClause(text);
  const { data } = await scry(searchUrl(q));
  return first ? data.filter(c => canPair(first, c)) : data;
}

// Combined color identity of a set of commanders, in WUBRG order.
const identityOf = commanders => {
  const set = new Set(commanders.flatMap(c => c.color_identity || []));
  return [...WUBRG].filter(x => set.has(x));
};

let identityKey = '', identityCache = [];
function identity() {
  const key = state.commanders.map(c => c.id).join();
  if (key !== identityKey) { identityCache = identityOf(state.commanders); identityKey = key; }
  return identityCache;
}

const inIdentity = c => c.color_identity.every(x => identity().includes(x));

function secondSlotAvailable() {
  return state.commanders.length === 1 && pairQuery(state.commanders[0]) !== null;
}

/* ---------- Bracket estimate ---------- */

const BRACKET_NAMES = { 1: 'Exhibition', 2: 'Core', 3: 'Upgraded', 4: 'Optimized', 5: 'cEDH' };
const GC_ICON = '<span class="gc" title="Game Changer">&#9670;</span>';
const LAND_WORDS = /\b(land|plains|island|swamp|mountain|forest)\b/i;

function isTutor(text) {
  const m = text.match(/search your library for ([^.]*)/i);
  return !!m && !/\bnamed\b/i.test(m[1]) && !LAND_WORDS.test(m[1]);
}

// The regex tests only depend on the card, so they run once per card object.
const cardFlags = memo(card => {
  const t = card.oracle_text;
  return {
    extra: /takes? an extra turn|extra turns? after this one/i.test(t),
    mld: /destroy (all|each) lands?|each player sacrifices? [^.]*lands?/i.test(t),
    tutor: isTutor(t),
  };
});

// Commanders count as one copy each alongside the deck's { card, qty } entries.
const deckEntries = (commanders = [], cards = {}) => [...commanders.map(card => ({ card, qty: 1 })), ...Object.values(cards)];
const allCards = (commanders, cards) => deckEntries(commanders, cards).map(e => e.card);

// Heuristic only: counts Game Changers, extra-turn cards, mass land denial and tutors.
// embed.php has a copy of this rule for link previews (its estimateBracket): change both together.
function estimateBracket(commanders = state.commanders, cards = state.cards) {
  const gcNames = [];
  let extra = 0, mld = 0, tutors = 0;
  for (const { card, qty } of deckEntries(commanders, cards)) {
    const f = cardFlags(card);
    if (card.game_changer) gcNames.push(card.name);
    if (f.extra) extra += qty;
    if (f.mld) mld += qty;
    if (f.tutor) tutors += qty;
  }
  const gc = gcNames.length;
  let level;
  if (gc > 3) level = gc >= 6 && tutors >= 5 ? 5 : 4;
  else if (mld || extra >= 3) level = 4;
  else if (gc || extra || tutors >= 3) level = 3;
  else level = 2;
  const notes = [`${gc} Game Changer${gc === 1 ? '' : 's'}${gc ? ': ' + gcNames.join(', ') : ''}`,
    `${extra} extra-turn, ${mld} land-denial, ${tutors} tutor cards`, 'Rough estimate only'];
  return { level, gc, notes: notes.join(' | ') };
}
