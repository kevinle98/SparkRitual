<?php
/*
 * Link previews (Discord, Slack, iMessage, X...) for shared decks and public profiles.
 *
 * Those services read a page's Open Graph tags without running its JavaScript, and every SparkRitual page
 * is the same index.html filled in by app.js, so on their own every link previews alike. .htaccess sends
 * /decks/<id> and /users/<name> here instead: this looks the deck or profile up through the same public
 * Supabase calls the app uses (so a private deck, or an account set to Hidden, gets nothing more than the
 * site-wide preview), and returns index.html with the preview tags between its og markers filled in for it.
 * People get the app exactly as before; only the tags differ.
 *
 * The preview image is the art of the deck's first commander, in the printing saved in the deck: Scryfall's
 * "art crop", just the illustration without the card frame. Lookups are cached for a few minutes, since a
 * link posted in a busy channel gets fetched more than once.
 */

const CACHE_SECONDS = 600;
const SITE = 'SparkRitual';

$html = file_get_contents(__DIR__ . '/index.html');

// The Supabase project and its public (anon) key, from config.js, so they're set in one place.
$config = file_get_contents(__DIR__ . '/config.js');
preg_match("/supabaseUrl:\s*'([^']*)'/", $config, $url);
preg_match("/supabaseAnonKey:\s*'([^']*)'/", $config, $key);
$supabase = ['url' => rtrim($url[1] ?? '', '/'), 'key' => $key[1] ?? ''];

$deckId = $_GET['deck'] ?? '';
$userName = $_GET['user'] ?? '';
$tags = null;
if (preg_match('/^[A-Za-z0-9_-]{1,64}$/', $deckId) && $deckId !== 'personal') $tags = deckTags($deckId);
elseif (preg_match('/^\w{2,32}$/', $userName)) $tags = profileTags($userName);

header('Content-Type: text/html; charset=utf-8');
header('Cache-Control: no-cache'); // same as index.html itself (.htaccess)
echo $tags ? replaceTags($html, $tags) : $html;

/* ---------- Previews ---------- */

// "One-Winged Angel" / "Commander: Sephiroth, Fabled SOLDIER · Bracket 3 · by Kevin", with the first
// commander's art. The bracket is the owner's choice from Deck Settings, else the same estimate the app
// shows (estimateBracket below), worked out from the deck's cards.
function deckTags($id) {
  $deck = rpc('get_deck', ['p_id' => $id]);
  if (!$deck || empty($deck['name'])) return null;
  $cmdIds = $deck['commanders'] ?? [];
  $cardQty = array_map('intval', (array) ($deck['cards'] ?? []));
  $byId = cardsById(array_merge($cmdIds, array_keys($cardQty)));
  $commanders = array_values(array_filter(array_map(fn($cid) => $byId[$cid] ?? null, $cmdIds)));
  $bracket = !empty($deck['bracket']) ? (int) $deck['bracket'] : ($byId ? estimateBracket($cmdIds, $cardQty, $byId) : null);
  $facts = [];
  if ($commanders) $facts[] = 'Commander: ' . implode(' + ', array_column($commanders, 'name'));
  if ($bracket) $facts[] = 'Bracket ' . $bracket;
  if (!empty($deck['owner'])) $facts[] = 'by ' . $deck['owner'];
  $about = trim(preg_replace('/\s+/', ' ', $deck['description'] ?? ''));
  return [
    'title' => $deck['name'],
    'description' => implode(' · ', $facts) . ($about !== '' ? "\n" . clip($about, 200) : ''),
    'image' => $commanders[0]['art'] ?? null,
    'url' => siteUrl('decks/' . rawurlencode($id)),
  ];
}

