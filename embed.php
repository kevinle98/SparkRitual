<?php

const CACHE_SECONDS = 600;
const SITE = 'SparkRitual';
const THUMB_PX = 256;
const THUMB_KEEP = 30 * 86400;

if (isset($_GET['thumb'])) { serveThumb($_GET['thumb']); exit; }

$html = file_get_contents(__DIR__ . '/index.html');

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
header('Cache-Control: no-cache');
echo $tags ? replaceTags($html, $tags) : $html;

function deckTags($id) {
  $deck = rpc('get_deck', ['p_id' => $id]);
  if (!$deck || empty($deck['name'])) return null;
  $cmdIds = $deck['commanders'] ?? [];
  $cardQty = array_map('intval', (array) ($deck['cards'] ?? []));
  $byId = cardsById(array_merge($cmdIds, array_keys($cardQty)));
  $commanders = array_values(array_filter(array_map(fn($cid) => $byId[$cid] ?? null, $cmdIds)));
  $firstId = current(array_filter($cmdIds, fn($cid) => isset($byId[$cid])));
  $bracket = !empty($deck['bracket']) ? (int) $deck['bracket'] : ($byId ? estimateBracket($cmdIds, $cardQty, $byId) : null);
  $facts = [];
  if ($commanders) $facts[] = 'Commander: ' . implode(' + ', array_column($commanders, 'name'));
  if ($bracket) $facts[] = 'Bracket ' . $bracket;
  if (!empty($deck['owner'])) $facts[] = 'by ' . $deck['owner'];
  $about = trim(preg_replace('/\s+/', ' ', $deck['description'] ?? ''));
  return [
    'title' => $deck['name'],
    'description' => implode(' · ', $facts) . ($about !== '' ? "\n" . clip($about, 200) : ''),
    'image' => $firstId ? thumbUrl($firstId, $byId[$firstId]['art']) : null,
    'url' => siteUrl('decks/' . rawurlencode($id)),
  ];
}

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
    'image' => $latest ? thumbUrl($first, $latest['art']) : null,
    'url' => siteUrl('users/' . rawurlencode($profile['owner'])),
  ];
}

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
    $tags[] = '<meta property="og:image" content="' . $e($t['image']) . '">';
    if (strpos($t['image'], 'embed.php?thumb=') !== false) {
      $tags[] = '<meta property="og:image:width" content="' . THUMB_PX . '">';
      $tags[] = '<meta property="og:image:height" content="' . THUMB_PX . '">';
    }
    $tags[] = '<meta name="twitter:card" content="summary">';
  }
  $block = "<!-- og:start -->\n    " . implode("\n    ", $tags) . "\n    <!-- og:end -->";
  $html = preg_replace('/<!-- og:start -->.*?<!-- og:end -->/s', $block, $html, 1);
  return preg_replace('/<title>.*?<\/title>/s', '<title>' . $e($title) . '</title>', $html, 1);
}

function rpc($fn, $args) {
  global $supabase;
  if (!$supabase['url'] || !$supabase['key']) return null;
  return fetchJson("{$supabase['url']}/rest/v1/rpc/$fn", [
    'apikey: ' . $supabase['key'],
    'Authorization: Bearer ' . $supabase['key'],
    'Content-Type: application/json',
  ], json_encode($args));
}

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

function thumbUrl($cardId, $art) {
  if (!$art) return null;
  return function_exists('imagecreatefromstring') ? siteUrl('embed.php?thumb=' . rawurlencode($cardId)) : $art;
}

function serveThumb($id) {
  if (!preg_match('/^[0-9a-f-]{36}$/i', $id)) { http_response_code(404); return; }
  $file = sys_get_temp_dir() . '/sparkritual-thumb-' . strtolower($id) . '.jpg';
  if (!is_file($file) || time() - filemtime($file) > THUMB_KEEP) {
    $art = cardsById([$id])[$id]['art'] ?? null;
    if (!$art) { http_response_code(404); return; }
    $made = false;
    if (function_exists('imagecreatefromstring')) {
      [$raw, $status] = httpRequest($art, ['User-Agent: SparkRitual-LinkPreview/1.0'], null);
      $src = $raw !== false && $status === 200 ? @imagecreatefromstring($raw) : false;
      if ($src) {
        $w = imagesx($src); $h = imagesy($src); $side = min($w, $h);
        $dst = imagecreatetruecolor(THUMB_PX, THUMB_PX);
        imagecopyresampled($dst, $src, 0, 0, intdiv($w - $side, 2), intdiv($h - $side, 2), THUMB_PX, THUMB_PX, $side, $side);
        $made = @imagejpeg($dst, $file, 86);
      }
    }
    if (!$made) { header('Location: ' . $art, true, 302); return; }
  }
  header('Content-Type: image/jpeg');
  header('Cache-Control: public, max-age=' . THUMB_KEEP);
  header('Content-Length: ' . filesize($file));
  readfile($file);
}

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

function fetchJson($url, $headers, $body = null) {
  $cacheFile = sys_get_temp_dir() . '/sparkritual-embed-' . md5($url . "\n" . $body) . '.json';
  if (is_file($cacheFile) && time() - filemtime($cacheFile) < CACHE_SECONDS) {
    return json_decode(file_get_contents($cacheFile), true);
  }
  $headers[] = 'User-Agent: SparkRitual-LinkPreview/1.0';
  [$raw, $status] = httpRequest($url, $headers, $body);
  if ($raw === false || $status < 200 || $status >= 300) return null;
  $data = json_decode($raw, true);
  if (!is_array($data)) return null;
  @file_put_contents($cacheFile, $raw);
  return $data;
}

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

function siteUrl($path) {
  $base = rtrim(dirname($_SERVER['SCRIPT_NAME']), '/\\');
  return 'https://' . $_SERVER['HTTP_HOST'] . $base . '/' . $path;
}

function clip($s, $max) {
  $len = function_exists('mb_strlen') ? 'mb_strlen' : 'strlen';
  $sub = function_exists('mb_substr') ? 'mb_substr' : 'substr';
  return $len($s) > $max ? rtrim($sub($s, 0, $max - 1)) . '…' : $s;
}
