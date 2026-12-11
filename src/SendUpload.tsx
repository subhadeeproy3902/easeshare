import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, Copy, Info, KeyRound, LoaderCircle, MapPin, Plus, Share2, Timer, Trash2 } from "lucide-react";
import exifr from "exifr";
import QRCode from "qrcode";
import { FileDropzone, formatFileSize, type FileDropzoneUpload } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { prettyCode, timeLeft } from "./api";
import { burn, createDraft, DEFAULT_LIMITS, getLimits, removeFile, seal, uploadFile, type Draft, type Limits } from "./drops";
import { useNow } from "./useNow";

const TIMES = [
  { label: "10 min", minutes: 10 },
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 60 * 24 },
  { label: "7 days", minutes: 60 * 24 * 7 },
];

type Sent = { code: string; expiresAt: number; count: number; size: number; pin: string };
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const mb = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`;

/** Upload shares: files are uploaded while you set the timer and PIN, and kept until the timer ends. */
export function SendUpload({ onStep }: { onStep: (n: number) => void }) {
  const [round, setRound] = useState(0); // bumps to remount a clean dropzone
  const [limits, setLimits] = useState<Limits>(DEFAULT_LIMITS);
  const draft = useRef<Promise<Draft> | null>(null);
  const uploaded = useRef(new Map<File, string>());
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(0);
  const [ready, setReady] = useState(0);
  const [gps, setGps] = useState(0);
  const [minutes, setMinutes] = useState(60);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [sealing, setSealing] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);

  useEffect(() => { getLimits().then(setLimits); }, []);
  useEffect(() => { onStep(sent ? 2 : ready > 0 ? 1 : 0); }, [sent, ready, onStep]);

  const getDraft = () => (draft.current ??= createDraft().catch(err => { draft.current = null; throw err; }));

  const onUpload: FileDropzoneUpload = async (item, { onProgress, signal }) => {
    if (!item.file) throw new Error("Nothing to upload");
    setBusy(b => b + 1);
    try {
      const d = await getDraft();
      const id = await uploadFile(d, item.file, onProgress, signal);
      if (signal.aborted) { removeFile(d, id); return; }
      uploaded.current.set(item.file, id);
      setReady(uploaded.current.size);
    } finally { setBusy(b => b - 1); }
  };

  const onFilesChange = (list: File[]) => {
    setFiles(list);
    setError("");
    for (const [file, id] of uploaded.current) {
      if (!list.includes(file)) { uploaded.current.delete(file); draft.current?.then(d => removeFile(d, id)); }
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

  const label = sealing ? "Locking your share…" : busy > 0 ? `Uploading ${busy === 1 ? "1 file" : `${busy} files`}…` : ready === 0 ? "Add a file to continue" : pin.length < 4 ? "Set a 4-digit PIN" : "Create share link";

  return (
    <div>
      <div className="field-label"><b>Files</b><small>{ready > 0 ? `${ready} ready · ${formatFileSize(files.filter(f => uploaded.current.has(f)).reduce((s, f) => s + f.size, 0))}` : `Up to ${limits.maxFiles} files · ${mb(limits.maxFile)} each`}</small></div>
      <FileDropzone key={round} onUpload={onUpload} onFilesChange={onFilesChange} maxFiles={limits.maxFiles} maxSize={limits.maxFile}
        label="Drop files here" description="or click to browse, or paste from your clipboard" note={`Photos, documents, archives · ${mb(limits.maxTotal)} per share`} compactAt={2} />
      <AnimatePresence>
        {gps > 0 && (
          <motion.p className="hint warn" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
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
    QRCode.toString(link, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0a0a0a", light: "#ffffff00" } }).then(setQr, () => setQr(""));
  }, [link]);

  const copy = (what: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(""), 1500); });
  };
  const share = () => navigator.share?.({ title: "EaseShare", text: `I shared ${sent.count === 1 ? "a file" : `${sent.count} files`} with you on EaseShare. I'll send you the PIN separately.`, url: link }).catch(() => {});
  const canShare = typeof navigator.share === "function";

  return (
    <motion.div className="sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
      <div className="sent-top">
        <motion.div className="sent-badge" initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 16, delay: 0.06 }}>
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
          <button className="btn btn-tint btn-sm" onClick={() => copy("link", link)}>
            {copied === "link" ? <Check size={15} /> : <Copy size={15} />}{copied === "link" ? "Copied" : "Copy link"}
          </button>
        </div>
        <div className="share-grid">
          <div>
            <div className="code-label">Or type the code</div>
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
        <span className="chip brand"><KeyRound size={13} />PIN {sent.pin}</span>
        <span className="chip"><Timer size={13} />{timeLeft(sent.expiresAt - now)}</span>
        <span className="chip">{sent.count} {sent.count === 1 ? "file" : "files"} · {formatFileSize(sent.size)}</span>
      </div>

      {LOCAL && (
        <p className="hint"><Info size={14} /><span>This link points to <code>{location.host}</code>, so it only opens on this computer. Use <a href="https://easeshare.netlify.app" style={{ color: "var(--accent-text)" }}>easeshare.netlify.app</a> to share with anyone.</span></p>
      )}

      <div className="foot-actions">
        <button className="btn btn-ghost" onClick={onAgain}><Plus size={15} />Share more files</button>
        <button className="btn btn-danger btn-sm" onClick={onDestroy}><Trash2 size={15} />Delete now</button>
      </div>
    </motion.div>
  );
}
