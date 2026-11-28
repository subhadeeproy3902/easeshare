// EaseShare: temporary, PIN-protected file sharing. No dependencies beyond Node itself.
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.EASESHARE_DATA || path.join(ROOT, "data");
const DIST = path.join(ROOT, "dist");
const PORT = Number(process.env.PORT || 8740);
const HOST = process.env.HOST || "127.0.0.1";

const MAX_FILE = 2 * 1024 ** 3;      // 2 GB per file
const MAX_TOTAL = 2 * 1024 ** 3;     // 2 GB per drop
const MAX_FILES = 20;
const DRAFT_TTL = 60 * 60 * 1000;    // unsent drafts vanish after an hour
const MAX_MINUTES = 7 * 24 * 60;
const MAX_TRIES = 5;                 // wrong PINs before the drop burns
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const INLINE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);

fs.mkdirSync(DATA, { recursive: true });
const secretFile = path.join(DATA, ".secret");
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
const SECRET = fs.readFileSync(secretFile, "utf8");

/** code -> { code, key, createdAt, sealed, expiresAt, salt, pinHash, tries, files: (null | {name,type,size,done})[] } */
const drops = new Map();
for (const code of fs.readdirSync(DATA)) {
  try { drops.set(code, JSON.parse(fs.readFileSync(path.join(DATA, code, "meta.json"), "utf8"))); } catch { /* not a drop */ }
}

const dirOf = code => path.join(DATA, code);
const save = drop => fsp.writeFile(path.join(dirOf(drop.code), "meta.json"), JSON.stringify(drop));
const deadline = drop => drop.sealed ? drop.expiresAt : drop.createdAt + DRAFT_TTL;
const alive = drop => drop && Date.now() < deadline(drop);
const destroy = async code => { drops.delete(code); await fsp.rm(dirOf(code), { recursive: true, force: true }); };
const tokenFor = drop => crypto.createHmac("sha256", SECRET).update(`${drop.code}:${drop.expiresAt}`).digest("base64url");
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString("hex");
const cleanName = name => (String(name || "file").replace(/[\/\\\x00-\x1f\x7f]/g, "_").trim() || "file").slice(0, 200);

function newCode() {
  for (;;) {
    const bytes = crypto.randomBytes(6);
    const code = Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join("");
    if (!drops.has(code)) return code;
  }
}

setInterval(() => { for (const drop of drops.values()) if (!alive(drop)) destroy(drop.code); }, 30_000).unref();

// A small per-IP limit on PIN attempts, on top of the per-drop limit.
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || entry.reset < now) { attempts.set(ip, { n: 1, reset: now + 10 * 60_000 }); return false; }
  entry.n += 1;
  return entry.n > 30;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) { raw += chunk; if (raw.length > 16_384) throw new Error("Body too large"); }
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}

function publicFiles(drop) {
  return drop.files.flatMap((f, index) => f && f.done ? [{ index, name: f.name, size: f.size, type: f.type }] : []);
}

