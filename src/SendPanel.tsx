import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Check, Copy, Info, KeyRound, LoaderCircle, MapPin, MonitorSmartphone, Plus, RotateCw, Share2, Square, Timer, Users } from "lucide-react";
import exifr from "exifr";
import QRCode from "qrcode";
import { FileDropzone, formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { PinInput } from "./PinInput";
import { prettyCode, timeLeft } from "./api";
import { Host, MAX_TRIES, type ByeReason, type Receiver } from "./p2p";
import { useNow } from "./useNow";

// The sender's tab has to stay open while sharing, so the longest share is a day.
const TIMES = [
  { label: "10 min", minutes: 10 },
  { label: "1 hour", minutes: 60 },
  { label: "1 day", minutes: 60 * 24 },
];
const MAX_FILES = 100;
const LOCAL = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

type Setup = { files: File[]; pin: string; minutes: number };

export function SendPanel({ onStep }: { onStep: (n: number) => void }) {
  const [round, setRound] = useState(0); // bumps to remount a clean dropzone
  const [files, setFiles] = useState<File[]>([]);
  const [gps, setGps] = useState(0);
  const [minutes, setMinutes] = useState(60);
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [live, setLive] = useState<{ host: Host; setup: Setup } | null>(null);

  useEffect(() => { onStep(live ? 2 : files.length > 0 ? 1 : 0); }, [live, files.length, onStep]);

  const onFilesChange = (list: File[]) => {
    setFiles(list);
    setError("");
    // Photos often carry the exact place they were taken; say so before they leave.
    Promise.all(list.filter(f => f.type.startsWith("image/")).map(f => exifr.gps(f).then(g => (g?.latitude ? 1 : 0), () => 0)))
      .then(hits => setGps(hits.reduce<number>((a, b) => a + b, 0)));
  };

  const canStart = files.length > 0 && pin.length === 4 && !starting;

  async function start(setup: Setup = { files, pin, minutes }) {
    setStarting(true); setError("");
    try { setLive({ host: await Host.start(setup.files, setup.pin, setup.minutes), setup }); }
    catch (err) { setError((err as Error).message || "Could not start sharing."); }
    finally { setStarting(false); }
  }

  function reset() {
    live?.host.stop();
    setFiles([]); setGps(0); setPin(""); setError(""); setLive(null); setRound(r => r + 1);
  }

  if (live) {
    return <Sharing key={live.host.code} host={live.host} pin={live.setup.pin} onNew={reset}
      onAgain={() => { const { setup } = live; setLive(null); void start(setup); }} />;
  }

  const total = files.reduce((s, f) => s + f.size, 0);
  const label = starting ? "Starting…" : files.length === 0 ? "Add a file to continue" : pin.length < 4 ? "Set a 4-digit PIN" : "Start sharing";

  return (
    <div>
      <div className="field-label"><b>Files</b><small>{files.length > 0 ? `${files.length} ${files.length === 1 ? "file" : "files"} · ${formatFileSize(total)}` : "Any size · never uploaded"}</small></div>
      <FileDropzone key={round} onFilesChange={onFilesChange} maxFiles={MAX_FILES}
        label="Drop files here" description="or click to browse, or paste from your clipboard" note="Photos, videos, documents, archives · no size limit" compactAt={2} />
      <AnimatePresence>
        {gps > 0 && (
          <motion.p className="hint warn" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
            <MapPin size={14} />{gps === 1 ? "1 photo includes" : `${gps} photos include`} the GPS location where it was taken. The receiver will see it.
          </motion.p>
        )}
      </AnimatePresence>

      <div className="field-label"><b>Share for</b><small>Or until you close this page</small></div>
      <div className="segmented" role="group" aria-label="Share for">
        {TIMES.map(t => <button key={t.minutes} type="button" className="seg" aria-pressed={minutes === t.minutes} onClick={() => setMinutes(t.minutes)}>{t.label}</button>)}
      </div>

      <div className="field-label"><b>PIN</b><small>The receiver needs it to open the files</small></div>
      <PinInput value={pin} onChange={setPin} label="4-digit PIN" />

      {error && <p className="error-text">{error}</p>}
      <button className="btn btn-primary btn-block" disabled={!canStart} onClick={() => start()}>
        {starting ? <LoaderCircle size={17} className="spin" /> : null}{label}{canStart && <ArrowRight size={17} />}
      </button>
      <p className="hint"><MonitorSmartphone size={14} />Files go straight from this browser to theirs. Keep this page open while they receive.</p>
    </div>
  );
}

const ENDED: Record<ByeReason, string> = {
  stopped: "You stopped sharing.",
  expired: "Time is up, so sharing stopped.",
  pin: `Someone typed a wrong PIN ${MAX_TRIES} times, so sharing stopped.`,
};

function describe(r: Receiver) {
  if (r.state === "connecting") return "Connecting…";
  if (r.state === "failed") return "Couldn't connect directly";
  if (r.state === "gone") return r.done ? `Left after ${r.done} ${r.done === 1 ? "file" : "files"}` : "Left";
  if (r.state === "locked") return "Typing the PIN…";
  if (r.current) return `Receiving ${r.current.name}`;
  return r.done ? `Received ${r.done} ${r.done === 1 ? "file" : "files"}` : "Browsing the files";
}

function Sharing({ host, pin, onNew, onAgain }: { host: Host; pin: string; onNew: () => void; onAgain: () => void }) {
  const link = `${location.origin}/r/${host.code}`;
  const [receivers, setReceivers] = useState<Receiver[]>([]);
  const [tries, setTries] = useState(0);
  const [ended, setEnded] = useState<ByeReason | null>(host.ended ? "stopped" : null);
  const [copied, setCopied] = useState("");
  const [qr, setQr] = useState("");
  const now = useNow(!ended);

  useEffect(() => { host.setEvents({ onReceivers: setReceivers, onTries: setTries, onEnd: setEnded }); }, [host]);

  // While sharing: warn before leaving, keep the screen awake, and close the share if the tab goes away.
  useEffect(() => {
    if (ended) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const gone = () => host.pageClosing();
    let lock: WakeLockSentinel | null = null;
    const awake = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then(l => { lock = l; }, () => {}); };
    awake();
    window.addEventListener("beforeunload", warn);
    window.addEventListener("pagehide", gone);
    document.addEventListener("visibilitychange", awake);
    return () => {
      window.removeEventListener("beforeunload", warn);
      window.removeEventListener("pagehide", gone);
      document.removeEventListener("visibilitychange", awake);
      void lock?.release().catch(() => {});
    };
  }, [ended, host]);

  useEffect(() => {
    QRCode.toString(link, { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#0a0a0a", light: "#ffffff00" } }).then(setQr, () => setQr(""));
  }, [link]);

  const copy = (what: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(""), 1500); });
  };
  const count = host.files.length;
  const share = () => navigator.share?.({ title: "EaseShare", text: `I'm sharing ${count === 1 ? "a file" : `${count} files`} with you on EaseShare. I'll send you the PIN separately.`, url: link }).catch(() => {});
  const canShare = typeof navigator.share === "function";

  if (ended) {
    return (
      <motion.div className="sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
        <div className="sent-top">
          <div className="sent-badge off"><Square size={16} strokeWidth={2.6} /></div>
          <div>
            <h2>Sharing stopped</h2>
            <p>{ENDED[ended]} The link no longer works.</p>
          </div>
        </div>
        <div className="foot-actions">
          <button className="btn btn-ghost" onClick={onNew}><Plus size={15} />Share other files</button>
          <button className="btn btn-secondary btn-sm" onClick={onAgain}><RotateCw size={15} />Share these again</button>
        </div>
      </motion.div>
    );
  }

  const connected = receivers.filter(r => r.state !== "gone" && r.state !== "failed").length;

  return (
    <motion.div className="sent" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }}>
      <div className="sent-top">
        <motion.div className="sent-badge live" initial={{ scale: 0.6 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 420, damping: 16, delay: 0.06 }}>
          <span className="live-dot" />
        </motion.div>
        <div>
          <h2>You're sharing now</h2>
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
            <div className="big-code" aria-label={`Code ${host.code.split("").join(" ")}`}>{host.code.slice(0, 3)}<span className="sep">-</span>{host.code.slice(3)}</div>
            <div className="share-actions">
              {canShare && <button className="btn btn-secondary btn-sm" onClick={share}><Share2 size={15} />Share</button>}
              <button className="btn btn-secondary btn-sm" onClick={() => copy("code", prettyCode(host.code))}>{copied === "code" ? <Check size={15} /> : <Copy size={15} />}{copied === "code" ? "Copied" : "Copy code"}</button>
            </div>
          </div>
          {qr && <div className="qr" title="Scan to open" dangerouslySetInnerHTML={{ __html: qr }} />}
        </div>
      </div>

      <div className="chips">
        <span className="chip brand"><KeyRound size={13} />PIN {pin}</span>
        <span className="chip"><Timer size={13} />{timeLeft(host.expiresAt - now)}</span>
        <span className="chip">{count} {count === 1 ? "file" : "files"} · {formatFileSize(host.totalSize)}</span>
        {tries > 0 && <span className="chip warn">{tries} wrong {tries === 1 ? "PIN" : "PINs"} · {MAX_TRIES - tries} left</span>}
      </div>

      <p className="hint warn"><Info size={14} /><span>Keep this page open until they're done. The files come from this browser, so closing it stops the share.</span></p>

      <section className="receivers" aria-live="polite">
        <div className="receivers-head"><Users size={14} />{connected ? `${connected} connected` : "Receivers"}</div>
        {receivers.length === 0 ? (
          <p className="receivers-empty">No one has opened the link yet.</p>
        ) : (
          <ul>
            {receivers.map(r => {
              const pct = r.current ? Math.round((r.current.sent / Math.max(1, r.current.size)) * 100) : null;
              return (
                <li key={r.id} data-state={r.state}>
                  <span className="rcv-dot" aria-hidden="true" />
                  <span className="rcv-name">Receiver {r.n}</span>
                  <span className="rcv-what" title={describe(r)}>{describe(r)}</span>
                  <span className="rcv-num">{pct !== null ? `${pct}%` : r.bytes ? formatFileSize(r.bytes) : ""}</span>
                  {pct !== null && <span className="rcv-bar" style={{ ["--p" as string]: `${pct}%` }} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {LOCAL && (
        <p className="hint"><Info size={14} /><span>This link points to <code>{location.host}</code>, so it only opens on this computer. Use <a href="https://easeshare.netlify.app" style={{ color: "var(--accent-text)" }}>easeshare.netlify.app</a> to share with anyone.</span></p>
      )}

      <div className="foot-actions">
        <span />
        <button className="btn btn-danger btn-sm" onClick={() => host.stop()}><Square size={14} />Stop sharing</button>
      </div>
    </motion.div>
  );
}
