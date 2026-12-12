// Peer-to-peer transfer. Files go straight from the sender's browser to the receiver's browser
// over a WebRTC data channel (DTLS-encrypted end to end). EaseShare's own mailbox (/api) carries
// only the encrypted handshake; Cloudflare's public STUN server only tells each browser its public
// address. There is no relay: if two networks can't reach each other directly, the transfer can't start.
import type { FileSource, ShareFile } from "./source";
import { cipherFor, closeRoom, closeRoomBeacon, openRoom, peekRoom, peerId, postMessage, readMessages, type Cipher, type Room } from "./api";

export const RTC: RTCConfiguration = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] };
const CHUNK = 64 * 1024; // works everywhere; used when the browsers don't report a larger safe size
const MAX_CHUNK = 256 * 1024; // Chrome's ceiling; bigger messages make Firefox much faster
const BLOCK = 1024 * 1024; // read from disk 1 MB at a time
const HIGH = 8 * 1024 * 1024; // pause when this much is queued in the channel
const LOW = 2 * 1024 * 1024; // resume below this
const SPILL = 16 * 1024 * 1024; // receiver folds chunks into a Blob every 16 MB (lets the browser page it out)
export const MAX_TRIES = 5;
const MAX_RECEIVERS = 12;

export type PeerFile = ShareFile & { i: number };
const indexOf = (file: ShareFile) => Number(file.id);
export type ByeReason = "stopped" | "expired" | "pin";
type Wire = { i: number; name: string; size: number; type: string };
type Msg =
  | { t: "hello"; role: "sender" | "receiver" }
  | { t: "info"; count: number; size: number; left: number }
  | { t: "pin"; pin: string }
  | { t: "denied"; left: number }
  | { t: "bye"; reason: ByeReason }
  | { t: "manifest"; files: Wire[] }
  | { t: "files"; files: Wire[] } // files added while sharing
  | { t: "thumb"; i: number; data: string }
  | { t: "get"; i: number }
  | { t: "start"; i: number; size: number }
  | { t: "end"; i: number };
type Signal = { t: "offer"; from: string; sdp: string } | { t: "answer"; sdp: string } | { t: "busy" };

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const isInt = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < max;
const status = (err: unknown) => (err as { status?: number })?.status;

function parse(data: string): Msg | null {
  try { const m = JSON.parse(data); return m && typeof m.t === "string" ? m : null; } catch { return null; }
}
function send(dc: RTCDataChannel | undefined, msg: Msg) {
  if (dc?.readyState === "open") dc.send(JSON.stringify(msg));
}

/** Waits until the browser has collected its addresses (or 2.5 s), so the whole offer goes in one message. */
function gathered(pc: RTCPeerConnection, ms = 2500) {
  return new Promise<void>(resolve => {
    if (pc.iceGatheringState === "complete") return resolve();
    const done = () => { clearTimeout(timer); pc.removeEventListener("icegatheringstatechange", check); pc.removeEventListener("icecandidate", last); resolve(); };
    const check = () => { if (pc.iceGatheringState === "complete") done(); };
    const last = (e: RTCPeerConnectionIceEvent) => { if (!e.candidate) done(); };
    const timer = setTimeout(done, ms);
    pc.addEventListener("icegatheringstatechange", check);
    pc.addEventListener("icecandidate", last);
  });
}

/** Resolves once the channel's queue is below the low mark; rejects if it closes. */
function drained(dc: RTCDataChannel) {
  return new Promise<void>((resolve, reject) => {
    const off = () => { dc.removeEventListener("bufferedamountlow", ok); dc.removeEventListener("close", bad); };
    const ok = () => { off(); resolve(); };
    const bad = () => { off(); reject(new Error("closed")); };
    dc.addEventListener("bufferedamountlow", ok);
    dc.addEventListener("close", bad);
  });
}

// ---- thumbnails (made by the sender, so the receiver sees pictures before any full file moves) ----

