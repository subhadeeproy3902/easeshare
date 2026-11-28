export type Draft = { code: string; key: string };
export type RemoteFile = { index: number; name: string; size: number; type: string };
export type Unlocked = { files: RemoteFile[]; expiresAt: number; token: string };

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { status: res.status });
  return body as T;
}

const owner = (d: Draft, extra: Record<string, string> = {}) => ({ "x-upload-key": d.key, ...extra });

export const createDraft = () => fetch("/api/drops", { method: "POST" }).then(r => json<Draft>(r));

export function uploadFile(d: Draft, file: File, onProgress: (p: number) => void, signal: AbortSignal) {
  return new Promise<number>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `/api/drops/${d.code}/files?name=${encodeURIComponent(file.name)}&type=${encodeURIComponent(file.type || "application/octet-stream")}`);
    xhr.setRequestHeader("x-upload-key", d.key);
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress((e.loaded / e.total) * 99); };
    xhr.onload = () => {
      let body: { index?: number; error?: string } = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* empty */ }
      if (xhr.status < 300 && typeof body.index === "number") resolve(body.index);
      else reject(new Error(body.error || "Upload failed"));
    };
    xhr.onerror = () => reject(new Error("Network error"));
    xhr.onabort = () => reject(new Error("Cancelled"));
    signal.addEventListener("abort", () => xhr.abort());
    xhr.send(file);
  });
}

export const removeFile = (d: Draft, index: number) =>
  fetch(`/api/drops/${d.code}/files/${index}`, { method: "DELETE", headers: owner(d) });

export const seal = (d: Draft, pin: string, minutes: number) =>
  fetch(`/api/drops/${d.code}/seal`, { method: "POST", headers: owner(d, { "content-type": "application/json" }), body: JSON.stringify({ pin, minutes }) })
    .then(r => json<{ code: string; expiresAt: number }>(r));

export const burn = (d: Draft) => fetch(`/api/drops/${d.code}`, { method: "DELETE", headers: owner(d) });

export const peek = (code: string) => fetch(`/api/drops/${code}`).then(r => json<{ count: number; size: number; expiresAt: number }>(r));

export const unlock = (code: string, pin: string) =>
  fetch(`/api/drops/${code}/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pin }) })
    .then(r => json<Unlocked>(r));

export const fileUrl = (code: string, index: number, token: string, inline = false) =>
  `/api/drops/${code}/files/${index}?t=${encodeURIComponent(token)}${inline ? "&inline=1" : ""}`;

export const prettyCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`;

export function timeLeft(ms: number) {
  if (ms <= 0) return "expired";
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  if (d) return `${d}d ${h}h left`;
  if (h) return `${h}h ${m}m left`;
  if (m) return `${m}m ${s % 60}s left`;
  return `${s}s left`;
}
