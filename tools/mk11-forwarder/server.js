'use strict';

/**
 * MK11 Forwarder - captura pasiva del API de WB para el tracking propio.
 *
 * Que hace:
 *  1. Escucha en http://127.0.0.1:12181
 *  2. Recibe las llamadas del juego que ASIMK11 redirige a /mitm/<url original>
 *  3. Las reenvia a los servidores de WB SIN MODIFICARLAS (el juego sigue
 *     funcionando normal, en linea)
 *  4. Guarda copias de las llamadas que interesan (match_completed,
 *     matches/current, auth, access) en la carpeta captures/
 *  5. PASO 2: decodifica el formato binario x-ag-binary de WB y saca los
 *     datos de cada partida terminada (modo, personaje, victoria/derrota,
 *     recompensas). Quedan en captures/mk11-matches.json y se consultan
 *     con GET /api/mk11-session (el paso 3 sera que el overlay los lea).
 *
 * Sin dependencias: Node 18 o superior. Ejecutar con: node server.js
 */

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 12181;
const CAPTURES_DIR = path.join(__dirname, 'captures');
const MATCHES_FILE = path.join(CAPTURES_DIR, 'mk11-matches.json');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_SAVED_MATCHES = 500;
const CAPTURE_PATTERNS = ['match_completed', 'matches/current', '/auth', 'access'];

if (!fs.existsSync(CAPTURES_DIR)) fs.mkdirSync(CAPTURES_DIR, { recursive: true });

function wantsCapture(rawPath) {
  const lower = String(rawPath || '').toLowerCase();
  return CAPTURE_PATTERNS.some(pattern => lower.includes(pattern));
}

