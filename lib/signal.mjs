// EaseShare signaling: a tiny mailbox that lets two browsers exchange the WebRTC handshake.
// It never sees a file. The browsers encrypt every message before posting it, a message is deleted
// as soon as it is read, and anything unread is swept after 10 minutes.
// Runs unchanged on Netlify Functions (Netlify Blobs) and on the local Node server (filesystem store).
import crypto from "node:crypto";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const MESSAGE_TTL = 10 * 60_000;
const MAX_MESSAGE = 16 * 1024; // an encrypted offer with all its candidates is ~2-4 KB
const MAX_WAITING = 20; // unread messages per mailbox
const ONLINE_WINDOW = 25_000; // the sender counts as online if it checked its mailbox this recently
const SEEN_EVERY = 8_000; // how often a sender poll refreshes "seen" (saves writes)
// A peer-to-peer share has no timer: it lives while the sender's page keeps checking its mailbox.
// If the page goes quiet for this long (closed without a goodbye, laptop asleep), the room is dropped.
const IDLE = 10 * 60_000;

const CODE = /^[A-Z0-9]{6}$/;
const PEER = /^(host|[A-Za-z0-9_-]{16,32})$/;

const K = {
  room: code => `r/${code}`,
  box: (code, to) => `m/${code}/${to}/`,
  msg: (code, to, id) => `m/${code}/${to}/${id}`,
};

const json = (status, body) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const fail = (status, error) => json(status, { error });
const sha = text => crypto.createHash("sha256").update(String(text)).digest();
const sameKey = (key, hash) => typeof key === "string" && key.length > 0 && typeof hash === "string" && crypto.timingSafeEqual(sha(key), Buffer.from(hash, "base64url"));

async function readBody(req, limit) {
  const declared = Number(req.headers.get("content-length") || 0);
  if (declared > limit) return null;
  const text = await req.text();
  if (text.length > limit) return null;
  try { return JSON.parse(text || "{}"); } catch { return {}; }
}

/** store: { get(key, {type}), setJSON(key, obj), delete(key), list({prefix}) -> {blobs:[{key}]} }
 *  taken(code): true if an upload share already uses this code (both kinds share one code space). */