// "Kevin's decks" / "12 Commander decks on SparkRitual", with the art of their most recently edited deck.
function profileTags($name) {
  $profile = rpc('get_profile_decks', ['p_name' => $name]);
  if (!$profile || empty($profile['owner'])) return null;
  $decks = $profile['decks'] ?? [];
  usort($decks, fn($a, $b) => strcmp($b['updated_at'] ?? '', $a['updated_at'] ?? ''));
  $first = $decks ? ($decks[0]['commanders'][0] ?? '') : '';
  $latest = $first ? (cardsById([$first])[$first] ?? null) : null;
  $n = count($decks);
  return [
    'title' => $profile['owner'] . "'s decks",
    'description' => $n ? "$n Commander " . ($n === 1 ? 'deck' : 'decks') . ' on ' . SITE . '.' : 'No decks shared yet.',
    'image' => $latest['art'] ?? null,
    'url' => siteUrl('users/' . rawurlencode($profile['owner'])),
  ];
}

// Swaps the site-wide preview tags in index.html (between the og markers) for these, and the page title.
function replaceTags($html, $t) {
  $e = fn($s) => htmlspecialchars($s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
  $title = $t['title'] . ' - ' . SITE;
  $tags = [
    '<meta property="og:site_name" content="' . SITE . '">',
    '<meta property="og:type" content="website">',
    '<meta property="og:title" content="' . $e($t['title']) . '">',
    '<meta property="og:description" content="' . $e($t['description']) . '">',
    '<meta property="og:url" content="' . $e($t['url']) . '">',
    '<meta name="description" content="' . $e($t['description']) . '">',
    '<meta name="theme-color" content="#8f5bcc">',
  ];
  if ($t['image']) {
    // A large image under the text (Discord and X read twitter:card for the size).
    $tags[] = '<meta property="og:image" content="' . $e($t['image']) . '">';
    $tags[] = '<meta name="twitter:card" content="summary_large_image">';
  }
  $block = "<!-- og:start -->\n    " . implode("\n    ", $tags) . "\n    <!-- og:end -->";
  $html = preg_replace('/<!-- og:start -->.*?<!-- og:end -->/s', $block, $html, 1);
  return preg_replace('/<title>.*?<\/title>/s', '<title>' . $e($title) . '</title>', $html, 1);
}

/* ---------- Lookups ---------- */

// A Supabase database function, called as a signed-out visitor (anon key), so only what's shared comes back.
function rpc($fn, $args) {
  global $supabase;
  if (!$supabase['url'] || !$supabase['key']) return null;
  return fetchJson("{$supabase['url']}/rest/v1/rpc/$fn", [
    'apikey: ' . $supabase['key'],
    'Authorization: Bearer ' . $supabase['key'],
    'Content-Type: application/json',
  ], json_encode($args));
}

// Cards by Scryfall id (the deck's saved printings), id => { name, art, text, game_changer }: art is the
// art crop of the front face, text the rules text of every face. One batched request per 75 cards, like
// the app's own lookups (collection() in scryfall.js); ids Scryfall doesn't know are left out.
function cardsById($ids) {
  $ids = array_values(array_unique(array_filter($ids, fn($id) => preg_match('/^[0-9a-f-]{36}$/i', $id))));
  $out = [];
  foreach (array_chunk($ids, 75) as $batch) {
    $res = fetchJson('https://api.scryfall.com/cards/collection', ['Accept: application/json', 'Content-Type: application/json'],
      json_encode(['identifiers' => array_map(fn($id) => ['id' => $id], $batch)]));
    foreach ($res['data'] ?? [] as $c) {
      $faces = $c['card_faces'] ?? [];
      $images = $c['image_uris'] ?? ($faces[0]['image_uris'] ?? []);
      $out[$c['id']] = [
        'name' => $c['name'],
        'art' => $images['art_crop'] ?? null,
        'text' => $faces ? implode("\n", array_map(fn($f) => $f['oracle_text'] ?? '', $faces)) : ($c['oracle_text'] ?? ''),
        'game_changer' => !empty($c['game_changer']),
      ];
    }
  }
  return $out;
}

// The app's bracket estimate (estimateBracket in rules.js), the same rule kept in step with it: counts Game
// Changers, extra-turn cards, mass land denial and tutors. Commanders count once each, other cards by copies.
function estimateBracket($cmdIds, $cardQty, $byId) {
  $gc = $extra = $mld = $tutors = 0;
  $entries = array_merge(array_map(fn($id) => [$id, 1], $cmdIds), array_map(null, array_keys($cardQty), array_values($cardQty)));
  foreach ($entries as [$id, $qty]) {
    $c = $byId[$id] ?? null;
    if (!$c) continue;
    $t = $c['text'];
    if ($c['game_changer']) $gc++;
    if (preg_match('/takes? an extra turn|extra turns? after this one/i', $t)) $extra += $qty;
    if (preg_match('/destroy (all|each) lands?|each player sacrifices? [^.]*lands?/i', $t)) $mld += $qty;
    if (preg_match('/search your library for ([^.]*)/i', $t, $m) && !preg_match('/\bnamed\b/i', $m[1])
      && !preg_match('/\b(land|plains|island|swamp|mountain|forest)\b/i', $m[1])) $tutors += $qty;
  }
  if ($gc > 3) return $gc >= 6 && $tutors >= 5 ? 5 : 4;
  if ($mld || $extra >= 3) return 4;
  if ($gc || $extra || $tutors >= 3) return 3;
  return 2;
}

// GET (or POST, with a body) returning decoded JSON, or null on any failure. Answers are cached on disk
// for CACHE_SECONDS. Scryfall asks every client to identify itself with a User-Agent.
function fetchJson($url, $headers, $body = null) {
  $cacheFile = sys_get_temp_dir() . '/sparkritual-embed-' . md5($url . "\n" . $body) . '.json';
  if (is_file($cacheFile) && time() - filemtime($cacheFile) < CACHE_SECONDS) {
    return json_decode(file_get_contents($cacheFile), true);
  }
  $headers[] = 'User-Agent: SparkRitual-LinkPreview/1.0';
  [$raw, $status] = httpRequest($url, $headers, $body);
  if ($raw === false || $status < 200 || $status >= 300) return null;
  $data = json_decode($raw, true);
  if (!is_array($data)) return null; // an empty answer (no such deck) is "null"
  @file_put_contents($cacheFile, $raw);
  return $data;
}

// [body or false, HTTP status]. cURL where the host has it; otherwise PHP's own URL reading, which some
// hosts switch off (allow_url_fopen), so cURL is tried first.
function httpRequest($url, $headers, $body) {
  if (function_exists('curl_init')) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
      CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers, CURLOPT_TIMEOUT => 4,
      CURLOPT_FOLLOWLOCATION => true,
    ] + ($body === null ? [] : [CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body]));
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$raw, $status];
  }
  $context = stream_context_create(['http' => [
    'method' => $body === null ? 'GET' : 'POST',
    'header' => implode("\r\n", $headers),
    'content' => $body ?? '',
    'timeout' => 4,
    'ignore_errors' => true,
  ]]);
  $raw = @file_get_contents($url, false, $context);
  $status = isset($http_response_header[0]) && preg_match('/\s(\d{3})\s/', $http_response_header[0], $m) ? (int) $m[1] : 0;
  return [$raw, $status];
}

/* ---------- Helpers ---------- */

function siteUrl($path) {
  $base = rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\');
  return 'https://' . $_SERVER['HTTP_HOST'] . $base . '/' . $path;
}

// Shortens text to at most $max characters, ending in "…" when cut (by characters, not bytes, where the
// host has the mbstring extension).
function clip($s, $max) {
  $len = function_exists('mb_strlen') ? 'mb_strlen' : 'strlen';
  $sub = function_exists('mb_substr') ? 'mb_substr' : 'substr';
  return $len($s) > $max ? rtrim($sub($s, 0, $max - 1)) . '…' : $s;
}