// ASIMK11 construye la URL redirigida concatenando szMITMUrl + '/' + endpoint.
// Segun como este el .ini puede llegar con barra doble, sin esquema o como ruta
// relativa; esta funcion normaliza todas las variantes a una URL absoluta.
function extractTarget(rawPath) {
  const index = String(rawPath || '').toLowerCase().indexOf('/mitm/');
  if (index === -1) return '';
  let destination = rawPath.slice(index + 6).replace(/^\/+/, '');
  const schemeIndex = destination.search(/https?:\/\//i);
  if (schemeIndex > 0) destination = destination.slice(schemeIndex);
  if (!/^https?:\/\//i.test(destination)) destination = 'https://mk11-api.wbagora.com/' + destination;
  return destination;
}

function bodyPreview(buffer) {
  const text = Buffer.from(buffer).toString('utf8');
  return text.replace(/[^\x20-\x7E\n\r\t]/g, '\u00b7').slice(0, 20000);
}

let captureIndex = 0;

function saveCapture(requestHeaders, method, target, requestBody, response) {
  captureIndex += 1;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const endpoint = target.replace(/^https?:\/\//i, '').replace(/[^a-zA-Z0-9.-]/g, '_').slice(0, 80) || 'llamada';
  const file = path.join(CAPTURES_DIR, stamp + '_' + captureIndex + '_' + endpoint + '.json');
  const record = {
    at: new Date().toISOString(),
    method,
    target,
    requestHeaders,
    requestBodyPreview: bodyPreview(requestBody),
    requestBodyBase64: Buffer.from(requestBody).toString('base64'),
    responseStatus: response.status,
    responseHeaders: response.headers,
    responseBodyPreview: bodyPreview(response.body),
    responseBodyBase64: Buffer.from(response.body).toString('base64')
  };
  fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
  console.log('CAPTURADO -> captures/' + path.basename(file));
}

/* ------------------------------------------------------------------ */
/* Paso 2: decodificador del formato binario x-ag-binary de WB.        */
/*                                                                     */
/* Formato deducido de las capturas reales:                            */
/*   0x60 <n>   objeto con n pares; cada par = 0x30 <len> <clave> <valor> */
/*   0x50 <n>   arreglo con n valores                                  */
/*   valores:   0x01 null, 0x02 false, 0x03 true,                      */
/*              0x11 u8, 0x12 i16, 0x13 u16, 0x14 i32, 0x15 u32,       */
/*              0x18 i64 (todos big endian), 0x21 double,              */
/*              0x30 string (len u8), 0x40 timestamp u32 (segundos)    */
/* ------------------------------------------------------------------ */

function decodeAgBinary(buf) {
  let pos = 0;
  function readUInt(bytes, signed) {
    let value = 0;
    for (let i = 0; i < bytes; i++) value = value * 256 + buf[pos + i];
    pos += bytes;
    if (signed && value >= Math.pow(2, bytes * 8 - 1)) value -= Math.pow(2, bytes * 8);
    return value;
  }
  function readString(length) {
    let binary = false;
    for (let i = 0; i < length; i++) if (buf[pos + i] < 0x20 || buf[pos + i] > 0x7e) { binary = true; break; }
    if (binary) { pos += length; return '[binario ' + length + ' bytes]'; }
    const out = buf.toString('latin1', pos, pos + length);
    pos += length;
    return out;
  }
  function readValue() {
    const type = buf[pos++];
    switch (type) {
      case 0x01: return null;
      case 0x02: return false;
      case 0x03: return true;
      case 0x11: return readUInt(1, false);
      case 0x12: return readUInt(2, true);
      case 0x13: return readUInt(2, false);
      case 0x14: return readUInt(4, true);
      case 0x15: return readUInt(4, false);
      case 0x18: return readUInt(8, true);
      case 0x21: { const value = buf.readDoubleBE(pos); pos += 8; return value; }
      case 0x30: return readString(readUInt(1, false));
      case 0x40: return new Date(readUInt(4, false) * 1000).toISOString();
      case 0x50: { const count = readUInt(1, false); const list = []; for (let i = 0; i < count; i++) list.push(readValue()); return list; }
      case 0x60: {
        const count = readUInt(1, false);
        const object = {};
        for (let i = 0; i < count; i++) {
          if (buf[pos] !== 0x30) throw new Error('Par de clave esperado en el byte ' + pos + ' (0x' + buf[pos].toString(16) + ')');
          pos++;
          const key = readString(readUInt(1, false));
          object[key] = readValue();
        }
        return object;
      }
      default: throw new Error('Tipo desconocido 0x' + type.toString(16) + ' en el byte ' + (pos - 1));
    }
  }
  const value = readValue();
  if (pos !== buf.length) throw new Error('Sobran ' + (buf.length - pos) + ' bytes al final del cuerpo');
  return value;
}

// Etiquetas bonitas para los codigos internos. Si aparece un codigo nuevo se
// muestra tal cual; se pueden agregar mas aqui sin tocar nada mas.
const CHARACTER_NAMES = {
  JOK: 'Joker', SCO: 'Scorpion', SUB: 'Sub-Zero', RAI: 'Raiden', FRO: 'Frost',
  BAR: 'Baraka', RAM: 'Rambo', JAC: 'Jacqui', KAN: 'Kano', KAB: 'Kabal'
};
const MODE_NAMES = {
  GM_RANKED_ON_1V1: 'Clasificatoria 1v1',
  GM_PLAYER_MATCH_ON_1V1: 'Partida 1v1',
  GM_PRIVATE_MATCH_ON_1V1: 'Privada 1v1',
  GM_PLAYER_MATCH_ON_KOTH: 'Rey de la colina',
  GM_PRIVATE_MATCH_ON_KOTH: 'KOTH privada'
};

// Convierte el cuerpo binario de POST /ssc/invoke/match_completed en una
// partida normalizada. Devuelve null si no se parece a una partida.
function parseMatchCompleted(body) {
  let payload;
  try {
    payload = decodeAgBinary(body);
  } catch (error) {
    console.log('AVISO: no pude decodificar el match_completed (' + error.message + ').');
    return null;
  }
  const rewardsRoot = payload && payload.rewards ? payload.rewards : {};
  const operations = rewardsRoot && payload.userData && payload.userData.profileStats
    ? payload.userData.profileStats.operations || [] : [];
  const set = {};
  for (const op of operations) if (Array.isArray(op) && op[0] === 'set') set[op[1]] = op[2];
  const items = rewardsRoot.user_data && rewardsRoot.user_data.data && rewardsRoot.user_data.data.Unknown
    ? rewardsRoot.user_data.data.Unknown.items || [] : [];

  let character = '';
  for (const key of Object.keys(set)) {
    const match = key.match(/^data\.game\.mp\.CHARACTERS_USED\.(.+)$/);
    if (match) { character = match[1]; break; }
  }
  if (!character) {
    for (const key of Object.keys(set)) {
      const match = key.match(/^data\.game\.mp\.CHARACTERS_USED_1V1_RANKED\.(.+)$/);
      if (match) { character = match[1]; break; }
    }
  }

  let result = 'desconocido';
  const hasWins = Object.hasOwn(set, 'data.game.mp.TOTAL_WINS');
  const hasLosses = Object.hasOwn(set, 'data.game.mp.TOTAL_LOSSES');
  if (hasWins && !hasLosses) result = 'win';
  else if (hasLosses && !hasWins) result = 'loss';
  else if (hasWins && hasLosses) result = 'empate';

  const expRewards = {};
  for (const item of rewardsRoot.inc_consumable || []) {
    if (item && item.item_slug) expRewards[item.item_slug] = item.inc_amount;
  }

  const totals = {};
  for (const key of ['TOTAL_MATCHES', 'TOTAL_WINS', 'TOTAL_LOSSES']) {
    const value = set['data.game.mp.' + key];
    if (typeof value === 'number') totals[key] = value;
  }

  return {
    id: String(rewardsRoot.user_data && rewardsRoot.user_data.transaction_id || ''),
    at: new Date().toISOString(),
    mode: items[0] ? String(items[0].source || '') : '',
    modeLabel: MODE_NAMES[items[0] && items[0].source] || (items[0] ? String(items[0].source || '') : ''),
    character,
    characterLabel: CHARACTER_NAMES[character] || character,
    result,
    opponentRef: items[0] ? String(items[0].source_detail || '') : '',
    exp: typeof expRewards.Exp_Player === 'number' ? expRewards.Exp_Player : null,
    koins: typeof expRewards.Exp_Koins === 'number' ? expRewards.Exp_Koins : null,
    characterExp: character && typeof expRewards['Exp_' + character] === 'number' ? expRewards['Exp_' + character] : null,
    totals
  };
}

// Lista persistente de partidas detectadas (captures/mk11-matches.json).
function loadMatches() {
  try {
    const raw = JSON.parse(fs.readFileSync(MATCHES_FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch (error) {
    return [];
  }
}

function saveMatches(matches) {
  fs.writeFileSync(MATCHES_FILE, JSON.stringify(matches, null, 2), 'utf8');
}

let mk11Matches = loadMatches();

function recordMk11Match(body) {
  const match = parseMatchCompleted(body);
  if (!match) return;
  if (match.id && mk11Matches.some(item => item.id === match.id)) return; // duplicado
  mk11Matches.push(match);
  if (mk11Matches.length > MAX_SAVED_MATCHES) mk11Matches = mk11Matches.slice(-MAX_SAVED_MATCHES);
  saveMatches(mk11Matches);
  const wins = mk11Matches.filter(item => item.result === 'win').length;
  const losses = mk11Matches.filter(item => item.result === 'loss').length;
  const total = typeof match.totals.TOTAL_MATCHES === 'number' ? ' (partida ' + match.totals.TOTAL_MATCHES + ' del perfil)' : '';
  console.log('');
  console.log('PARTIDA MK11: ' + (match.modeLabel || match.mode || 'modo ?') + ' \u00b7 ' +
    (match.characterLabel || '?') + ' \u00b7 ' +
    (match.result === 'win' ? 'VICTORIA' : match.result === 'loss' ? 'derrota' : match.result) +
    total);
  console.log('Sesion forwarder: ' + wins + ' victorias / ' + losses + ' derrotas. Consulta http://127.0.0.1:' + PORT + '/api/mk11-session');
}

function sendJson(res, status, object) {
  const body = JSON.stringify(object, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/mk11-session') {
    const wins = mk11Matches.filter(item => item.result === 'win').length;
    const losses = mk11Matches.filter(item => item.result === 'loss').length;
    const last = mk11Matches.length ? mk11Matches[mk11Matches.length - 1] : null;
    return sendJson(res, 200, {
      ok: true,
      game: 'mk11',
      updatedAt: last ? last.at : null,
      sesion: { partidas: mk11Matches.length, victorias: wins, derrotas: losses },
      totales: last ? last.totals : {},
      partidas: mk11Matches.slice(-50)
    });
  }
  if (req.method === 'POST' && pathname === '/api/mk11-reset') {
    mk11Matches = [];
    saveMatches(mk11Matches);
    console.log('Lista de partidas MK11 reiniciada.');
    return sendJson(res, 200, { ok: true, game: 'mk11', sesion: { partidas: 0, victorias: 0, derrotas: 0 }, partidas: [] });
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }
  return sendJson(res, 404, { ok: false, error: 'Endpoint no encontrado. Usa GET /api/mk11-session o POST /api/mk11-reset.' });
}


// =====================================================================
// Parser heuristico de match_completed (formato x-ag-binary de WB).
// No hace falta decodificar el arbol completo: el binario guarda las
// claves como texto plano, asi que basta con buscarlas.
//   - Resultado: operaciones sobre TOTAL_WINS o TOTAL_LOSSES.
//   - Personaje: CHARACTERS_USED_1V1_RANKED.JOK (codigo de 3 letras).
//   - Modo: el GM_..._ON_... que no es clave de MODE_PLAY_TIME.
// =====================================================================
const MK11_CHAR_CODES = {
  JOK: 'Joker', SCO: 'Scorpion', LIU: 'Liu Kang', KUN: 'Kung Lao',
  SUB: 'Sub-Zero', RAI: 'Raiden', SON: 'Sonya', JOH: 'Johnny Cage',
  CAS: 'Cassie Cage', JAX: 'Jax', JAC: 'Jacqui Briggs', BAR: 'Baraka',
  JAD: 'Jade', KIT: 'Kitana', MIL: 'Mileena', SKA: 'Skarlet',
  DVO: "D'Vorah", KOT: 'Kotal Kahn', GER: 'Geras', KOL: 'Kollector',
  NOB: 'Noob Saibot', CET: 'Cetrion', SHA: 'Shao Kahn', FRO: 'Frost',
  ERR: 'Erron Black', SIN: 'Sindel', TER: 'Terminator', SPA: 'Spawn',
  FUJ: 'Fujin', SHE: 'Sheeva', ROB: 'RoboCop', RAM: 'Rambo',
  KAB: 'Kabal', KAN: 'Kano'
};

const PROCESSED_FILE = path.join(__dirname, 'processed.json');
const PENDING_FILE = path.join(__dirname, 'pending.json');
let processedTransactions = [];
try { const parsed = JSON.parse(fs.readFileSync(PROCESSED_FILE, 'utf8')); if (Array.isArray(parsed)) processedTransactions = parsed; } catch (e) {}
let pendingMatches = [];
try { const parsed = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8')); if (Array.isArray(parsed)) pendingMatches = parsed; } catch (e) {}

function saveProcessed() {
  fs.writeFileSync(PROCESSED_FILE, JSON.stringify(processedTransactions.slice(-500)), 'utf8');
}
function savePending() {
  fs.writeFileSync(PENDING_FILE, JSON.stringify(pendingMatches.slice(-50)), 'utf8');
}

function extractCharacter(text) {
  for (const key of ['CHARACTERS_USED_1V1_RANKED.', 'CHARACTERS_USED.']) {
    const i = text.indexOf(key);
    if (i !== -1) {
      const code = text.slice(i + key.length, i + key.length + 3).toUpperCase();
      if (/^[A-Z]{3}$/.test(code)) return code;
    }
  }
  return '';
}

function extractMode(text) {
  let index = 0;
  while ((index = text.indexOf('GM_', index)) !== -1) {
    const before = text.slice(Math.max(0, index - 22), index);
    if (!before.includes('MODE_PLAY_TIME')) {
      let end = index + 3;
      while (end < text.length && /[A-Z0-9_]/.test(text[end])) end += 1;
      return text.slice(index, end).replace(/(1V1)0+$/, '$1').replace(/0+$/, '');
    }
    index += 3;
  }
  return '';
}

function parseMatchCompleted(body, headers) {
  const text = Buffer.from(body).toString('latin1');
  let result = '';
  if (text.includes('TOTAL_WINS')) result = 'win';
  else if (text.includes('TOTAL_LOSSES')) result = 'loss';
  if (!result) return null;
  const code = extractCharacter(text);
  return {
    result,
    character: (code && MK11_CHAR_CODES[code]) || code,
    code,
    mode: extractMode(text),
    transaction: String(headers['x-nrs-transaction'] || '')
  };
}

const OVERLAY_URL = process.env.OVERLAY_URL || 'http://127.0.0.1:3000';

function pushToOverlay(match) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(match);
    const url = new URL('/api/mk11-match', OVERLAY_URL);
    const request = http.request({
      hostname: url.hostname,
      port: url.port || 3000,
      path: url.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
    }, response => {
      response.on('data', () => {});
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', () => resolve(0));
    request.setTimeout(5000, () => { request.destroy(); resolve(0); });
    request.end(payload);
  });
}

async function deliverMatch(match, fromPending) {
  const label = (match.character || 'personaje desconocido') + ' (' + (match.mode || 'modo desconocido') + ')';
  const status = await pushToOverlay(match);
  if (status === 200) {
    if (match.transaction) {
      processedTransactions.push(match.transaction);
      saveProcessed();
    }
    if (fromPending) {
      pendingMatches = pendingMatches.filter(item => item !== match);
      savePending();
    }
    console.log('REGISTRADA EN LA OVERLAY: ' + (match.result === 'win' ? 'VICTORIA' : 'DERROTA') + ' con ' + label);
  } else if (!fromPending) {
    pendingMatches.push(match);
    savePending();
    console.log('Overlay no disponible (codigo ' + status + '). La partida queda en cola para reintentar.');
  }
}

async function handleMatchCompleted(headers, body) {
  try {
    const match = parseMatchCompleted(body, headers);
    if (!match) return;
    if (match.transaction && processedTransactions.includes(match.transaction)) return;
    await deliverMatch(match, false);
  } catch (error) {
    console.error('Error procesando match_completed: ' + error.message);
  }
}

setInterval(() => {
  for (const item of [...pendingMatches]) {
    if (item.transaction && processedTransactions.includes(item.transaction)) {
      pendingMatches = pendingMatches.filter(other => other !== item);
      continue;
    }
    deliverMatch(item, true).catch(() => {});
  }
}, 30000);

function forward(req, requestBody, res) {
  return new Promise((resolve, reject) => {
    const target = extractTarget(req.url);
    console.log(req.method + ' ' + (target || req.url));
    if (!target) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Solo se aceptan rutas /mitm/<url>.');
      return resolve();
    }
    const url = new URL(target);
    const headers = { ...req.headers };
    delete headers.host;
    delete headers.connection;
    delete headers['content-length'];
    if (requestBody.length) headers['content-length'] = String(requestBody.length);

    const request = https.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || 443,
      path: url.pathname + url.search,
      method: req.method,
      headers
    }, response => {
      const parts = [];
      response.on('data', chunk => parts.push(chunk));
      response.on('end', () => {
        const body = Buffer.concat(parts);
        const outHeaders = {};
        for (const [name, value] of Object.entries(response.headers)) {
          if (['transfer-encoding', 'connection', 'content-length'].includes(name)) continue;
          outHeaders[name] = value;
        }
        outHeaders['content-length'] = String(body.length);
        res.writeHead(response.statusCode || 502, outHeaders);
        res.end(body);
        if (wantsCapture(req.url)) saveCapture(req.headers, req.method, target, requestBody, { status: response.statusCode, headers: response.headers, body });
        if (wantsCapture(req.url) && String(req.url).toLowerCase().includes('match_completed') && requestBody.length) {
          void handleMatchCompleted(req.headers, requestBody);
        }
        if (req.method === 'POST' && /\/match_completed/i.test(target)) recordMk11Match(requestBody);
        resolve();
      });
    });
    request.on('error', error => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('El forwarder no pudo hablar con WB: ' + error.message);
      reject(error);
    });
    request.setTimeout(20000, () => request.destroy(new Error('Tiempo de espera agotado hablando con WB.')));
    if (requestBody.length) request.write(requestBody);
    request.end();
  });
}

const server = http.createServer((req, res) => {
  const pathname = String(req.url || '').split('?')[0];
  if (pathname.startsWith('/api/')) {
    try {
      return handleApi(req, res, pathname);
    } catch (error) {
      return sendJson(res, 500, { ok: false, error: error.message });
    }
  }
  const chunks = [];
  let size = 0;
  req.on('data', chunk => {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  });
  req.on('end', () => {
    const body = size <= MAX_BODY_BYTES ? Buffer.concat(chunks) : Buffer.alloc(0);
    forward(req, body, res).catch(error => {
      console.error('Error en la llamada: ' + error.message);
    });
  });
  req.on('error', () => {});
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('');
  console.log('Forwarder MK11 escuchando en http://127.0.0.1:' + PORT);
  console.log('Esperando las llamadas del juego (curl MITM de ASIMK11)...');
  console.log('Las partidas de MK11 se registran solas en la overlay (http://127.0.0.1:3000).');
  console.log('Sesion de partidas: http://127.0.0.1:' + PORT + '/api/mk11-session');
  console.log('');
  console.log('AVISO: los JSON de captures/ incluyen las cabeceras de cada llamada,');
  console.log('y ahi viaja tu token de sesion. No los publiques: si necesitas');
  console.log('compartir, manda solo los requestBodyPreview / responseBodyPreview.');
  console.log('');
});