const THUMBABLE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);

async function thumbnail(file: File): Promise<string | null> {
  if (!THUMBABLE.has(file.type) || file.size > 60 * 1024 * 1024) return null;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 480 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    for (const q of [0.72, 0.5, 0.32]) {
      const url = canvas.toDataURL("image/jpeg", q);
      if (url.length < 48_000) return url;
    }
  } catch { /* not decodable here (HEIC, damaged…) */ }
  return null;
}
async function thumbnails(files: File[]) {
  const out: (string | null)[] = [];
  for (const f of files) out.push(await thumbnail(f)); // one at a time keeps memory flat
  return out;
}

// ---- sender ---------------------------------------------------------------------------------

export type Receiver = {
  id: string;
  n: number;
  state: "connecting" | "locked" | "open" | "gone" | "failed";
  done: number;
  bytes: number;
  current?: { name: string; sent: number; size: number };
};
export type HostEvents = {
  onReceivers(list: Receiver[]): void;
  onTries(used: number): void;
  onEnd(reason: ByeReason): void;
};

export class Host {
  readonly code: string;
  readonly files: File[];
  private readonly pin: string;
  private readonly room: Room;
  private readonly cipher: Cipher;
  private ev: HostEvents = { onReceivers() {}, onTries() {}, onEnd() {} };
  private readonly peers = new Map<string, HostPeer>();
  thumbs: Promise<(string | null)[]>;
  private tries = 0;
  private count = 0;
  private lastSignal = 0;
  private notifyTimer = 0;
  ended = false;

  /** No timer: the share lives while this page is open (the server drops a room whose page went quiet). */
  static async start(files: File[], pin: string) {
    const room = await openRoom();
    return new Host(room, await cipherFor(room.code), files, pin);
  }

  private constructor(room: Room, cipher: Cipher, files: File[], pin: string) {
    this.room = room; this.cipher = cipher; this.files = files; this.pin = pin;
    this.code = room.code;
    this.thumbs = thumbnails(files);
    void this.listen();
  }

  /** Connects the page; it gets the current state straight away. */
  setEvents(ev: HostEvents) {
    this.ev = ev;
    ev.onTries(this.tries);
    this.changed();
  }

  /** Adds files while sharing. Indices only ever grow, so receivers' lists stay valid. */
  add(added: File[]) {
    if (this.ended || !added.length) return;
    const from = this.files.length;
    this.files.push(...added);
    const wire = added.map((f, k) => ({ i: from + k, name: f.name, size: f.size, type: f.type || "application/octet-stream" }));
    for (const p of this.peers.values()) p.announce({ t: "files", files: wire });
    const mine = thumbnails(added);
    this.thumbs = Promise.all([this.thumbs, mine]).then(([a, b]) => [...a, ...b]);
    void mine.then(list => { for (const p of this.peers.values()) list.forEach((data, k) => { if (data) p.announce({ t: "thumb", i: from + k, data }); }); });
    this.changed();
  }

  get totalSize() { return this.files.reduce((s, f) => s + f.size, 0); }
  get triesLeft() { return MAX_TRIES - this.tries; }

  /** Checks the mailbox for new receivers: every second while someone is connecting, every 2.5 s otherwise. */
  private async listen() {
    let failures = 0;
    while (!this.ended) {
      try {
        const messages = await readMessages(this.code, "host", this.room.key);
        failures = 0;
        if (messages.length) this.lastSignal = Date.now();
        for (const m of messages) void this.onSignal(m);
      } catch (err) {
        if (this.ended) return;
        if (status(err) === 404) return this.stop("expired"); // the room is gone (expired and swept)
        failures++;
      }
      const busy = Date.now() - this.lastSignal < 30_000 || [...this.peers.values()].some(p => p.state === "connecting");
      await sleep(busy ? 1000 : Math.min(2500 * 2 ** Math.min(failures, 2), 10_000));
    }
  }

