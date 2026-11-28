import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, Copy, Info, KeyRound, LoaderCircle, MapPin, Plus, Share2, Timer, Trash2 } from "lucide-react";
import exifr from "exifr";
import QRCode from "qrcode";
import { FileDropzone, formatFileSize, type FileDropzoneUpload } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { burn, createDraft, prettyCode, removeFile, seal, timeLeft, uploadFile, type Draft } from "./api";
import { useNow } from "./useNow";

const TIMES = [
  { label: "10 min", minutes: 10 },
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 60 * 24 },
  { label: "7 days", minutes: 60 * 24 * 7 },
];

type Sent = { code: string; expiresAt: number; count: number; size: number; pin: string };
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

export function SendPanel({ onStep }: { onStep: (n: number) => void }) {
  const [round, setRound] = useState(0); // bumps to remount a clean dropzone
  const draft = useRef<Promise<Draft> | null>(null);
  const uploaded = useRef(new Map<File, number>());
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(0);
  const [ready, setReady] = useState(0);
  const [gps, setGps] = useState(0);
  const [minutes, setMinutes] = useState(60);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [sealing, setSealing] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);

  const getDraft = () => (draft.current ??= createDraft().catch(err => { draft.current = null; throw err; }));

  useEffect(() => { onStep(sent ? 2 : ready > 0 ? 1 : 0); }, [sent, ready, onStep]);

  const onUpload: FileDropzoneUpload = async (item, { onProgress, signal }) => {
    if (!item.file) throw new Error("Nothing to upload");
    setBusy(b => b + 1);
    try {
      const d = await getDraft();
      const index = await uploadFile(d, item.file, onProgress, signal);
      if (signal.aborted) return;
      uploaded.current.set(item.file, index);
      setReady(uploaded.current.size);
    } finally { setBusy(b => b - 1); }
  };

  const onFilesChange = (list: File[]) => {
    setFiles(list);
    setError("");
    for (const [file, index] of uploaded.current) {
      if (!list.includes(file)) { uploaded.current.delete(file); draft.current?.then(d => removeFile(d, index)); }
    }
    setReady(uploaded.current.size);
    // Photos often carry the exact place they were taken; say so before they leave.
    Promise.all(list.filter(f => f.type.startsWith("image/")).map(f => exifr.gps(f).then(g => (g?.latitude ? 1 : 0), () => 0)))
      .then(hits => setGps(hits.reduce<number>((a, b) => a + b, 0)));
  };

  const canSend = ready > 0 && busy === 0 && pin.length === 4 && !sealing;

  async function send() {
    if (!canSend) return;
    setSealing(true); setError("");
    try {
      const d = await getDraft();
      const res = await seal(d, pin, minutes);
      const kept = files.filter(f => uploaded.current.has(f));
      setSent({ code: res.code, expiresAt: res.expiresAt, count: kept.length, size: kept.reduce((s, f) => s + f.size, 0), pin });
    } catch (err) { setError((err as Error).message); }
    finally { setSealing(false); }
  }

  function reset() {
    draft.current = null; uploaded.current = new Map();
    setFiles([]); setReady(0); setBusy(0); setGps(0); setPin(""); setError(""); setSent(null); setRound(r => r + 1);
  }

  async function destroy() {
    const d = await draft.current;
    if (d) await burn(d);
    reset();
  }

  if (sent) return <SentView sent={sent} onAgain={reset} onDestroy={destroy} />;

  const label = sealing ? "Locking…" : busy > 0 ? "Uploading…" : ready === 0 ? "Add a file to continue" : pin.length < 4 ? "Set a 4-digit PIN" : "Create share link";

  return (
    <div>
      <div className="field-label"><b>Files</b><small>{ready > 0 ? `${ready} ready` : "Up to 20 files · 2 GB"}</small></div>
      <FileDropzone key={round} onUpload={onUpload} onFilesChange={onFilesChange} maxFiles={20} maxSize={2 * 1024 ** 3}
        label="Drop files here" description="or click to browse, or paste from your clipboard" note="Images, documents, archives, anything" compactAt={2} />
      <AnimatePresence>
        {gps > 0 && (
          <motion.p className="hint" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            <MapPin size={14} />{gps === 1 ? "1 photo includes" : `${gps} photos include`} the GPS location where it was taken. The receiver will see it.
          </motion.p>
        )}
      </AnimatePresence>

      <div className="field-label"><b>Expires after</b><small>Deleted automatically</small></div>
      <div className="segmented" role="group" aria-label="Expires after">
        {TIMES.map(t => <button key={t.minutes} type="button" className="seg" aria-pressed={minutes === t.minutes} onClick={() => setMinutes(t.minutes)}>{t.label}</button>)}
      </div>

      <div className="field-label"><b>PIN</b><small>The receiver needs it to open the files</small></div>
      <PinInput value={pin} onChange={setPin} label="4-digit PIN" />

      {error && <p className="error-text">{error}</p>}
      <button className="btn btn-primary btn-block" disabled={!canSend} onClick={send}>
        {sealing || busy > 0 ? <LoaderCircle size={17} className="spin" /> : null}{label}{canSend && <ArrowRight size={17} />}
      </button>
    </div>
  );
}

