'use strict';

function normalize(c) {
  const faceSrc = c.card_faces && c.card_faces[0].image_uris ? c.card_faces : [c];
  const faces = faceSrc.map(f => ({
    name: f.name,
    image: (f.image_uris || c.image_uris || {}).normal || '',
    small: (f.image_uris || c.image_uris || {}).small || '',
    mana_cost: f.mana_cost || '',
    type_line: f.type_line || c.type_line || '',
    oracle_text: f.oracle_text || '',
    power: f.power, toughness: f.toughness, loyalty: f.loyalty,
  }));
  const colors = c.colors || (c.card_faces && c.card_faces[0].colors) || [];
  return {
    id: c.id, name: c.name, cmc: c.cmc || 0,
    mana_cost: c.mana_cost || faces[0].mana_cost,
    type_line: c.type_line, colors,
    color_identity: c.color_identity || [],
    keywords: c.keywords || [],
    oracle_text: (c.card_faces ? c.card_faces.map(f => f.oracle_text || '').join('\n') : c.oracle_text) || '',
    faces, set: (c.set || '').toUpperCase(), set_name: c.set_name, rarity: c.rarity,
    collector: c.collector_number || '', released: c.released_at || '',
    prices: c.prices ? { usd: c.prices.usd || c.prices.usd_foil } : {},
    legal: c.legalities && c.legalities.commander,
    game_changer: !!c.game_changer,
    tokens: (c.all_parts || []).filter(p => p.component === 'token' && p.id !== c.id).map(p => p.id),
  };
}

const intern = raw => raw.map(c => { const n = normalize(c); cache.set(n.id, n); return n; });

const GAP_MS = 100, RETRY_MS = 1500, RETRIES = 3;
const pause = ms => new Promise(r => setTimeout(r, ms));
let nextSlot = 0;
async function send(request) {
  let res;
  try {
    for (let attempt = 0; ; attempt++) {
      const now = Date.now(), wait = nextSlot - now;
      nextSlot = Math.max(now, nextSlot) + GAP_MS;
      if (wait > 0) await pause(wait);
      res = await request().catch(e => { if (attempt >= RETRIES) throw e; return null; });
      if (res && res.status !== 429) return res;
      if (attempt >= RETRIES) return res;
      await pause(RETRY_MS * (attempt + 1));
    }
  } catch {
    throw new Error("Couldn't reach Scryfall, the card database. Please try again in a few minutes.");
  }
}

const SEARCH_TTL_MS = 10 * 60 * 1000, SEARCH_KEEP = 60;
const searchCache = new Map();
async function scry(url) {
  const hit = searchCache.get(url);
  if (hit && Date.now() - hit.at < SEARCH_TTL_MS) return { ...hit.data, data: [...hit.data.data] };
  const res = await send(() => fetch(url));
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 404) return { data: [], next_page: null };
    throw new Error(data.details || 'Scryfall request failed');
  }
  data.data = intern(data.data);
  searchCache.delete(url);
  searchCache.set(url, { at: Date.now(), data });
  if (searchCache.size > SEARCH_KEEP) searchCache.delete(searchCache.keys().next().value);
  return { ...data, data: [...data.data] };
}

async function collection(identifiers) {
  const out = [];
  for (let i = 0; i < identifiers.length; i += 75) {
    const res = await send(() => fetch(`${API}/cards/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: identifiers.slice(i, i + 75) }),
    }));
    if (!res.ok) throw new Error(`Scryfall couldn't load the cards right now (error ${res.status}). Please try again in a few minutes.`);
    out.push(...intern((await res.json()).data));
  }
  return out;
}

const searchUrl = q => `${API}/cards/search?unique=cards&order=name&q=${encodeURIComponent(q)}`;

const symbolCache = new Map();
function symbols(text) {
  let out = symbolCache.get(text);
  if (out === undefined) {
    out = esc(text).replace(/\{([^}]+)\}/g, (_, s) => {
      const code = s.replace('/', '');
      return `<img class="sym" alt="{${s}}" src="https://svgs.scryfall.io/card-symbols/${encodeURIComponent(code)}.svg">`;
    });
    if (symbolCache.size > 3000) symbolCache.clear();
    symbolCache.set(text, out);
  }
  return out;
}

const identitySymbols = ids => symbols(ids.length ? ids.map(x => `{${x}}`).join('') : '{C}');
const cardImg = (c, alt = c.name) => `<img loading="lazy" src="${esc(c.faces[0].small)}" alt="${esc(alt)}">`;
