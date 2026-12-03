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
 *
 * Sin dependencias: Node 18 o superior. Ejecutar con: node server.js
 */

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 12181;
const CAPTURES_DIR = path.join(__dirname, 'captures');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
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
  console.log('');
  console.log('AVISO: los JSON de captures/ incluyen las cabeceras de cada llamada,');
  console.log('y ahi viaja tu token de sesion. No los publiques: si necesitas');
  console.log('compartir, manda solo los requestBodyPreview / responseBodyPreview.');
  console.log('');
});
