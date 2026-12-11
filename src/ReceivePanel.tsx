import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CircleAlert, CloudUpload, Download, Inbox, LoaderCircle, Lock, RotateCw, Timer, Wifi } from "lucide-react";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { FileCard, STREAM_OVER } from "./FileCard";
import { FileCoverflow } from "./FileCoverflow";
import { peekRoom, saveBlob, timeLeft } from "./api";
import { DropSource, peek as peekDrop, unlock as unlockDrop } from "./drops";
import { Guest, safeName, type GuestStatus } from "./p2p";
import type { FileSource, ShareFile } from "./source";
import type { SendMode } from "./ModeTabs";
import { useNow } from "./useNow";

/** From this many files on, the receiver gets a coverflow instead of a list. */
const COVERFLOW_AT = 5;
const clean = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
const httpStatus = (err: unknown) => (err as { status?: number })?.status;
type DirWindow = Window & { showDirectoryPicker?: (o: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> };

const ENDED: Record<string, string> = {
  stopped: "The sender stopped sharing.",
  expired: "The share closed: the sender's page was asleep or offline for too long.",
  pin: "Too many wrong PINs, so the sender's page closed the share.",
  offline: "The sender went offline: their EaseShare page was closed.",
};

/** What the panel shows. A code is either a peer-to-peer share (the sender's page is the source)
 *  or an upload share (files on the server until its timer ends); the receiver never has to choose. */
type View =
  | { kind: "idle" }
  | { kind: "looking" }
  | { kind: "missing"; message?: string }
  | { kind: "error"; message: string }
  | { kind: "p2p"; status: GuestStatus }
  | { kind: "drop"; info: { count: number; size: number; expiresAt: number } }
  | { kind: "dropOpen"; files: ShareFile[]; source: FileSource; expiresAt: number };

function Problem({ status, onRetry }: { status: GuestStatus; onRetry: () => void }) {
  const text =
    status.phase === "missing" ? "No share with this code is open right now. Check the code, or ask the sender to start sharing again."
    : status.phase === "noanswer" ? "The sender didn't answer. Their EaseShare page has to stay open while you receive."
    : status.phase === "unreachable" ? "Couldn't connect directly. Some office, school and mobile networks block direct connections between devices. Try another network, for example both on the same Wi-Fi, or ask the sender to use Third Party."
    : status.phase === "busy" ? "The sender is already sharing with many people. Try again in a moment."
    : status.phase === "error" ? status.message || "Something went wrong."
    : status.phase === "ended" ? ENDED[status.reason] ?? "The share was closed."
    : "";
  if (!text) return null;
  const retry = status.phase !== "ended" || status.reason === "offline";
  return <Notice text={text} onRetry={retry ? onRetry : undefined} />;
}

function Notice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <motion.div className="problem" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
      <p className="error-text"><CircleAlert size={14} />{text}</p>
      {onRetry && <button className="btn btn-secondary btn-sm" onClick={onRetry}><RotateCw size={14} />Try again</button>}
    </motion.div>
  );
}

/** "photo.jpg" twice in one folder becomes "photo.jpg" and "photo (2).jpg". */
function uniqueNames(files: ShareFile[]) {
  const seen = new Map<string, number>();
  return files.map(f => {
    const name = safeName(f.name), key = name.toLowerCase(), n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return name;
    const dot = name.lastIndexOf(".");
    return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
  });
}

