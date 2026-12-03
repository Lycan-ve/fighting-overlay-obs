'use strict';

/**
 * MK11 Forwarder — prototipo de captura para el tracking propio.
 *
 * Que hace:
 *  1. Escucha en http://127.0.0.1:12181
 *  2. Recibe las llamadas del juego que ASIMK11 redirige a /mitm/<url original>
 *  3. Las reenvia a los servidores de WB SIN MODIFICARLAS (el juego sigue
 *     funcionando normal, en linea)
 *  4. Guarda copias de las peticiones que nos interesan (match_completed,
 *     matches/current, auth/access) en la carpeta captures/
 *
 * Sin dependencias: Node 18 o superior. Ejecutar con: node server.js
 */

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

const PORT = 12181;
const CAPTURE_DIR = path.join(__dirname, 'captures');

// Endpoints cuya copia nos interesa guardar. Se ira ampliando cuando
// descubramos los nombres exactos en las capturas.
const INTERESTING = [
  'match_completed',
  'matches/current',
  'match_state',
  'gamesession',
  'auth',
  'access',
];

fs.mkdirSync(CAPTURE_DIR, { recursive: true });
const logFile = path.join(CAPTURE_DIR, 'forwarder.log');

function log(...args) {
  const line = `[${new Date().toISOString()}] ${args.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(logFile, line + '\n'); } catch (_) {}
}

function isInteresting(url) {
  const s = url.toLowerCase();
  return INTERESTING.some((k) => s.includes(k));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function forward(method, target, headers, body) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    delete h.host;
    delete h.connection;
    delete h['content-length'];
    if (body && body.length) h['content-length'] = String(body.length);

    const lib = target.protocol === 'http:' ? http : https;
    const req = lib.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === 'https:' ? 443 : 80),
        path: target.pathname + target.search,
        method,
        headers: h,
      },
      (res) => resolve(res)
    );
    req.on('error', reject);
    if (body && body.length) req.write(body);
    req.end();
  });
}

function printable(buf, max) {
  return buf
    .toString('utf8')
    .replace(/[^\x20-\x7E\n\r\t]/g, '·')
    .slice(0, max);
}

const server = http.createServer(async (req, res) => {
  try {
    const raw = req.url || '';
    const i = raw.indexOf('/mitm/');
    if (i < 0) {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('MK11 forwarder activo. ASIMK11 debe apuntar a http://127.0.0.1:12181/mitm/');
      return;
    }

    // ASIMK11 manda el endpoint despues de /mitm/. Puede llegar como URL
    // completa, con barras duplicadas o como ruta relativa; toleramos todo.
    let dest = raw.slice(i + 6).replace(/^\/+/, '');
    const httpIdx = dest.search(/https?:\/\//i);
    if (httpIdx >= 0) dest = dest.slice(httpIdx);
    if (!/^https?:\/\//i.test(dest)) {
      dest = 'https://mk11-api.wbagora.com/' + dest;
    }
    let target;
    try {
      target = new URL(dest);
    } catch (_) {
      res.writeHead(400);
      res.end('forwarder: URL invalida: ' + dest);
      return;
    }

    const body = await readBody(req);
    log(`${req.method} ${target.hostname}${target.pathname}${target.search}`);

    const upres = await forward(req.method, target, req.headers, body);

    // Respuesta tal cual, quitando solo cabeceras de salto
    const resHeaders = { ...upres.headers };
    delete resHeaders['transfer-encoding'];
    delete resHeaders.connection;

    const chunks = [];
    upres.on('data', (c) => chunks.push(c));
    upres.on('end', () => {
      const upBody = Buffer.concat(chunks);
      resHeaders['content-length'] = String(upBody.length);
      res.writeHead(upres.statusCode || 502, resHeaders);
      res.end(upBody);

      if (isInteresting(dest)) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const name = (target.pathname + target.search)
          .replace(/[^a-zA-Z0-9]+/g, '_')
          .slice(-70);
        const file = path.join(CAPTURE_DIR, `${stamp}_${name}.json`);
        const record = {
          time: new Date().toISOString(),
          method: req.method,
          url: dest,
          requestHeaders: req.headers,
          requestBodyB64: body.toString('base64'),
          requestBodyPreview: printable(body, 20000),
          status: upres.statusCode,
          responseHeaders: upres.headers,
          responseBodyB64: upBody.toString('base64'),
          responseBodyPreview: printable(upBody, 20000),
        };
        fs.writeFileSync(file, JSON.stringify(record, null, 2));
        log(`CAPTURADO -> captures/${path.basename(file)} (respuesta: ${upBody.length} bytes)`);
      }
    });
    upres.on('error', (e) => {
      log('error upstream:', e.message);
      if (!res.headersSent) res.writeHead(502);
      res.end('forwarder: upstream error');
    });
  } catch (e) {
    log('error:', e.message);
    if (!res.headersSent) res.writeHead(500);
    res.end('forwarder error: ' + e.message);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  log(`Forwarder MK11 escuchando en http://127.0.0.1:${PORT}`);
  log('Configura ASIMK11 para que su curl MITM apunte a: http://127.0.0.1:12181/mitm/');
  log(`Las capturas se guardan en: ${CAPTURE_DIR}`);
});