  private async onSignal(text: string) {
    const msg = await this.cipher.open<Signal>(text);
    if (this.ended || !msg || msg.t !== "offer" || typeof msg.sdp !== "string" || !/^[A-Za-z0-9_-]{16,32}$/.test(msg.from ?? "")) return;
    if (this.peers.has(msg.from)) return;
    const live = [...this.peers.values()].filter(p => p.state !== "gone" && p.state !== "failed").length;
    if (live >= MAX_RECEIVERS) { await postMessage(this.code, msg.from, await this.cipher.seal({ t: "busy" })).catch(() => {}); return; }
    const peer = new HostPeer(this, msg.from, ++this.count);
    this.peers.set(msg.from, peer);
    this.changed();
    try {
      const sdp = await peer.answer(msg.sdp);
      await postMessage(this.code, msg.from, await this.cipher.seal({ t: "answer", sdp }));
    } catch { peer.drop("failed"); }
  }

  checkPin(peer: HostPeer, pin: unknown) {
    if (this.ended) return;
    if (typeof pin === "string" && pin === this.pin) return peer.unlock();
    this.tries++;
    this.ev.onTries(this.tries);
    if (this.tries >= MAX_TRIES) return this.stop("pin");
    peer.send({ t: "denied", left: MAX_TRIES - this.tries });
  }

  info(): Msg { return { t: "info", count: this.files.length, size: this.totalSize, left: this.triesLeft }; }
  manifest(): Msg {
    return { t: "manifest", files: this.files.map((f, i) => ({ i, name: f.name, size: f.size, type: f.type || "application/octet-stream" })) };
  }

  /** Progress updates are batched to about 6 a second. */
  changed() {
    if (this.notifyTimer) return;
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = 0;
      this.ev.onReceivers([...this.peers.values()].map(p => p.snapshot()));
    }, 160);
  }

  stop(reason: ByeReason = "stopped") {
    if (this.ended) return;
    this.ended = true;
    for (const p of this.peers.values()) p.send({ t: "bye", reason });
    setTimeout(() => this.peers.forEach(p => p.close()), 400); // let the goodbyes leave first
    void closeRoom(this.room);
    this.changed();
    this.ev.onEnd(reason);
  }

  /** The tab is closing: tell receivers and close the room with a beacon (fetch would be cancelled). */
  pageClosing() {
    if (this.ended) return;
    this.ended = true;
    for (const p of this.peers.values()) p.send({ t: "bye", reason: "stopped" });
    closeRoomBeacon(this.room);
  }
}

class HostPeer {
  readonly pc = new RTCPeerConnection(RTC);
  dc?: RTCDataChannel;
  state: Receiver["state"] = "connecting";
  private unlocked = false;
  private queue: number[] = [];
  private pumping = false;
  private done = 0;
  private bytes = 0;
  private current?: { name: string; sent: number; size: number };
  private giveUp: number;

  constructor(private host: Host, readonly id: string, readonly n: number) {
    this.pc.ondatachannel = e => this.attach(e.channel);
    this.pc.onconnectionstatechange = () => { if (this.pc.connectionState === "failed") this.drop("failed"); };
    this.giveUp = window.setTimeout(() => { if (this.state === "connecting") this.drop("failed"); }, 45_000);
  }

  async answer(offer: string) {
    await this.pc.setRemoteDescription({ type: "offer", sdp: offer });
    await this.pc.setLocalDescription(await this.pc.createAnswer());
    await gathered(this.pc);
    return this.pc.localDescription!.sdp;
  }

  private attach(dc: RTCDataChannel) {
    this.dc = dc;
    dc.binaryType = "arraybuffer";
    dc.bufferedAmountLowThreshold = LOW;
    const opened = () => { clearTimeout(this.giveUp); if (this.state === "connecting") this.state = "locked"; this.host.changed(); };
    if (dc.readyState === "open") opened(); else dc.onopen = opened;
    dc.onclose = () => this.drop("gone");
    dc.onmessage = e => {
      if (typeof e.data !== "string") return;
      const m = parse(e.data);
      if (!m) return;
      if (m.t === "hello") this.send(this.host.info());
      else if (m.t === "pin" && !this.unlocked) this.host.checkPin(this, m.pin);
      else if (m.t === "get" && this.unlocked && isInt(m.i, this.host.files.length)) { this.queue.push(m.i); void this.pump(); }
    };
  }

