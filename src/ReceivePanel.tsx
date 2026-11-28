import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, CircleAlert, Download, Inbox, LoaderCircle, Lock, Timer } from "lucide-react";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { FileCard } from "./FileCard";
import { fileUrl, peek, timeLeft, unlock, type Unlocked } from "./api";
import { useNow } from "./useNow";

const clean = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);

export function ReceivePanel({ initialCode, onStep }: { initialCode: string; onStep: (n: number) => void }) {
  const [code, setCode] = useState(clean(initialCode));
  const [waiting, setWaiting] = useState<{ count: number; size: number; expiresAt: number } | null>(null);
  const [lookup, setLookup] = useState("");
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Unlocked | null>(null);
  const now = useNow(!!(waiting || open));

  useEffect(() => { onStep(open ? 2 : waiting ? 1 : 0); }, [open, waiting, onStep]);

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
    const downloadAll = () => open.files.forEach((f, i) => setTimeout(() => {
      const a = document.createElement("a"); a.href = fileUrl(code, f.index, open.token); a.download = f.name; a.click();
    }, i * 400));
    return (
      <motion.div initial={{ opacity: 0, y: 10, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
        <div className="recv-head">
          <div>
            <h2>{open.files.length === 1 ? "A file" : `${open.files.length} files`} for you</h2>
            <div className="chips" style={{ marginTop: 8 }}>
              <span className="chip">{formatFileSize(total)}</span>
              <span className="chip"><Timer size={13} />{timeLeft(left)}</span>
            </div>
          </div>
          {open.files.length > 1 && left > 0 && <button className="btn btn-primary btn-sm" onClick={downloadAll}><Download size={15} />Download all</button>}
        </div>
        {left <= 0 ? <p className="error-text"><CircleAlert size={14} />This drop has expired.</p> : (
          <div className="files">
            {open.files.map((f, i) => (
              <motion.div key={f.index} initial={{ opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 320, damping: 32, delay: i * 0.06 }}>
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
      <input className="code-input" aria-label="Drop code" placeholder="ABC123" value={code} autoFocus={!code} spellCheck={false} autoComplete="off"
        onChange={e => setCode(clean(e.target.value))} />
      <AnimatePresence mode="wait">
        {waiting ? (
          <motion.p key="ok" className="hint ok" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Inbox size={14} />{waiting.count} {waiting.count === 1 ? "file" : "files"} · {formatFileSize(waiting.size)} waiting · {timeLeft(waiting.expiresAt - now)}
          </motion.p>
        ) : lookup ? (
          <motion.p key="no" className="error-text" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}><CircleAlert size={14} />{lookup}</motion.p>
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
