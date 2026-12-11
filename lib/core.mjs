// EaseShare API core. Runs unchanged on Netlify Functions (Netlify Blobs) and on the local
// Node server (filesystem store). Files are uploaded and downloaded in chunks, because a
// serverless request or response is capped at a few megabytes.
import crypto from "node:crypto";

const MB = 1024 * 1024;
const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
const env = typeof process !== "undefined" ? process.env : {};

export const LIMITS = {
  maxFile: num(env.EASESHARE_MAX_FILE_MB, 100) * MB,
  maxTotal: num(env.EASESHARE_MAX_TOTAL_MB, 250) * MB,
  maxFiles: num(env.EASESHARE_MAX_FILES, 10),
  chunkSize: 3 * MB,
};
const DRAFT_TTL = 60 * 60 * 1000;
const MAX_MINUTES = 7 * 24 * 60;
const MAX_TRIES = 5;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const fail = (status, error) => json(status, { error });
const same = (a, b) => typeof a === "string" && typeof b === "string" && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString("hex");
const cleanName = name => (String(name || "file").replace(/[\/\\\x00-\x1f\x7f]/g, "_").trim() || "file").slice(0, 200);
const randomId = (n = 10) => crypto.randomBytes(n).toString("base64url").slice(0, n);
const deadline = meta => (meta.sealed ? meta.expiresAt : meta.createdAt + DRAFT_TTL);

const K = {
  meta: code => `d/${code}/meta`,
  files: code => `d/${code}/f/`,
  file: (code, id) => `d/${code}/f/${id}`,
  chunks: (code, id) => `d/${code}/c/${id}/`,
  chunk: (code, id, n) => `d/${code}/c/${id}/${n}`,
};

async function readJson(req) {
  try { return JSON.parse((await req.text()) || "{}"); } catch { return {}; }
}

/** store: { get(key, {type}), set(key, data), setJSON(key, obj), delete(key), list({prefix}) -> {blobs:[{key}]} }
 *  taken(code): true if a peer-to-peer share already uses this code (both kinds share one code space). */
