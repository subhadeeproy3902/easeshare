// The signaling mailbox client. Only the WebRTC handshake goes through EaseShare's own server
// (a Netlify Function), and every message is encrypted here first with a key made from the share
// code, so the server stores ciphertext that is deleted as soon as the other side reads it.

export type Room = { code: string; key: string; expiresAt: number };

async function json<T>(res: Response): Promise<T> {
  const body = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body as T;
}
const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

export const openRoom = (minutes: number) => postJson("/api/rooms", { minutes }).then(r => json<Room>(r));
export const peekRoom = (code: string) => fetch(`/api/rooms/${code}`, { cache: "no-store" }).then(r => json<{ online: boolean; expiresAt: number }>(r));
export const closeRoom = (room: Room) => fetch(`/api/rooms/${room.code}`, { method: "DELETE", headers: { "x-room-key": room.key } }).catch(() => {});
/** For a closing tab: a beacon still goes out when fetch would be cancelled. */
export const closeRoomBeacon = (room: Room) =>
  navigator.sendBeacon?.(`/api/rooms/${room.code}/close`, new Blob([JSON.stringify({ key: room.key })], { type: "application/json" }));

export const postMessage = (code: string, to: string, data: string) => postJson(`/api/rooms/${code}/inbox/${to}`, { data }).then(r => json(r));
export const readMessages = (code: string, me: string, key?: string) =>
  fetch(`/api/rooms/${code}/inbox/${me}`, { cache: "no-store", headers: key ? { "x-room-key": key } : {} }).then(r => json<{ messages: string[] }>(r)).then(r => r.messages);

// ---- encryption of handshake messages --------------------------------------------------------

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));

/** Web Crypto exists only on https and localhost. A plain-http LAN address (pnpm start:lan) falls back to
 *  unencrypted handshakes, which are accepted only when the page itself is on plain http. */
const canEncrypt = () => typeof crypto !== "undefined" && !!crypto.subtle;

export type Cipher = { seal(obj: unknown): Promise<string>; open<T>(text: string): Promise<T | null> };

export async function cipherFor(code: string): Promise<Cipher> {
  if (!canEncrypt()) {
    return {
      seal: async obj => `p.${JSON.stringify(obj)}`,
      open: async <T,>(text: string) => {
        if (isSecureContext || !text.startsWith("p.")) return null;
        try { return JSON.parse(text.slice(2)) as T; } catch { return null; }
      },
    };
  }
  const base = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode("easeshare/signal/v1"), iterations: 150_000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  return {
    async seal(obj) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj))));
      return `e.${b64(iv)}.${b64(ct)}`;
    },
    async open<T>(text: string) {
      const [kind, iv, ct] = text.split(".");
      if (kind !== "e" || !iv || !ct) return null;
      try { return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, key, unb64(ct)))) as T; }
      catch { return null; } // wrong code, or tampered
    },
  };
}

/** A random id for this browser's mailbox (only someone holding it can read what is sent there). */
export function peerId() {
  return b64(crypto.getRandomValues(new Uint8Array(18)));
}

// ---- helpers ----------------------------------------------------------------------------------

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const prettyCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export function timeLeft(ms: number) {
  if (ms <= 0) return "Expired";
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h left`;
  if (h) return `${h}h ${m}m left`;
  if (m) return `${m}m ${s % 60}s left`;
  return `${s}s left`;
}