function SentView({ sent, onAgain, onDestroy }: { sent: Sent; onAgain: () => void; onDestroy: () => void }) {
  const link = `${location.origin}/r/${sent.code}`;
  const now = useNow();
  const [copied, setCopied] = useState("");
  const [qr, setQr] = useState("");

  useEffect(() => {
    QRCode.toString(link, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0c0d0c", light: "#ffffff00" } }).then(setQr, () => setQr(""));
  }, [link]);

  const copy = (what: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(""), 1500); });
  };
  const share = () => navigator.share?.({ title: "EaseShare", text: `I shared ${sent.count === 1 ? "a file" : `${sent.count} files`} with you on EaseShare. I'll send you the PIN separately.`, url: link }).catch(() => {});
  const canShare = typeof navigator.share === "function";

  return (
    <motion.div className="sent" initial={{ opacity: 0, y: 10, filter: "blur(6px)" }} animate={{ opacity: 1, y: 0, filter: "blur(0px)" }} transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}>
      <div className="sent-top">
        <motion.div className="sent-badge" initial={{ scale: 0.6, rotate: -12 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 420, damping: 18, delay: 0.08 }}>
          <Check size={22} strokeWidth={2.6} />
        </motion.div>
        <div>
          <h2>Your link is ready</h2>
          <p>Send the link. Share the PIN separately.</p>
        </div>
      </div>

      <div className="share-box">
        <div className="share-link">
          <code title={link}>{link}</code>
          <button className="btn btn-primary btn-sm" onClick={() => copy("link", link)}>
            {copied === "link" ? <Check size={15} /> : <Copy size={15} />}{copied === "link" ? "Copied" : "Copy link"}
          </button>
        </div>
        <div className="share-grid">
          <div>
            <div className="code-label">Or enter code</div>
            <div className="big-code" aria-label={`Code ${sent.code.split("").join(" ")}`}>{sent.code.slice(0, 3)}<span className="sep">-</span>{sent.code.slice(3)}</div>
            <div className="share-actions">
              {canShare && <button className="btn btn-secondary btn-sm" onClick={share}><Share2 size={15} />Share</button>}
              <button className="btn btn-secondary btn-sm" onClick={() => copy("code", prettyCode(sent.code))}>{copied === "code" ? <Check size={15} /> : <Copy size={15} />}{copied === "code" ? "Copied" : "Copy code"}</button>
            </div>
          </div>
          {qr && <div className="qr" title="Scan to open" dangerouslySetInnerHTML={{ __html: qr }} />}
        </div>
      </div>

      <div className="chips">
        <span className="chip pin-chip"><KeyRound size={13} />PIN {sent.pin}</span>
        <span className="chip"><Timer size={13} />{timeLeft(sent.expiresAt - now)}</span>
        <span className="chip">{sent.count} {sent.count === 1 ? "file" : "files"} · {formatFileSize(sent.size)}</span>
      </div>

      {LOCAL && (
        <p className="hint"><Info size={14} /><span>This link points to <code>{location.host}</code>, so it only opens on this computer. Run <code>pnpm start:lan</code> for devices on your Wi-Fi, or deploy EaseShare to share with anyone.</span></p>
      )}

      <div className="foot-actions">
        <button className="btn btn-text" onClick={onAgain}><Plus size={15} />Share more files</button>
        <button className="btn btn-text danger" onClick={onDestroy}><Trash2 size={15} />Delete now</button>
      </div>
    </motion.div>
  );
}