  send(msg: Msg) { send(this.dc, msg); }

  /** Sends only to receivers who already unlocked the files. */
  announce(msg: Msg) { if (this.unlocked) this.send(msg); }

  unlock() {
    this.unlocked = true;
    this.state = "open";
    this.send(this.host.manifest());
    this.host.changed();
    void this.host.thumbs.then(list => list.forEach((data, i) => { if (data) this.send({ t: "thumb", i, data }); }));
  }

  /** Sends requested files one after another, 64 KB at a time, never letting more than 8 MB queue up. */
  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length && this.dc?.readyState === "open" && !this.host.ended) {
        const i = this.queue.shift()!;
        const file = this.host.files[i]!;
        const cur = (this.current = { name: file.name, sent: 0, size: file.size });
        this.host.changed();
        this.send({ t: "start", i, size: file.size });
        // The largest message both browsers accept (negotiated in the handshake), capped at 256 KB.
        const max = this.pc.sctp?.maxMessageSize ?? 0;
        const chunk = max >= MAX_CHUNK ? MAX_CHUNK : max >= 1024 ? Math.floor(max / 1024) * 1024 : CHUNK;
        let next: Promise<ArrayBuffer> | null = file.slice(0, BLOCK).arrayBuffer();
        for (let off = 0; off < file.size; off += BLOCK) {
          const buf: ArrayBuffer = await next!;
          next = off + BLOCK < file.size ? file.slice(off + BLOCK, off + 2 * BLOCK).arrayBuffer() : null; // read ahead
          next?.catch(() => {});
          for (let p = 0; p < buf.byteLength; p += chunk) {
            const dc = this.dc;
            if (dc.readyState !== "open" || this.host.ended) throw new Error("closed");
            if (dc.bufferedAmount > HIGH) await drained(dc);
            dc.send(new Uint8Array(buf, p, Math.min(chunk, buf.byteLength - p)));
          }
          cur.sent += buf.byteLength;
          this.bytes += buf.byteLength;
          this.host.changed();
        }
        this.send({ t: "end", i });
        this.done++;
        this.current = undefined;
        this.host.changed();
      }
    } catch { /* the channel closed; drop() reports it */ }
    finally { this.pumping = false; }
  }

  snapshot(): Receiver {
    return { id: this.id, n: this.n, state: this.state, done: this.done, bytes: this.bytes, current: this.current && { ...this.current } };
  }

  drop(state: "gone" | "failed") {
    if (this.state === "gone" || this.state === "failed") return;
    this.state = this.state === "connecting" ? "failed" : state;
    clearTimeout(this.giveUp);
    this.current = undefined;
    this.close();
    this.host.changed();
  }

  close() {
    try { this.dc?.close(); } catch { /* already closed */ }
    try { this.pc.close(); } catch { /* already closed */ }
  }
}

// ---- receiver -------------------------------------------------------------------------------

export type ShareInfo = { count: number; size: number; left: number };
export type GuestStatus =
  | { phase: "looking" }
  | { phase: "missing" }
  | { phase: "connecting"; asleep: boolean }
  | { phase: "noanswer" }
  | { phase: "unreachable" }
  | { phase: "busy" }
  | { phase: "error"; message: string }
  | { phase: "locked"; info: ShareInfo }
  | { phase: "open"; files: PeerFile[] }
  | { phase: "ended"; reason: ByeReason | "offline"; files?: PeerFile[] };