export function createApi(store, { taken = async () => false } = {}) {
  let secretPromise;
  const secret = () => (secretPromise ??= (async () => {
    if (env.EASESHARE_SECRET) return env.EASESHARE_SECRET;
    const saved = await store.get("secret", { type: "json" });
    if (saved?.value) return saved.value;
    const value = crypto.randomBytes(32).toString("hex");
    await store.setJSON("secret", { value });
    return value;
  })());
  const tokenFor = async meta => crypto.createHmac("sha256", await secret()).update(`${meta.code}:${meta.expiresAt}`).digest("base64url");

  const keys = async prefix => (await store.list({ prefix })).blobs.map(b => b.key);
  async function purge(code) {
    const all = await keys(`d/${code}/`);
    for (let i = 0; i < all.length; i += 20) await Promise.all(all.slice(i, i + 20).map(k => store.delete(k)));
  }
  async function load(code) {
    if (!/^[A-Z0-9]{6}$/.test(code)) return null;
    const meta = await store.get(K.meta(code), { type: "json" });
    if (!meta) return null;
    if (Date.now() >= deadline(meta)) { await purge(code); return null; }
    return meta;
  }
  async function files(code) {
    const list = await Promise.all((await keys(K.files(code))).map(k => store.get(k, { type: "json" })));
    return list.filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
  }
  const publicFile = f => ({ id: f.id, name: f.name, size: f.size, type: f.type, chunks: f.chunks });

  const attempts = new Map(); // best effort per instance
  function rateLimited(ip) {
    if (!ip) return false;
    const now = Date.now(), e = attempts.get(ip);
    if (!e || e.reset < now) { attempts.set(ip, { n: 1, reset: now + 10 * 60_000 }); return false; }
    return ++e.n > 30;
  }

  async function sweep() {
    const metas = (await keys("d/")).filter(k => k.endsWith("/meta"));
    let removed = 0;
    for (const k of metas) {
      const meta = await store.get(k, { type: "json" });
      if (!meta || Date.now() >= deadline(meta)) { await purge(k.split("/")[1]); removed++; }
    }
    return removed;
  }

  async function handle(req, { ip } = {}) {
    const url = new URL(req.url);
    const p = url.pathname.replace(/\/+$/, "").split("/").filter(Boolean); // ["api", ...]
    const m = req.method;

    if (m === "GET" && p[1] === "config") return json(200, LIMITS);
    if (p[1] !== "drops") return fail(404, "Not found.");

    if (m === "POST" && p.length === 2) {
      let code;
      do code = Array.from(crypto.randomBytes(6), b => ALPHABET[b % ALPHABET.length]).join("");
      while ((await store.get(K.meta(code), { type: "json" })) || (await taken(code)));
      const meta = { code, key: randomId(32), createdAt: Date.now(), sealed: false, tries: 0 };
      await store.setJSON(K.meta(code), meta);
      return json(201, { code, key: meta.key, ...LIMITS });
    }

    const code = String(p[2] || "").toUpperCase();
    const meta = await load(code);
    if (!meta) return fail(404, "This share has expired or never existed.");
    const owner = same(req.headers.get("x-upload-key") || "", meta.key);
    const draftOnly = () => (!owner ? fail(403, "Not your share.") : meta.sealed ? fail(409, "This share is already live.") : null);

    // /api/drops/:code
    if (p.length === 3) {
      if (m === "GET") {
        if (!meta.sealed) return fail(404, "This share is not ready yet.");
        const done = (await files(code)).filter(f => f.done);
        return json(200, { count: done.length, size: done.reduce((s, f) => s + f.size, 0), expiresAt: meta.expiresAt });
      }
      if (m === "DELETE") {
        if (!owner) return fail(403, "Not your share.");
        await purge(code);
        return json(200, { ok: true });
      }
    }

    // POST /api/drops/:code/files {name, type, size}
    if (m === "POST" && p[3] === "files" && p.length === 4) {
      const blocked = draftOnly(); if (blocked) return blocked;
      const body = await readJson(req);
      const size = Math.floor(Number(body.size));
      if (!(size >= 0)) return fail(400, "Missing file size.");
      if (size > LIMITS.maxFile) return fail(413, `Files can be up to ${LIMITS.maxFile / MB} MB.`);
      const existing = await files(code);
      if (existing.length >= LIMITS.maxFiles) return fail(413, `Up to ${LIMITS.maxFiles} files per share.`);
      if (existing.reduce((s, f) => s + f.size, 0) + size > LIMITS.maxTotal) return fail(413, `Up to ${LIMITS.maxTotal / MB} MB per share.`);
      const f = { id: randomId(10), name: cleanName(body.name), type: String(body.type || "application/octet-stream").slice(0, 120), size, chunks: Math.ceil(size / LIMITS.chunkSize), done: size === 0, createdAt: Date.now() };
      await store.setJSON(K.file(code, f.id), f);
      return json(201, { id: f.id, chunks: f.chunks, chunkSize: LIMITS.chunkSize });
    }

    const fileId = p[4];
    const fileMeta = fileId && /^[A-Za-z0-9_-]{10}$/.test(fileId) ? await store.get(K.file(code, fileId), { type: "json" }) : null;
    if (p[3] === "files" && fileId && !fileMeta) return fail(404, "No such file.");

    // PUT /api/drops/:code/files/:id/chunks/:n
    if (m === "PUT" && p[5] === "chunks" && p.length === 7) {
      const blocked = draftOnly(); if (blocked) return blocked;
      const n = Number(p[6]);
      if (!Number.isInteger(n) || n < 0 || n >= fileMeta.chunks) return fail(400, "Bad chunk.");
      const data = await req.arrayBuffer();
      const expected = n === fileMeta.chunks - 1 ? fileMeta.size - n * LIMITS.chunkSize : LIMITS.chunkSize;
      if (data.byteLength !== expected) return fail(400, "Chunk size mismatch.");
      await store.set(K.chunk(code, fileId, n), data);
      return json(200, { ok: true });
    }

    // POST /api/drops/:code/files/:id/complete
    if (m === "POST" && p[5] === "complete") {
      const blocked = draftOnly(); if (blocked) return blocked;
      const have = (await keys(K.chunks(code, fileId))).length;
      if (have !== fileMeta.chunks) return fail(400, "Some parts of the file are missing. Try again.");
      await store.setJSON(K.file(code, fileId), { ...fileMeta, done: true });
      return json(200, { ok: true });
    }

    // DELETE /api/drops/:code/files/:id
    if (m === "DELETE" && p[3] === "files" && p.length === 5) {
      const blocked = draftOnly(); if (blocked) return blocked;
      for (const k of await keys(K.chunks(code, fileId))) await store.delete(k);
      await store.delete(K.file(code, fileId));
      return json(200, { ok: true });
    }

    // POST /api/drops/:code/seal {pin, minutes}
    if (m === "POST" && p[3] === "seal") {
      const blocked = draftOnly(); if (blocked) return blocked;
      const { pin, minutes } = await readJson(req);
      if (!/^\d{4,8}$/.test(String(pin))) return fail(400, "The PIN must be 4 to 8 digits.");
      const mins = Math.round(Number(minutes));
      if (!(mins >= 1 && mins <= MAX_MINUTES)) return fail(400, "Pick a time between 1 minute and 7 days.");
      const all = await files(code);
      if (!all.some(f => f.done)) return fail(400, "Add at least one file.");
      for (const f of all.filter(f => !f.done)) { for (const k of await keys(K.chunks(code, f.id))) await store.delete(k); await store.delete(K.file(code, f.id)); }
      meta.salt = crypto.randomBytes(16).toString("hex");
      meta.pinHash = hashPin(String(pin), meta.salt);
      meta.sealed = true;
      meta.expiresAt = Date.now() + mins * 60_000;
      await store.setJSON(K.meta(code), meta);
      return json(200, { code, expiresAt: meta.expiresAt });
    }

    // POST /api/drops/:code/unlock {pin}
    if (m === "POST" && p[3] === "unlock") {
      if (!meta.sealed) return fail(404, "This share is not ready yet.");
      if (rateLimited(ip)) return fail(429, "Too many attempts. Wait a few minutes.");
      const { pin } = await readJson(req);
      if (!same(hashPin(String(pin ?? ""), meta.salt), meta.pinHash)) {
        meta.tries += 1;
        if (meta.tries >= MAX_TRIES) { await purge(code); return fail(410, "Too many wrong PINs. The share was deleted."); }
        await store.setJSON(K.meta(code), meta);
        const left = MAX_TRIES - meta.tries;
        return json(403, { error: `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.`, triesLeft: left });
      }
      const done = (await files(code)).filter(f => f.done).map(publicFile);
      return json(200, { files: done, expiresAt: meta.expiresAt, token: await tokenFor(meta), chunkSize: LIMITS.chunkSize });
    }

    // GET /api/drops/:code/files/:id/chunks/:n?t=
    if (m === "GET" && p[5] === "chunks" && p.length === 7) {
      if (!meta.sealed || !same(url.searchParams.get("t") || "", await tokenFor(meta))) return fail(403, "Locked.");
      if (!fileMeta.done) return fail(404, "No such file.");
      const data = await store.get(K.chunk(code, fileId, Number(p[6])), { type: "arrayBuffer" });
      if (!data) return fail(404, "Missing part.");
      return new Response(data, { status: 200, headers: { "content-type": "application/octet-stream", "content-length": String(data.byteLength), "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
    }

    return fail(404, "Not found.");
  }

  return { handle, sweep };
}
