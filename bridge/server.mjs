// Jot 的 DSH 直连网桥：只在公司这台机器上运行。
// 浏览器打开 Jot（NAS）时，AI 面板直接连这里；网桥把请求转给本机 DSH，
// 并补上跨域头和访问口令。Jot 数据仍然在 NAS，NAS 不会反向连本机。
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { handleAi } from '../service/ai.mjs';

const dir = process.env.JOT_BRIDGE_DIR || path.join(process.env.HOME || '', '.config/jot-bridge');
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'bridge.json'), 'utf8'));
const port = Number(process.env.PORT || cfg.port || 3082);
const host = process.env.HOST || cfg.host || '0.0.0.0';
const token = String(cfg.token || '');
const origins = new Set(cfg.allowedOrigins || []);
const tls = cfg.tlsCert && cfg.tlsKey
  ? { cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }
  : null;

function applyCors(req, res) {
  const origin = req.headers.origin || '';
  if (!origins.has(origin)) return false;
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Jot-Bridge-Token');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Max-Age', '600');
  return true;
}

function authorized(req, url) {
  const raw = req.headers['x-jot-bridge-token'] || url.searchParams.get('bridgeToken') || '';
  const given = typeof raw === 'string' ? raw : '';
  if (!token || given.length !== token.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(token));
}

function json(res, status, data) {
  if (res.headersSent) return res.end();
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function handle(req, res) {
  const url = new URL(req.url, 'http://bridge');
  const originOk = applyCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(originOk ? 204 : 403);
    return res.end();
  }
  if (!originOk && req.headers.origin) return json(res, 403, { message: '来源未授权' });
  if (!authorized(req, url)) return json(res, 401, { message: '访问口令无效' });
  if (!url.pathname.startsWith('/api/ai/')) return json(res, 404, { message: '没有这个接口' });
  handleAi(req, res, req.url, dir).catch(error => {
    json(res, error.status || 500, { message: error.message || 'AI 通道出错' });
  });
}

const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
server.listen(port, host, () => {
  console.log(`Jot AI bridge: ${tls ? 'https' : 'http'}://${host}:${port} (${dir})`);
});
