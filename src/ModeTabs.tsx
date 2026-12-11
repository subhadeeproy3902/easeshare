// The share-mode tabs ("Peer-to-peer" | "Third Party") on top of the card, after interior.dev's Tabs
// (https://www.interior.dev/docs/tabs): folder tabs on a hairline, a tinted block that slides to the selected one.
// Also the "?" button (in the nav) that morphs into a short explainer of both modes.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { CloudUpload, HelpCircle, MonitorSmartphone, X } from "lucide-react";

export type SendMode = "p2p" | "upload";

const MODES: { id: SendMode; label: string; hint: string; icon: ReactNode }[] = [
  { id: "p2p", label: "Peer-to-peer", hint: "Direct, no size limit", icon: <MonitorSmartphone size={16} /> },
  { id: "upload", label: "Third Party", hint: "Link that expires", icon: <CloudUpload size={16} /> },
];

const SLIDE: Transition = { type: "spring", stiffness: 620, damping: 42, mass: 0.35 };
// visualDuration: the box arrives in ~0.42 s, the spring only settles the last pixels after that.
const MORPH: Transition = { type: "spring", visualDuration: 0.4, bounce: 0 }; // no overshoot: nothing wobbles as it lands
const FADE_IN = (delay: number) => ({ opacity: 1, y: 0, transition: { delay, duration: 0.2, ease: [0.2, 0, 0, 1] as const } });
const FADE_OUT = { opacity: 0, transition: { duration: 0.08 } };

const KEY = "easeshare.mode";
export function savedMode(): SendMode {
  try { return localStorage.getItem(KEY) === "upload" ? "upload" : "p2p"; } catch { return "p2p"; }
}
export function saveMode(m: SendMode) {
  try { localStorage.setItem(KEY, m); } catch { /* private window */ }
}

export function ModeTabs({ mode, onChange }: { mode: SendMode; onChange: (m: SendMode) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: React.KeyboardEvent, i: number) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next = (i + (e.key === "ArrowRight" ? 1 : MODES.length - 1)) % MODES.length;
    refs.current[next]?.focus();
    onChange(MODES[next]!.id);
  };
  return (
    <div className="folder-tabs" role="tablist" aria-label="How to share">
      {MODES.map((m, i) => (
        <button key={m.id} ref={el => { refs.current[i] = el; }} type="button" role="tab" aria-selected={mode === m.id} tabIndex={mode === m.id ? 0 : -1}
          className="folder-tab" onClick={() => onChange(m.id)} onKeyDown={e => onKey(e, i)}>
          {mode === m.id && <motion.span layoutId="folder-tab-bg" className="folder-tab-bg" transition={SLIDE} />}
          {m.icon}
          <span className="folder-tab-text"><b>{m.label}</b><small>{m.hint}</small></span>
        </button>
      ))}
    </div>
  );
}

// The explainer, written as Markdown so it is easy to edit. Only ###, "- " and **bold** are used.
const HELP = `
### Peer-to-peer
- Files go **straight from your browser to theirs**, encrypted. They never touch a server.
- **Both of you need to be online**, and this page has to stay open until they're done.
- **No timer, no size limit.** Sharing stops when you press Stop or close the page.
- Some office, school or mobile networks block direct connections. If it can't connect, try another network or Third Party.

### Third Party
- Files are **uploaded to EaseShare's server** (hosted on Netlify), so you can close the page once the link is ready.
- They are **kept only until the timer ends** (10 minutes to 7 days) or someone types 5 wrong PINs, then deleted.
- Up to 100 MB per file and 250 MB per share.

### Both
- A **4-digit PIN** locks the files. 5 wrong tries close the share.
- The receiver just opens the link or types the code: EaseShare finds the right kind of share.
`;

function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>,
  );
}

function Markdown({ source }: { source: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((li, i) => <li key={i}>{inline(li)}</li>)}</ul>);
    list = [];
  };
  for (const line of source.trim().split("\n")) {
    if (line.startsWith("- ")) { list.push(line.slice(2)); continue; }
    flush();
    if (line.startsWith("### ")) blocks.push(<h3 key={blocks.length}>{line.slice(4)}</h3>);
    else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="md">{blocks}</div>;
}

export function HelpButton() {
  const [open, setOpen] = useState(false);
  // The close button appears only once the card has landed: inside a box that is still growing it would be
  // stretched and pushed around.
  const [landed, setLanded] = useState(false);
  const shut = () => { setLanded(false); setOpen(false); };
  const button = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.classList.add("sheet-open");
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") shut(); };
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => setLanded(true), 600); // in case the layout-complete event is missed
    return () => {
      root.classList.remove("sheet-open");
      window.removeEventListener("keydown", onKey);
      clearTimeout(t);
      setTimeout(() => button.current?.focus({ preventScroll: true }), 80);
    };
  }, [open]);

  useEffect(() => { if (landed) close.current?.focus({ preventScroll: true }); }, [landed]);

  return (
    <>
      {!open && (
        <motion.button ref={button} type="button" layoutId="mode-help" transition={MORPH} className="nav-help" style={{ borderRadius: 20 }}
          aria-label="Help: Peer-to-peer or Third Party?" title="Peer-to-peer or Third Party?" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          <motion.span layoutId="mode-help-icon" transition={MORPH} style={{ display: "grid" }}><HelpCircle size={19} /></motion.span>
        </motion.button>
      )}
      {open && <span className="nav-help" aria-hidden="true" style={{ visibility: "hidden" }} />}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div key="backdrop" className="help-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }} onClick={shut} />
          )}
          {open && (
            <div key="sheet" className="cf-sheet-wrap" onClick={e => { if (e.target === e.currentTarget) shut(); }}>
              <motion.div className="help-sheet" layoutId="mode-help" transition={MORPH} onLayoutAnimationComplete={() => setLanded(true)} style={{ borderRadius: 26 }} role="dialog" aria-modal="true" aria-labelledby="help-title">
                {landed && (
                  <motion.button ref={close} type="button" className="cf-close help-close" aria-label="Close" onClick={shut}
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: 0 } }} transition={{ duration: 0.16, ease: "easeOut" }}>
                    <X size={16} />
                  </motion.button>
                )}
                <motion.div layout className="help-head">
                  <motion.span layoutId="mode-help-icon" transition={MORPH} className="help-icon"><HelpCircle size={20} /></motion.span>
                  <motion.h2 layout id="help-title" initial={{ opacity: 0, y: 4 }} animate={FADE_IN(0.2)} exit={FADE_OUT}>
                    Two ways to send
                  </motion.h2>
                </motion.div>
                <motion.div layout initial={{ opacity: 0, y: 8 }} animate={FADE_IN(0.26)} exit={FADE_OUT}>
                  <Markdown source={HELP} />
                </motion.div>
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
