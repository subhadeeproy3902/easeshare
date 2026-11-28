export type Draft = { code: string; key: string };
export type Limits = { maxFile: number; maxTotal: number; maxFiles: number; chunkSize: number };
export type RemoteFile = { id: string; name: string; size: number; type: string; chunks: number };
export type Unlocked = { files: RemoteFile[]; expiresAt: number; token: string; chunkSize: number };

export const DEFAULT_LIMITS: Limits = { maxFile: 100 * 1024 * 1024, maxTotal: 250 * 1024 * 1024, maxFiles: 10, chunkSize: 3 * 1024 * 1024 };

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body as T;
}

const owner = (d: Draft, extra: Record<string, string> = {}) => ({ "x-upload-key": d.key, ...extra });
const postJson = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

export const getLimits = () => fetch("/api/config").then(r => json<Limits>(r)).catch(() => DEFAULT_LIMITS);
export const createDraft = () => fetch("/api/drops", { method: "POST" }).then(r => json<Draft>(r));

function putChunk(url: string, key: string, data: Blob, onProgress: (loaded: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new Error("Cancelled"));
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("x-upload-key", key);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.upload.onprogress = e => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status < 300) return resolve();
      let message = "Upload failed";
      try { message = JSON.parse(xhr.responseText).error || message; } catch { /* not json */ }
      reject(new Error(message));
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () => reject(new Error("Cancelled"));
    const abort = () => xhr.abort();
    signal.addEventListener("abort", abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    xhr.send(data);
  });
}

/** Uploads a file in chunks; resolves with its id once the server has every part. */
export async function uploadFile(d: Draft, file: File, onProgress: (percent: number) => void, signal: AbortSignal) {
  const base = `/api/drops/${d.code}/files`;
  const { id, chunks, chunkSize } = await postJson(base, { name: file.name, type: file.type || "application/octet-stream", size: file.size }, owner(d))
    .then(r => json<{ id: string; chunks: number; chunkSize: number }>(r));
  let sent = 0;
  for (let n = 0; n < chunks; n++) {
    const part = file.slice(n * chunkSize, Math.min(file.size, (n + 1) * chunkSize));
    for (let attempt = 0; ; attempt++) {
      try {
        await putChunk(`${base}/${id}/chunks/${n}`, d.key, part, loaded => onProgress(((sent + loaded) / Math.max(1, file.size)) * 99), signal);
        break;
      } catch (err) {
        if (signal.aborted || attempt >= 2 || (err as Error).message !== "Network error") throw err;
      }
    }
    sent += part.size;
  }
  await fetch(`${base}/${id}/complete`, { method: "POST", headers: owner(d) }).then(r => json(r));
  return id;
}

export const removeFile = (d: Draft, id: string) => fetch(`/api/drops/${d.code}/files/${id}`, { method: "DELETE", headers: owner(d) });
export const seal = (d: Draft, pin: string, minutes: number) =>
  postJson(`/api/drops/${d.code}/seal`, { pin, minutes }, owner(d)).then(r => json<{ code: string; expiresAt: number }>(r));
export const burn = (d: Draft) => fetch(`/api/drops/${d.code}`, { method: "DELETE", headers: owner(d) });
export const peek = (code: string) => fetch(`/api/drops/${code}`).then(r => json<{ count: number; size: number; expiresAt: number }>(r));
export const unlock = (code: string, pin: string) => postJson(`/api/drops/${code}/unlock`, { pin }).then(r => json<Unlocked>(r));

/** Fetches every part of a file and joins them into one Blob. */
export async function fetchFile(code: string, file: RemoteFile, token: string, onProgress?: (percent: number) => void) {
  const parts: ArrayBuffer[] = [];
  let got = 0;
  for (let n = 0; n < file.chunks; n++) {
    const res = await fetch(`/api/drops/${code}/files/${file.id}/chunks/${n}?t=${encodeURIComponent(token)}`);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Download failed");
    const buf = await res.arrayBuffer();
    parts.push(buf);
    got += buf.byteLength;
    onProgress?.((got / Math.max(1, file.size)) * 100);
  }
  return new Blob(parts, { type: file.type || "application/octet-stream" });
}

// One download per file per page: carousel thumbnails, previews, metadata and the
// Download button all share these bytes. Object URLs live as long as the page.
const blobs = new Map<string, Promise<Blob>>();
const urls = new Map<string, string>();
const cacheKey = (code: string, file: RemoteFile) => `${code}/${file.id}`;

export function loadBlob(code: string, file: RemoteFile, token: string) {
  const key = cacheKey(code, file);
  let p = blobs.get(key);
  if (!p) {
    p = fetchFile(code, file, token);
    p.catch(() => blobs.delete(key));
    blobs.set(key, p);
  }
  return p;
}

/** Bytes already fetched for a preview, if any (so "Download all" never downloads them twice). */
export const cachedBlob = (code: string, file: RemoteFile) => blobs.get(cacheKey(code, file));

/** The preview URL if it is already loaded, so a morph target can show the image on its first frame. */
export const cachedPreview = (code: string, file: RemoteFile) => urls.get(cacheKey(code, file));

export async function loadPreview(code: string, file: RemoteFile, token: string) {
  const blob = await loadBlob(code, file, token);
  const key = cacheKey(code, file);
  let url = urls.get(key);
  if (!url) { url = URL.createObjectURL(blob); urls.set(key, url); }
  return url;
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; a.rel = "noopener";
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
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
