import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CircleAlert, Download, Inbox, LoaderCircle, Lock, RotateCw, Timer, Wifi } from "lucide-react";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { FileCard, STREAM_OVER } from "./FileCard";
import { FileCoverflow } from "./FileCoverflow";
import { saveBlob, timeLeft } from "./api";
import { Guest, safeName, type GuestStatus, type PeerFile } from "./p2p";
import { useNow } from "./useNow";

/** From this many files on, the receiver gets a coverflow instead of a list. */
const COVERFLOW_AT = 5;
const clean = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
type DirWindow = Window & { showDirectoryPicker?: (o: { mode: "readwrite" }) => Promise<FileSystemDirectoryHandle> };

const ENDED: Record<string, string> = {
  stopped: "The sender stopped sharing.",
  expired: "This share has expired.",
  pin: "Too many wrong PINs, so the sender's page closed the share.",
  offline: "The sender went offline: their EaseShare page was closed.",
};

function Problem({ status, onRetry }: { status: GuestStatus; onRetry: () => void }) {
  const text =
    status.phase === "missing" ? "No share with this code is open right now. Check the code, or ask the sender to start sharing again."
    : status.phase === "noanswer" ? "The sender didn't answer. Their EaseShare page has to stay open while you receive."
    : status.phase === "unreachable" ? "Couldn't connect directly. Some office, school and mobile networks block direct connections between devices. Try another network, for example both on the same Wi-Fi."
    : status.phase === "busy" ? "The sender is already sharing with many people. Try again in a moment."
    : status.phase === "error" ? status.message || "Something went wrong."
    : status.phase === "ended" ? ENDED[status.reason] ?? "The share was closed."
    : "";
  if (!text) return null;
  const retry = status.phase !== "ended" || status.reason === "offline";
  return (
    <motion.div className="problem" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }}>
      <p className="error-text"><CircleAlert size={14} />{text}</p>
      {retry && <button className="btn btn-secondary btn-sm" onClick={onRetry}><RotateCw size={14} />Try again</button>}
    </motion.div>
  );
}

/** "photo.jpg" twice in one folder becomes "photo.jpg" and "photo (2).jpg". */
function uniqueNames(files: PeerFile[]) {
  const seen = new Map<string, number>();
  return files.map(f => {
    const name = safeName(f.name), key = name.toLowerCase(), n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (n === 1) return name;
    const dot = name.lastIndexOf(".");
    return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
  });
}