export function createSignal(store, { taken = async () => false } = {}) {
  // Best-effort limits per IP (per function instance): rooms opened and messages posted.
  const buckets = new Map();
  function limited(ip, kind, max) {
    if (!ip) return false;
    const now = Date.now(), id = `${kind}:${ip}`, e = buckets.get(id);
    if (!e || e.reset < now) { buckets.set(id, { n: 1, reset: now + 10 * 60_000 }); return false; }
    return ++e.n > max;
  }

  const keys = async prefix => (await store.list({ prefix })).blobs.map(b => b.key);
  const removeAll = async list => { for (let i = 0; i < list.length; i += 20) await Promise.all(list.slice(i, i + 20).map(k => store.delete(k))); };

  async function room(code) {
    if (!CODE.test(code)) return null;
    const r = await store.get(K.room(code), { type: "json" });
    if (!r) return null;
    if (r.expiresAt <= Date.now()) { await close(code); return null; }
    return r;
  }
  async function close(code) {
    await store.delete(K.room(code));
    await removeAll(await keys(`m/${code}/`));
  }

  async function open() {
    for (let attempt = 0; attempt < 8; attempt++) {
      const bytes = crypto.randomBytes(6);
      const code = Array.from(bytes, b => ALPHABET[b % ALPHABET.length]).join("");
      if ((await store.get(K.room(code), { type: "json" })) || (await taken(code))) continue;
      const key = crypto.randomBytes(24).toString("base64url");
      const now = Date.now();
      const r = { code, keyHash: sha(key).toString("base64url"), createdAt: now, expiresAt: now + IDLE, seen: now };
      await store.setJSON(K.room(code), r);
      return json(201, { code, key });
    }
    return fail(503, "Could not create a code. Try again.");
  }

  async function post(code, to, req, ip) {
    if (limited(ip, "msg", 240)) return fail(429, "Too many requests. Wait a few minutes.");
    const r = await room(code);
    if (!r) return fail(404, "This share is closed or the code is wrong.");
    const body = await readBody(req, MAX_MESSAGE);
    if (!body || typeof body.data !== "string" || !body.data || body.data.length > MAX_MESSAGE) return fail(413, "Message too large.");
    if ((await keys(K.box(code, to))).length >= MAX_WAITING) return fail(429, "Mailbox full. Try again shortly.");
    const id = `${Date.now().toString(36).padStart(9, "0")}-${crypto.randomBytes(4).toString("hex")}`;
    await store.setJSON(K.msg(code, to, id), { data: body.data, at: Date.now() });
    return json(204);
  }

  async function read(code, to, req) {
    const r = await room(code);
    if (!r) return fail(404, "This share is closed or the code is wrong.");
    if (to === "host") {
      if (!sameKey(req.headers.get("x-room-key"), r.keyHash)) return fail(403, "Not allowed.");
      const now = Date.now();
      if (now - r.seen > SEEN_EVERY) await store.setJSON(K.room(code), { ...r, seen: now, expiresAt: now + IDLE });
    }
    const list = (await keys(K.box(code, to))).sort();
    const messages = [];
    for (const k of list) {
      const m = await store.get(k, { type: "json" });
      await store.delete(k); // read once, then gone
      if (m && Date.now() - m.at < MESSAGE_TTL) messages.push(m.data);
    }
    return json(200, { messages });
  }

  async function handle(req, { ip } = {}) {
    const { pathname } = new URL(req.url);
    const parts = pathname.replace(/^\/api\/?/, "").split("/").filter(Boolean);
    const [root, code, sub, to] = parts;
    if (root !== "rooms") return fail(404, "Not found.");

    if (parts.length === 1 && req.method === "POST") {
      if (limited(ip, "room", 30)) return fail(429, "Too many shares started. Wait a few minutes.");
      return open();
    }
    if (!CODE.test(code ?? "")) return fail(404, "This share is closed or the code is wrong.");

    if (parts.length === 2 && req.method === "GET") {
      const r = await room(code);
      if (!r) return fail(404, "This share is closed or the code is wrong.");
      return json(200, { online: Date.now() - r.seen < ONLINE_WINDOW });
    }
    // The sender stops sharing: DELETE with the key header, or a POST beacon from a closing tab.
    if ((parts.length === 2 && req.method === "DELETE") || (sub === "close" && parts.length === 3 && req.method === "POST")) {
      const r = await room(code);
      if (!r) return json(204);
      const key = req.method === "DELETE" ? req.headers.get("x-room-key") : (await readBody(req, 1024))?.key;
      if (!sameKey(key, r.keyHash)) return fail(403, "Not allowed.");
      await close(code);
      return json(204);
    }
    if (sub === "inbox" && parts.length === 4 && PEER.test(to ?? "")) {
      if (req.method === "POST") return post(code, to, req, ip);
      if (req.method === "GET") return read(code, to, req);
    }
    return fail(404, "Not found.");
  }

  /** Removes rooms whose sender went quiet and any message left unread for 10 minutes. */
  async function sweep() {
    const now = Date.now();
    let removed = 0;
    const live = new Set();
    for (const k of await keys("r/")) {
      const r = await store.get(k, { type: "json" });
      if (!r || r.expiresAt <= now) { await close(k.slice(2)); removed++; } else live.add(r.code);
    }
    const stale = (await keys("m/")).filter(k => {
      const [, code, , id] = k.split("/");
      const at = parseInt(String(id).split("-")[0], 36);
      return !live.has(code) || !(now - at < MESSAGE_TTL);
    });
    await removeAll(stale);
    return removed + stale.length;
  }

  return { handle, sweep };
}
