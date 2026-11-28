import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CircleAlert, Download, Inbox, LoaderCircle, Lock, Timer } from "lucide-react";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { FileCard } from "./FileCard";
import { FileCoverflow } from "./FileCoverflow";
import { cachedBlob, fetchFile, peek, saveBlob, timeLeft, unlock, type Unlocked } from "./api";
import { useNow } from "./useNow";

/** From this many files on, the receiver gets a coverflow instead of a list. */
const COVERFLOW_AT = 5;
const clean = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);

export function ReceivePanel({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(clean(initialCode));
  const [waiting, setWaiting] = useState<{ count: number; size: number; expiresAt: number } | null>(null);
  const [lookup, setLookup] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Unlocked | null>(null);
  const [all, setAll] = useState<string>("");
  const now = useNow(!!(waiting || open));

  useEffect(() => {
    setWaiting(null); setLookup(""); setError("");
    if (code.length !== 6) return;
    let live = true;
    peek(code).then(w => { if (live) setWaiting(w); }, err => { if (live) setLookup((err as Error).message); });
    return () => { live = false; };
  }, [code]);

  async function submit(value = pin) {
    if (value.length !== 4 || busy) return;
    setBusy(true); setError("");
    try { setOpen(await unlock(code, value)); }
    catch (err) {
      setError((err as Error).message); setShake(s => s + 1); setPin("");
      if ((err as { status?: number }).status === 410) { setWaiting(null); setLookup((err as Error).message); }
    } finally { setBusy(false); }
  }

  if (open) {
    const left = open.expiresAt - now;
    const total = open.files.reduce((s, f) => s + f.size, 0);
    async function downloadAll() {
      if (!open) return;
      for (let i = 0; i < open.files.length; i++) {
        const f = open.files[i]!;
        setAll(`${i + 1} of ${open.files.length}`);
        try { saveBlob(await (cachedBlob(code, f) ?? fetchFile(code, f, open.token)), f.name); } catch { /* the card shows its own error */ }
      }
      setAll("");
    }
    return (
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
        <div className="recv-head">
          <div>
            <h2>{open.files.length === 1 ? "A file for you" : `${open.files.length} files for you`}</h2>
            <div className="chips" style={{ marginTop: 8 }}>
              <span className="chip">{formatFileSize(total)}</span>
              <span className="chip brand"><Timer size={13} />{timeLeft(left)}</span>
            </div>
          </div>
          {open.files.length > 1 && left > 0 && (
            <button className="btn btn-primary btn-sm" onClick={downloadAll} disabled={!!all}>
              {all ? <><LoaderCircle size={15} className="spin" />{all}</> : <><Download size={15} />Download all</>}
            </button>
          )}
        </div>
        {left <= 0 ? <p className="error-text"><CircleAlert size={14} />This share has expired.</p> : open.files.length >= COVERFLOW_AT ? (
          <FileCoverflow files={open.files} code={code} token={open.token} />
        ) : (
          <div className="files">
            {open.files.map((f, i) => (
              <motion.div key={f.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.2, 0, 0, 1], delay: i * 0.06 }}>
                <FileCard file={f} code={code} token={open.token} />
              </motion.div>
            ))}
          </div>
        )}
      </motion.div>
    );
  }

  return (
    <div>
      <div className="field-label"><b>Code</b><small>6 characters, from the link or the sender</small></div>
      <input className="code-input" aria-label="Share code" placeholder="ABC123" value={code} autoFocus={!code} spellCheck={false} autoComplete="off"
        onChange={e => setCode(clean(e.target.value))} />
      <AnimatePresence mode="wait">
        {waiting ? (
          <motion.p key="ok" className="hint ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
            <Inbox size={14} />{waiting.count} {waiting.count === 1 ? "file" : "files"} · {formatFileSize(waiting.size)} waiting · {timeLeft(waiting.expiresAt - now)}
          </motion.p>
        ) : lookup ? (
          <motion.p key="no" className="error-text" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}><CircleAlert size={14} />{lookup}</motion.p>
        ) : null}
      </AnimatePresence>

      <div className="field-label"><b>PIN</b><small><Lock size={12} style={{ verticalAlign: -1 }} /> Ask the sender · 5 tries</small></div>
      <PinInput key={shake} value={pin} onChange={v => { setPin(v); if (error) setError(""); }} label="PIN" error={!!error} autoFocus={!!code} onComplete={v => { if (waiting) void submit(v); }} />
      {error && <p className="error-text"><CircleAlert size={14} />{error}</p>}

      <button className="btn btn-primary btn-block" disabled={!waiting || pin.length !== 4 || busy} onClick={() => submit()}>
        {busy ? <><LoaderCircle size={17} className="spin" />Unlocking…</> : <>Unlock files<ArrowRight size={17} /></>}
      </button>
    </div>
  );
}
