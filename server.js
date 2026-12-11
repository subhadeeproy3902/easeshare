// EaseShare local server: serves the built app and runs the same API that Netlify runs, with disk
// folders instead of Netlify Blobs (./data for upload shares, ./data/signal for handshake messages).
import http from "node:http";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createEaseShare } from "./lib/easeshare.mjs";
import { fsStore } from "./lib/fs-store.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.EASESHARE_DATA || path.join(ROOT, "data");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT || 8740);
const HOST = process.env.HOST || "127.0.0.1";

await fsp.mkdir(path.join(DATA, "signal"), { recursive: true });
const api = createEaseShare({ drops: fsStore(DATA), rooms: fsStore(path.join(DATA, "signal")) });
setInterval(() => api.sweep().catch(console.error), 60_000).unref();

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".json": "application/json" };

async function serveApi(req, res) {
  const url = `http://${req.headers.host || "localhost"}${req.url}`;
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : Readable.toWeb(req);
  const request = new Request(url, { method: req.method, headers: req.headers, body, duplex: "half" });
  const response = await api.handle(request, { ip: req.socket.remoteAddress });
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (response.body) Readable.fromWeb(response.body).pipe(res); else res.end();
}

async function serveStatic(req, res) {
  const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = path.normalize(path.join(DIST, pathname));
  if (!file.startsWith(DIST)) { res.writeHead(400); return res.end(); }
  try { if ((await fsp.stat(file)).isDirectory()) file = path.join(file, "index.html"); }
  catch { file = path.join(DIST, "index.html"); } // app routes such as /r/ABC123
  try {
    const body = await fsp.readFile(file);
    const immutable = file.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache", "x-content-type-options": "nosniff" });
    res.end(body);
  } catch { res.writeHead(404); res.end("Run `pnpm build` first."); }
}

http.createServer((req, res) => {
  const handler = req.url.startsWith("/api/") ? serveApi : serveStatic;
  handler(req, res).catch(err => {
    console.error(err);
    if (!res.headersSent) { res.writeHead(500, { "content-type": "application/json" }); res.end('{"error":"Something went wrong."}'); }
  });
}).listen(PORT, HOST, () => {
  console.log(`EaseShare on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  if (HOST === "0.0.0.0") console.log("Listening on all networks: other devices can reach it via this computer's IP.");
});