type Load = {
  i: number; type: string; started: boolean; size: number; got: number; pct: number;
  parts: Blob[]; pend: ArrayBuffer[]; pendBytes: number;
  writable?: FileSystemWritableFileStream; writes: Promise<void>;
  listeners: Set<(pct: number) => void>;
  resolve(b: Blob | null): void; reject(e: Error): void;
  promise: Promise<Blob | null>;
};

/** Files are safe to name on disk: no folders, no control characters. */
export const safeName = (name: string) => (String(name || "file").replace(/[/\\\x00-\x1f\x7f]/g, "_").trim() || "file").slice(0, 200);

export class Guest implements FileSource {
  status: GuestStatus = { phase: "looking" };
  private pc?: RTCPeerConnection;
  private dc?: RTCDataChannel;
  private files: PeerFile[] = [];
  private loads: Load[] = [];
  private cache = new Map<number, { promise: Promise<Blob>; load?: Load }>();
  private urls = new Map<number, string>();
  private pinWait?: { resolve(): void; reject(e: Error): void };
  private closed = false;

  constructor(readonly code: string, private onStatus: (s: GuestStatus) => void) {}

  private set(s: GuestStatus) {
    if (this.closed) return;
    this.status = s;
    this.onStatus(s);
  }

  async connect() {
    this.set({ phase: "looking" });
    let room: { online: boolean };
    try { room = await peekRoom(this.code); }
    catch (err) { return this.set(status(err) === 404 ? { phase: "missing" } : { phase: "error", message: (err as Error).message }); }
    if (this.closed) return;
    this.set({ phase: "connecting", asleep: !room.online });

    const cipher = await cipherFor(this.code);
    const pc = (this.pc = new RTCPeerConnection(RTC));
    const dc = (this.dc = pc.createDataChannel("easeshare", { ordered: true }));
    dc.binaryType = "arraybuffer";
    dc.onopen = () => send(dc, { t: "hello", role: "receiver" });
    dc.onmessage = e => (typeof e.data === "string" ? this.onControl(e.data) : this.onChunk(e.data as ArrayBuffer));
    dc.onclose = () => this.lost();
    pc.onconnectionstatechange = () => { if (pc.connectionState === "failed" && this.status.phase === "connecting") this.fail("unreachable"); };

    const me = peerId();
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (this.closed) return;
      await postMessage(this.code, "host", await cipher.seal({ t: "offer", from: me, sdp: pc.localDescription!.sdp }));
    } catch (err) { return this.fail(status(err) === 404 ? "missing" : "error", (err as Error).message); }