export function ReceivePanel({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(clean(initialCode));
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<GuestStatus>({ phase: "looking" });
  const guest = useRef<Guest | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [all, setAll] = useState("");
  const now = useNow(status.phase === "locked" || status.phase === "open");

  useEffect(() => {
    setStatus({ phase: "looking" }); setError(""); setPin("");
    if (code.length !== 6) { guest.current = null; return; }
    const g = new Guest(code, setStatus);
    guest.current = g;
    void g.connect();
    return () => g.close();
  }, [code, attempt]);

  // A PIN typed while still connecting is sent as soon as the sender answers.
  useEffect(() => {
    if (status.phase === "locked" && pin.length === 4 && !error && !busy) void submit(pin);
  }, [status.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(value = pin) {
    const g = guest.current;
    if (value.length !== 4 || busy || !g || status.phase !== "locked") return;
    setBusy(true); setError("");
    try { await g.unlock(value); }
    catch (err) { setError((err as Error).message); setShake(s => s + 1); setPin(""); }
    finally { setBusy(false); }
  }

  const files = status.phase === "open" ? status.files : status.phase === "ended" ? status.files : undefined;
  const g = guest.current;

  if (files && g) {
    const open = status.phase === "open";
    const left = open ? status.expiresAt - now : 0;
    const total = files.reduce((s, f) => s + f.size, 0);

    async function downloadAll() {
      if (!g || !files) return;
      const names = uniqueNames(files);
      // Large shares on Chromium go straight into a folder the receiver picks, without filling memory.
      const pick = (window as DirWindow).showDirectoryPicker;
      let dir: FileSystemDirectoryHandle | null = null;
      if (total > STREAM_OVER && typeof pick === "function") {
        try { dir = await pick.call(window, { mode: "readwrite" }); }
        catch (err) { if ((err as Error).name === "AbortError") return; }
      }
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const label = `${i + 1} of ${files.length}`;
        setAll(label);
        const progress = (pct: number) => setAll(`${label} · ${pct}%`);
        try {
          const have = g.cached(f);
          if (dir) {
            const w = await (await dir.getFileHandle(names[i]!, { create: true })).createWritable();
            if (have) { await w.write(await have); await w.close(); }
            else await g.save(f, w, progress);
          } else {
            saveBlob(await (have ?? g.fetch(f, progress)), names[i]!);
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
              {open ? <span className="chip brand"><Timer size={13} />{timeLeft(left)}</span> : <span className="chip">Sharing ended</span>}
              {open && <span className="chip"><Wifi size={13} />Direct from the sender</span>}
            </div>
          </div>
          {files.length > 1 && open && (
            <button className="btn btn-primary btn-sm" onClick={downloadAll} disabled={!!all}>
              {all ? <><LoaderCircle size={15} className="spin" />{all}</> : <><Download size={15} />Download all</>}
            </button>
          )}
        </div>
        {!open && <Problem status={status} onRetry={() => setAttempt(a => a + 1)} />}
        {files.length >= COVERFLOW_AT ? (
          <FileCoverflow files={files} guest={g} />
        ) : (
          <div className="files">
            {files.map((f, i) => (
              <motion.div key={f.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.2, 0, 0, 1], delay: i * 0.06 }}>
                <FileCard file={f} guest={g} />
              </motion.div>
            ))}
          </div>
        )}
      </motion.div>
    );
  }

  const locked = status.phase === "locked";
  const connecting = code.length === 6 && (status.phase === "looking" || status.phase === "connecting");

  return (
    <div>
      <div className="field-label"><b>Code</b><small>6 characters, from the link or the sender</small></div>
      <input className="code-input" aria-label="Share code" placeholder="ABC123" value={code} autoFocus={!code} spellCheck={false} autoComplete="off"
        onChange={e => setCode(clean(e.target.value))} />
      <AnimatePresence mode="wait">
        {locked ? (
          <motion.p key="ok" className="hint ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <Inbox size={14} />Connected · {status.info.count} {status.info.count === 1 ? "file" : "files"} · {formatFileSize(status.info.size)} · {timeLeft(status.info.expiresAt - now)}
          </motion.p>
        ) : connecting ? (
          <motion.p key="wait" className="hint" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <LoaderCircle size={14} className="spin" />
            {status.phase === "connecting" && status.asleep ? "The sender's page looks asleep or closed. Still trying for a minute…" : status.phase === "connecting" ? "Connecting to the sender…" : "Looking for the share…"}
          </motion.p>
        ) : code.length === 6 ? (
          <Problem key="no" status={status} onRetry={() => setAttempt(a => a + 1)} />
        ) : null}
      </AnimatePresence>

      <div className="field-label"><b>PIN</b><small><Lock size={12} style={{ verticalAlign: -1 }} /> Ask the sender · {locked ? `${status.info.left} ${status.info.left === 1 ? "try" : "tries"} left` : "5 tries"}</small></div>
      <PinInput key={shake} value={pin} onChange={v => { setPin(v); if (error) setError(""); }} label="PIN" error={!!error} autoFocus={!!code} onComplete={v => { if (locked) void submit(v); }} />
      {error && status.phase === "locked" && <p className="error-text"><CircleAlert size={14} />{error}</p>}

      <button className="btn btn-primary btn-block" disabled={!locked || pin.length !== 4 || busy} onClick={() => submit()}>
        {busy ? <><LoaderCircle size={17} className="spin" />Unlocking…</> : <>Unlock files<ArrowRight size={17} /></>}
      </button>
    </div>
  );
}
