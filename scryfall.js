'use strict';

/* Scryfall: card data from api.scryfall.com, normalized for the app, plus mana-symbol rendering.
   Loaded before app.js; uses API, cache and esc from there only when called. */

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
    // Ids of the tokens (and emblems) this card makes, from Scryfall's related-card links.
    tokens: (c.all_parts || []).filter(p => p.component === 'token' && p.id !== c.id).map(p => p.id),
  };
}

// Normalize raw Scryfall cards and register them for hover/click lookups.
const intern = raw => raw.map(c => { const n = normalize(c); cache.set(n.id, n); return n; });

async function scry(url) {
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 404) return { data: [], next_page: null };
    throw new Error(data.details || 'Scryfall request failed');
  }
  data.data = intern(data.data);
  return data;
}

// Batched lookup by id or name; Scryfall accepts at most 75 identifiers per request.
// Batches are spaced out (Scryfall asks for 50-100ms between requests). A failed request is tried again
// up to RETRIES times, waiting longer each time: a "too many requests" reply has no CORS headers, so it
// looks like a network error.
const BATCH_GAP_MS = 100, RETRY_MS = 1500, RETRIES = 3;
const pause = ms => new Promise(r => setTimeout(r, ms));
async function collection(identifiers) {
  const out = [];
  for (let i = 0; i < identifiers.length; i += 75) {
    if (i) await pause(BATCH_GAP_MS);
    const post = () => fetch(`${API}/cards/collection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifiers: identifiers.slice(i, i + 75) }),
    });
    let res;
    try {
      for (let attempt = 0; ; attempt++) {
        res = await post().catch(e => { if (attempt >= RETRIES) throw e; return null; });
        if (res && res.status !== 429) break;
        if (attempt >= RETRIES) break; // a last 429 falls through to the error below
        await pause(RETRY_MS * (attempt + 1));
      }
    } catch {
      // Browsers hide the real cause (offline, or a Scryfall outage reply without CORS headers).
      throw new Error("Couldn't reach Scryfall, the card database. Please try again in a few minutes.");
    }
    if (!res.ok) throw new Error(`Scryfall couldn't load the cards right now (error ${res.status}). Please try again in a few minutes.`);
    out.push(...intern((await res.json()).data));
  }
  return out;
}

const searchUrl = q => `${API}/cards/search?unique=cards&order=name&q=${encodeURIComponent(q)}`;

const symbolCache = new Map(); // mana costs and rules lines repeat constantly across renders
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