async function api(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
  const [, code, sub, idxRaw] = parts;
  const drop = code ? drops.get(code.toUpperCase()) : undefined;
  const owner = drop && req.headers["x-upload-key"] && same(String(req.headers["x-upload-key"]), drop.key);

  // POST /api/drops -> new draft
  if (req.method === "POST" && parts.length === 1) {
    const created = { code: newCode(), key: crypto.randomBytes(24).toString("base64url"), createdAt: Date.now(), sealed: false, files: [], tries: 0 };
    await fsp.mkdir(dirOf(created.code), { recursive: true });
    drops.set(created.code, created);
    await save(created);
    return send(res, 201, { code: created.code, key: created.key });
  }

  if (!alive(drop)) return send(res, 404, { error: "This drop has expired or never existed." });

  // GET /api/drops/:code -> what is waiting (no names before the PIN)
  if (req.method === "GET" && parts.length === 2) {
    if (!drop.sealed) return send(res, 404, { error: "This drop is not ready yet." });
    const files = publicFiles(drop);
    return send(res, 200, { count: files.length, size: files.reduce((s, f) => s + f.size, 0), expiresAt: drop.expiresAt });
  }

  // DELETE /api/drops/:code -> sender burns it
  if (req.method === "DELETE" && parts.length === 2) {
    if (!owner) return send(res, 403, { error: "Not your drop." });
    await destroy(drop.code);
    return send(res, 200, { ok: true });
  }

  // PUT /api/drops/:code/files?name=&type= -> raw upload into a draft
  if (req.method === "PUT" && sub === "files" && parts.length === 3) {
    if (!owner) return send(res, 403, { error: "Not your drop." });
    if (drop.sealed) return send(res, 409, { error: "This drop is already sent." });
    if (drop.files.filter(Boolean).length >= MAX_FILES) return send(res, 413, { error: `Up to ${MAX_FILES} files per drop.` });
    const used = drop.files.reduce((s, f) => s + (f ? f.size : 0), 0);
    const declared = Number(req.headers["content-length"] || 0);
    if (declared > MAX_FILE || used + declared > MAX_TOTAL) return send(res, 413, { error: "Too large: 2 GB per drop." });
    const index = drop.files.length;
    const entry = { name: cleanName(url.searchParams.get("name")), type: String(url.searchParams.get("type") || "application/octet-stream").slice(0, 120), size: 0, done: false };
    drop.files.push(entry);
    const target = path.join(dirOf(drop.code), String(index));
    const out = fs.createWriteStream(target);
    let bytes = 0, failed = false;
    const fail = (status, message) => {
      if (failed) return; failed = true;
      drop.files[index] = null; out.destroy(); fsp.rm(target, { force: true });
      if (!res.headersSent && !res.writableEnded) send(res, status, { error: message });
      req.destroy();
    };
    req.on("data", chunk => { bytes += chunk.length; if (bytes > MAX_FILE || used + bytes > MAX_TOTAL) fail(413, "Too large: 2 GB per drop."); });
    req.on("close", () => { if (!req.complete) fail(499, "Upload cancelled."); });
    req.pipe(out);
    out.on("error", () => fail(500, "Could not save the file."));
    out.on("finish", async () => {
      if (failed || !drops.has(drop.code)) return;
      entry.size = bytes; entry.done = true;
      await save(drop);
      send(res, 201, { index });
    });
    return;
  }

  // DELETE /api/drops/:code/files/:i -> sender removed a row before sending
  if (req.method === "DELETE" && sub === "files" && idxRaw !== undefined) {
    if (!owner) return send(res, 403, { error: "Not your drop." });
    if (drop.sealed) return send(res, 409, { error: "This drop is already sent." });
    const i = Number(idxRaw);
    if (drop.files[i]) { drop.files[i] = null; await fsp.rm(path.join(dirOf(drop.code), String(i)), { force: true }); await save(drop); }
    return send(res, 200, { ok: true });
  }

  // POST /api/drops/:code/seal {pin, minutes}
  if (req.method === "POST" && sub === "seal") {
    if (!owner) return send(res, 403, { error: "Not your drop." });
    if (drop.sealed) return send(res, 409, { error: "This drop is already sent." });
    const { pin, minutes } = await readJson(req);
    if (!/^\d{4,8}$/.test(String(pin))) return send(res, 400, { error: "The PIN must be 4 to 8 digits." });
    const mins = Math.round(Number(minutes));
    if (!(mins >= 1 && mins <= MAX_MINUTES)) return send(res, 400, { error: "Pick a time between 1 minute and 7 days." });
    if (!drop.files.some(f => f && f.done)) return send(res, 400, { error: "Add at least one file." });
    drop.salt = crypto.randomBytes(16).toString("hex");
    drop.pinHash = hashPin(String(pin), drop.salt);
    drop.sealed = true;
    drop.expiresAt = Date.now() + mins * 60_000;
    await save(drop);
    return send(res, 200, { code: drop.code, expiresAt: drop.expiresAt });
  }

  // POST /api/drops/:code/unlock {pin}
  if (req.method === "POST" && sub === "unlock") {
    if (!drop.sealed) return send(res, 404, { error: "This drop is not ready yet." });
    if (rateLimited(req.socket.remoteAddress)) return send(res, 429, { error: "Too many attempts. Wait a few minutes." });
    const { pin } = await readJson(req);
    if (!same(hashPin(String(pin ?? ""), drop.salt), drop.pinHash)) {
      drop.tries += 1;
      if (drop.tries >= MAX_TRIES) { await destroy(drop.code); return send(res, 410, { error: "Too many wrong PINs. The drop was destroyed." }); }
      await save(drop);
      const left = MAX_TRIES - drop.tries;
      return send(res, 403, { error: `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.`, triesLeft: left });
    }
    return send(res, 200, { files: publicFiles(drop), expiresAt: drop.expiresAt, token: tokenFor(drop) });
  }

  // GET /api/drops/:code/files/:i?t=token[&inline=1]
  if (req.method === "GET" && sub === "files" && idxRaw !== undefined) {
    if (!drop.sealed || !same(String(url.searchParams.get("t") || ""), tokenFor(drop))) return send(res, 403, { error: "Locked." });
    const i = Number(idxRaw);
    const f = drop.files[i];
    if (!f || !f.done) return send(res, 404, { error: "No such file." });
    const inline = url.searchParams.get("inline") === "1" && INLINE_TYPES.has(f.type);
    const ascii = f.name.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "'");
    res.writeHead(200, {
      "content-type": inline ? f.type : "application/octet-stream",
      "content-length": f.size,
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "cache-control": "private, no-store",
    });
    fs.createReadStream(path.join(dirOf(drop.code), String(i))).pipe(res);
    return;
  }

  send(res, 404, { error: "Not found." });
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".json": "application/json" };

async function staticFile(req, res, url) {
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) { res.writeHead(400); return res.end(); }
  try { if ((await fsp.stat(file)).isDirectory()) file = path.join(file, "index.html"); }
  catch { file = path.join(DIST, "index.html"); } // single-page app fallback
  try {
    const body = await fsp.readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream", "cache-control": file.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "no-cache" });
    res.end(body);
  } catch { res.writeHead(404); res.end("Run `pnpm build` first."); }
}

http.createServer((req, res) => {
  const url = new URL(req.url, "http://easeshare");
  const handler = url.pathname.startsWith("/api/drops") ? api : staticFile;
  handler(req, res, url).catch(err => { console.error(err); if (!res.headersSent) send(res, 500, { error: "Something went wrong." }); });
}).listen(PORT, HOST, () => {
  console.log(`EaseShare on http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
  if (HOST === "0.0.0.0") console.log("Listening on all networks: other devices can reach it via this laptop's IP.");
});