/** onKind tells the page which kind of share the code turned out to be, so the top tabs can show it. */
export function ReceivePanel({ initialCode, onKind }: { initialCode: string; onKind?: (k: SendMode | null) => void }) {
  const [code, setCode] = useState(clean(initialCode));
  const [attempt, setAttempt] = useState(0);
  const [view, setView] = useState<View>({ kind: "idle" });
  const guest = useRef<Guest | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState("");
  const status = view.kind === "p2p" ? view.status : null;
  const locked = status?.phase === "locked" || view.kind === "drop";
  const now = useNow(view.kind === "drop" || view.kind === "dropOpen");

  const kind: SendMode | null = view.kind === "p2p" ? "p2p" : view.kind === "drop" || view.kind === "dropOpen" ? "upload" : null;
  useEffect(() => { onKind?.(kind); }, [kind, onKind]);
  useEffect(() => () => onKind?.(null), [onKind]);

  // Find out which kind of share the code belongs to, then connect (peer-to-peer) or wait for the PIN (upload).
  useEffect(() => {
    setError(""); setPin("");
    guest.current = null;
    if (code.length !== 6) { setView({ kind: "idle" }); return; }
    setView({ kind: "looking" });
    let live = true;
    let g: Guest | null = null;
    void (async () => {
      const [room, drop] = await Promise.allSettled([peekRoom(code), peekDrop(code)]);
      if (!live) return;
      if (room.status === "fulfilled") {
        g = new Guest(code, s => setView({ kind: "p2p", status: s }));
        guest.current = g;
        void g.connect();
      } else if (drop.status === "fulfilled") {
        setView({ kind: "drop", info: drop.value });
      } else {
        const gone = [room.reason, drop.reason].every(e => httpStatus(e) === 404 || httpStatus(e) === 410);
        setView(gone ? { kind: "missing", message: httpStatus(drop.reason) === 410 ? (drop.reason as Error).message : undefined }
          : { kind: "error", message: "Couldn't reach EaseShare. Check your connection." });
      }
    })();
    return () => { live = false; g?.close(); };
  }, [code, attempt]);

  // A PIN typed while still connecting is sent as soon as the share is ready for it.
  useEffect(() => {
    if (locked && pin.length === 4 && !error && !busy) void submit(pin);
  }, [locked]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(value = pin) {
    if (value.length !== 4 || busy || !locked) return;
    setBusy(true); setError("");
    try {
      if (view.kind === "drop") {
        const res = await unlockDrop(code, value);
        const files: ShareFile[] = res.files.map(f => ({ id: f.id, name: safeName(f.name), size: f.size, type: f.type }));
        setView({ kind: "dropOpen", files, source: new DropSource(code, res.token, res.files), expiresAt: res.expiresAt });
      } else {
        await guest.current?.unlock(value);
      }
    } catch (err) {
      setError((err as Error).message); setShake(s => s + 1); setPin("");
      if (httpStatus(err) === 410) setView({ kind: "missing", message: (err as Error).message });
    } finally { setBusy(false); }
  }

  const retry = () => setAttempt(a => a + 1);
  const p2pFiles = status?.phase === "open" ? status.files : status?.phase === "ended" ? status.files : undefined;
  const open = view.kind === "dropOpen" ? { files: view.files, source: view.source } : p2pFiles && guest.current ? { files: p2pFiles, source: guest.current as FileSource } : null;

  if (open) {
    const { files, source } = open;
    const upload = view.kind === "dropOpen";
    const left = view.kind === "dropOpen" ? view.expiresAt - now : 1;
    const live = upload ? left > 0 : status?.phase === "open";
    const total = files.reduce((s, f) => s + f.size, 0);

    async function downloadAll() {
      const names = uniqueNames(files);
      // Large peer-to-peer shares on Chromium go straight into a folder the receiver picks, without filling memory.
      const pick = (window as DirWindow).showDirectoryPicker;
      let dir: FileSystemDirectoryHandle | null = null;
      if (source.save && total > STREAM_OVER && typeof pick === "function") {
        try { dir = await pick.call(window, { mode: "readwrite" }); }
        catch (err) { if ((err as Error).name === "AbortError") return; }
      }
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const label = `${i + 1} of ${files.length}`;
        setAll(label);
        const progress = (pct: number) => setAll(`${label} · ${pct}%`);
        try {
          const have = source.cached(f);
          if (dir && source.save) {
            const w = await (await dir.getFileHandle(names[i]!, { create: true })).createWritable();
            if (have) { await w.write(await have); await w.close(); }
            else await source.save(f, w, progress);
          } else {
            saveBlob(await (have ?? source.fetch(f, progress)), names[i]!);
          }
        } catch { /* the card shows its own error; carry on with the rest */ }
      }
      setAll("");
    }

    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
        <div className="recv-head">
          <div>
            <h2>{files.length === 1 ? "A file for you" : `${files.length} files for you`}</h2>
            <div className="chips" style={{ marginTop: 8 }}>
              <span className="chip">{formatFileSize(total)}</span>
              {upload
                ? <span className="chip brand"><Timer size={13} />{timeLeft(left)}</span>
                : live ? <span className="chip brand"><Wifi size={13} />Live from the sender</span> : <span className="chip">Sharing ended</span>}
            </div>
          </div>
          {files.length > 1 && live && (
            <button className="btn btn-primary btn-sm" onClick={downloadAll} disabled={!!all}>
              {all ? <><LoaderCircle size={15} className="spin" />{all}</> : <><Download size={15} />Download all</>}
            </button>
          )}
        </div>
        {!upload && status && !live && <Problem status={status} onRetry={retry} />}
        {upload && !live ? <Notice text="This share has expired and its files were deleted." /> : files.length >= COVERFLOW_AT ? (
          <FileCoverflow files={files} source={source} />
        ) : (
          <div className="files">
            {files.map((f, i) => (
              <motion.div key={f.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.2, 0, 0, 1], delay: i * 0.06 }}>
                <FileCard file={f} source={source} />
              </motion.div>
            ))}
          </div>
        )}
      </motion.div>
    );
  }

  const waiting = view.kind === "looking" || (status && (status.phase === "looking" || status.phase === "connecting"));
  const left = status?.phase === "locked" ? status.info.left : 5;

  return (
    <div>
      <div className="field-label"><b>Code</b><small>6 characters, from the link or the sender</small></div>
      <input className="code-input" aria-label="Share code" placeholder="ABC123" value={code} autoFocus={!code} spellCheck={false} autoComplete="off"
        onChange={e => setCode(clean(e.target.value))} />
      <AnimatePresence mode="wait">
        {status?.phase === "locked" ? (
          <motion.p key="p2p" className="hint ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <Wifi size={14} />Connected to the sender · {status.info.count} {status.info.count === 1 ? "file" : "files"} · {formatFileSize(status.info.size)}
          </motion.p>
        ) : view.kind === "drop" ? (
          <motion.p key="drop" className="hint ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <Inbox size={14} />{view.info.count} {view.info.count === 1 ? "file" : "files"} · {formatFileSize(view.info.size)} waiting · {timeLeft(view.info.expiresAt - now)}
          </motion.p>
        ) : waiting ? (
          <motion.p key="wait" className="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <LoaderCircle size={14} className="spin" />
            {status?.phase === "connecting" && status.asleep ? "The sender's page looks asleep or closed. Still trying for a minute…" : status?.phase === "connecting" ? "Connecting to the sender…" : "Looking for the share…"}
          </motion.p>
        ) : view.kind === "missing" ? (
          <Notice key="missing" text={view.message || "No share with this code. Check the code: the share may have ended or expired."} />
        ) : view.kind === "error" ? (
          <Notice key="error" text={view.message} onRetry={retry} />
        ) : status ? (
          <Problem key="no" status={status} onRetry={retry} />
        ) : null}
      </AnimatePresence>

      <div className="field-label"><b>PIN</b><small><Lock size={12} style={{ verticalAlign: -1 }} /> Ask the sender · {left} {left === 1 ? "try" : "tries"}{status?.phase === "locked" ? " left" : ""}</small></div>
      <PinInput key={shake} value={pin} onChange={v => { setPin(v); if (error) setError(""); }} label="PIN" error={!!error} autoFocus={!!code} onComplete={v => { if (locked) void submit(v); }} />
      {error && locked && <p className="error-text"><CircleAlert size={14} />{error}</p>}

      <button className="btn btn-primary btn-block" disabled={!locked || pin.length !== 4 || busy} onClick={() => submit()}>
        {busy ? <><LoaderCircle size={17} className="spin" />Unlocking…</> : <>Unlock files<ArrowRight size={17} /></>}
      </button>
      {view.kind === "drop" && <p className="mode-note"><CloudUpload size={13} style={{ verticalAlign: -2 }} /> Third Party share: the files wait on EaseShare's server until the timer ends.</p>}
    </div>
  );
}