    // Wait for the answer. A sender whose tab is in the background may be slow to check its mailbox.
    const deadline = Date.now() + (room.online ? 30_000 : 75_000);
    let answered = false;
    while (!answered && !this.closed && Date.now() < deadline) {
      await sleep(900);
      let messages: string[] = [];
      try { messages = await readMessages(this.code, me); }
      catch (err) { if (status(err) === 404) return this.fail("missing"); continue; }
      for (const m of messages) {
        const s = await cipher.open<Signal>(m);
        if (s?.t === "busy") return this.fail("busy");
        if (s?.t === "answer" && typeof s.sdp === "string" && !answered) {
          answered = true;
          try { await pc.setRemoteDescription({ type: "answer", sdp: s.sdp }); }
          catch (err) { return this.fail("error", (err as Error).message); }
        }
      }
    }
    if (this.closed) return;
    if (!answered) return this.fail("noanswer");
    // Answered: now the two browsers try to reach each other directly.
    const opened = await new Promise<boolean>(resolve => {
      if (dc.readyState === "open") return resolve(true);
      const t = setTimeout(() => resolve(false), 20_000);
      dc.addEventListener("open", () => { clearTimeout(t); resolve(true); }, { once: true });
      pc.addEventListener("connectionstatechange", () => { if (pc.connectionState === "failed") { clearTimeout(t); resolve(false); } });
    });
    if (!opened && this.status.phase === "connecting") this.fail("unreachable");
  }

  private fail(phase: "missing" | "noanswer" | "unreachable" | "busy" | "error", message = "") {
    if (this.status.phase !== "connecting" && this.status.phase !== "looking") return;
    this.set(phase === "error" ? { phase, message } : { phase });
    this.teardown();
  }

  private onControl(text: string) {
    const m = parse(text);
    if (!m) return;
    switch (m.t) {
      case "info":
        if (this.status.phase === "connecting" || this.status.phase === "locked")
          this.set({ phase: "locked", info: { count: Number(m.count) || 0, size: Number(m.size) || 0, left: Number(m.left) || 0 } });
        break;
      case "denied": {
        const left = Number(m.left) || 0;
        if (this.status.phase === "locked") this.set({ phase: "locked", info: { ...this.status.info, left } });
        this.pinWait?.reject(new Error(`Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.`));
        this.pinWait = undefined;
        break;
      }
      case "manifest":
        if (!Array.isArray(m.files)) return;
        this.files = m.files
          .filter(f => f && isInt(f.i, 10_000) && Number.isFinite(f.size) && f.size >= 0)
          .map(f => ({ id: String(f.i), i: f.i, name: safeName(f.name), size: f.size, type: typeof f.type === "string" ? f.type : "application/octet-stream" }));
        this.set({ phase: "open", files: this.files });
        this.pinWait?.resolve();
        this.pinWait = undefined;
        break;
      case "files": {
        if (!Array.isArray(m.files) || this.status.phase !== "open") return;
        const have = new Set(this.files.map(f => f.i));
        const more = m.files
          .filter(f => f && isInt(f.i, 10_000) && !have.has(f.i) && Number.isFinite(f.size) && f.size >= 0)
          .map(f => ({ id: String(f.i), i: f.i, name: safeName(f.name), size: f.size, type: typeof f.type === "string" ? f.type : "application/octet-stream" }));
        if (!more.length) return;
        this.files = [...this.files, ...more].sort((a, b) => a.i - b.i);
        this.set({ phase: "open", files: this.files });
        break;
      }
      case "thumb": {
        const f = this.files.find(x => x.i === m.i);
        if (!f || typeof m.data !== "string" || !m.data.startsWith("data:image/jpeg;base64,")) return;
        this.files = this.files.map(x => (x === f ? { ...f, thumb: m.data } : x));
        if (this.status.phase === "open") this.set({ ...this.status, files: this.files });
        break;
      }
      case "start": {
        const l = this.loads[0];
        if (l && l.i === m.i) { l.started = true; l.size = Number(m.size) || l.size; }
        break;
      }
      case "end": {
        const l = this.loads[0];
        if (l && l.i === m.i && l.started) { this.loads.shift(); void this.finish(l); }
        break;
      }
      case "bye":
        this.end(m.reason === "expired" || m.reason === "pin" ? m.reason : "stopped");
        break;
    }
  }

  private onChunk(buf: ArrayBuffer) {
    const l = this.loads[0];
    if (!l?.started) return;
    l.got += buf.byteLength;
    if (l.writable) {
      const w = l.writable;
      l.writes = l.writes.then(() => w.write(buf));
    } else {
      l.pend.push(buf);
      l.pendBytes += buf.byteLength;
      if (l.pendBytes >= SPILL) { l.parts.push(new Blob(l.pend)); l.pend = []; l.pendBytes = 0; }
    }
    const pct = Math.floor((l.got / Math.max(1, l.size)) * 100);
    if (pct !== l.pct) { l.pct = pct; l.listeners.forEach(fn => fn(pct)); }
  }

  private async finish(l: Load) {
    try {
      if (l.writable) { await l.writes; await l.writable.close(); l.resolve(null); }
      else l.resolve(new Blob([...l.parts, ...l.pend], { type: l.type }));
    } catch (err) {
      l.writable?.abort().catch(() => {});
      l.reject(err as Error);
    }
  }

  /** Sends the PIN; resolves when the sender accepts it, rejects with the reason otherwise. */
  unlock(pin: string) {
    return new Promise<void>((resolve, reject) => {
      if (this.status.phase !== "locked" || !this.dc || this.dc.readyState !== "open") return reject(new Error("Not connected to the sender."));
      this.pinWait?.reject(new Error("Replaced"));
      this.pinWait = { resolve, reject };
      send(this.dc, { t: "pin", pin });
    });
  }

  private request(file: ShareFile, writable?: FileSystemWritableFileStream): Load {
    let resolve!: Load["resolve"], reject!: Load["reject"];
    const promise = new Promise<Blob | null>((res, rej) => { resolve = res; reject = rej; });
    promise.catch(() => {});
    const l: Load = { i: indexOf(file), type: file.type, started: false, size: file.size, got: 0, pct: -1, parts: [], pend: [], pendBytes: 0, writable, writes: Promise.resolve(), listeners: new Set(), resolve, reject, promise };
    if (this.dc?.readyState !== "open") { reject(new Error("The sender is offline.")); return l; }
    this.loads.push(l);
    send(this.dc, { t: "get", i: indexOf(file) });
    return l;
  }

  /** Downloads a file into memory (not cached). */
  fetch(file: ShareFile, onProgress?: (pct: number) => void) {
    const l = this.request(file);
    if (onProgress) l.listeners.add(onProgress);
    return l.promise as Promise<Blob>;
  }

  /** Streams a file straight to disk (File System Access API, Chromium). */
  save(file: ShareFile, writable: FileSystemWritableFileStream, onProgress?: (pct: number) => void) {
    const l = this.request(file, writable);
    if (onProgress) l.listeners.add(onProgress);
    return l.promise.then(() => undefined);
  }

  /** One transfer per file for previews, metadata and Download together. */
  load(file: ShareFile, onProgress?: (pct: number) => void) {
    let c = this.cache.get(indexOf(file));
    if (!c) {
      const l = this.request(file);
      const entry: { promise: Promise<Blob>; load?: Load } = { promise: l.promise as Promise<Blob>, load: l };
      c = entry;
      this.cache.set(indexOf(file), entry);
      l.promise.then(() => { entry.load = undefined; }, () => this.cache.delete(indexOf(file)));
    }
    if (onProgress && c.load) c.load.listeners.add(onProgress);
    return c.promise;
  }
  cached(file: ShareFile) { return this.cache.get(indexOf(file))?.promise; }
  cachedPreview(file: ShareFile) { return this.urls.get(indexOf(file)); }
  async preview(file: ShareFile) {
    const blob = await this.load(file);
    let url = this.urls.get(indexOf(file));
    if (!url) { url = URL.createObjectURL(blob); this.urls.set(indexOf(file), url); }
    return url;
  }

  private failLoads(message: string) {
    const loads = this.loads;
    this.loads = [];
    for (const l of loads) { l.writable?.abort().catch(() => {}); l.reject(new Error(message)); }
  }

  private end(reason: ByeReason | "offline") {
    if (this.status.phase === "ended") return;
    this.pinWait?.reject(new Error(reason === "pin" ? "Too many wrong PINs. The share is closed." : "The share was closed."));
    this.pinWait = undefined;
    this.set({ phase: "ended", reason, files: this.files.length ? this.files : undefined });
    this.teardown();
  }

  private lost() {
    if (this.status.phase === "locked" || this.status.phase === "open") this.end("offline");
    else if (this.status.phase === "connecting") this.fail("unreachable");
    this.failLoads("The sender went offline.");
  }

  private teardown() {
    this.failLoads("The sender went offline.");
    try { this.dc?.close(); } catch { /* closed */ }
    try { this.pc?.close(); } catch { /* closed */ }
  }

  close() {
    this.teardown();
    this.closed = true;
    this.urls.forEach(u => URL.revokeObjectURL(u));
  }
}
