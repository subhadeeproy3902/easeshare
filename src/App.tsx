import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import { ArrowDownToLine, ArrowUpFromLine, Clock3, KeyRound, ShieldCheck, Trash2 } from "lucide-react";
import { SendPanel } from "./SendPanel";
import { ReceivePanel } from "./ReceivePanel";
import { GithubIcon, Logo } from "./Logo";

type Mode = "send" | "receive";
const REPO = "https://github.com/subhadeeproy3902/easeshare";

/** A shared link looks like /r/ABC123 (older ?d=ABC123 links still open). */
const initialCode = location.pathname.match(/^\/r\/([A-Za-z0-9]{6})\/?$/)?.[1] ?? new URLSearchParams(location.search).get("d") ?? "";

const STEPS = [
  { title: "Drop your files", copy: "Images, documents, anything up to 2 GB. Uploads start while you finish setting up." },
  { title: "Lock it with a PIN", copy: "Pick how long it lives, from ten minutes to a week, and set a four-digit PIN." },
  { title: "Share the link", copy: "Send the link, tell them the PIN. When time is up, every file is deleted." },
];

const ease = [0.16, 1, 0.3, 1] as const;
const reveal = (delay: number) => ({ initial: { opacity: 0, y: 16 }, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, margin: "-60px" }, transition: { duration: 0.6, ease, delay } });

const border: Variants = {
  rest: { pathLength: 0, opacity: 0, transition: { duration: 0.3 } },
  hover: { pathLength: 1, opacity: 1, transition: { duration: 0.6, ease: "easeInOut" } },
};
const lift: Variants = { rest: { y: 0 }, hover: { y: -4, transition: { duration: 0.2 } } };

function PhotoArt() {
  return (
    <svg width="104" height="104" viewBox="0 0 104 104" fill="none" aria-hidden="true">
      <rect x="10" y="18" width="84" height="68" rx="14" fill="#fff" stroke="#e7e7e4" />
      <rect x="16" y="24" width="72" height="56" rx="9" fill="url(#sky)" />
      <circle cx="70" cy="40" r="7" fill="#fff" fillOpacity=".9" />
      <path d="M16 70l18-18 14 13 10-9 30 22v-3a9 9 0 0 1-9 9H25a9 9 0 0 1-9-9z" fill="#1d4ed8" fillOpacity=".85" />
      <defs><linearGradient id="sky" x1="16" y1="24" x2="88" y2="80" gradientUnits="userSpaceOnUse"><stop stopColor="#bcd3ff" /><stop offset="1" stopColor="#5b8cff" /></linearGradient></defs>
    </svg>
  );
}

function DocArt() {
  return (
    <svg width="104" height="104" viewBox="0 0 104 104" fill="none" aria-hidden="true">
      <path d="M26 14h36l18 18v54a8 8 0 0 1-8 8H26a8 8 0 0 1-8-8V22a8 8 0 0 1 8-8z" fill="#fff" stroke="#e7e7e4" />
      <path d="M62 14v12a6 6 0 0 0 6 6h12" stroke="#e7e7e4" />
      <rect x="28" y="44" width="40" height="4" rx="2" fill="#e4e4e1" />
      <rect x="28" y="54" width="48" height="4" rx="2" fill="#e4e4e1" />
      <rect x="28" y="64" width="30" height="4" rx="2" fill="#e4e4e1" />
      <rect x="28" y="24" width="26" height="12" rx="6" fill="#eff4ff" />
      <text x="41" y="33" textAnchor="middle" fontFamily="Inter, sans-serif" fontSize="8" fontWeight="700" fill="#2563eb">PDF</text>
    </svg>
  );
}

function Cluster() {
  const tiles = [
    { key: "photo", cls: "tile", z: 2, x: -110, rotate: -15, y: 25, delay: 0.1, art: <PhotoArt /> },
    { key: "doc", cls: "tile", z: 1, x: 110, rotate: 12, y: 15, delay: 0.3, art: <DocArt /> },
    {
      key: "brand", cls: "tile center", z: 3, x: 0, rotate: 0, y: -10, delay: 0.2, art: (
        <div style={{ display: "grid", placeItems: "center", gap: 10 }}>
          <svg width="64" height="64" viewBox="0 0 64 64" fill="none" aria-hidden="true">
            <path d="M19 45c0-12 7-21 24-21" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" />
            <path d="M35 15.5 44 24l-9 8.5" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
            <circle cx="19" cy="46" r="4.5" fill="#fff" fillOpacity=".55" />
          </svg>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 5, height: 24, padding: "0 10px", borderRadius: 999, background: "rgb(255 255 255 / .18)", color: "#fff", fontSize: 11.5, fontWeight: 600 }}>
            <Clock3 size={12} strokeWidth={2.4} />Expires in 1h
          </span>
        </div>
      ),
    },
  ];
  return (
    <div className="cluster" aria-hidden="true">
      {tiles.map(t => (
        <motion.div key={t.key} className={t.cls} style={{ zIndex: t.z }}
          initial={{ opacity: 0, y: 20 + t.y, x: t.x, rotate: t.rotate }}
          animate={{ opacity: 1, y: t.y, x: t.x, rotate: t.rotate }}
          whileHover={{ rotate: t.rotate * 0.2, scale: 1.06, y: t.y - 10, transition: { type: "spring", stiffness: 300, damping: 18 } }}
          transition={{ duration: 0.8, ease: "easeOut", delay: t.delay }}>
          {t.art}
        </motion.div>
      ))}
    </div>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>(initialCode ? "receive" : "send");
  const [step, setStep] = useState(-1);
  const [scrolled, setScrolled] = useState(false);
  const onStep = useCallback((n: number) => setStep(n), []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const switchTo = (m: Mode) => {
    setMode(m);
    if (m === "send" && location.pathname !== "/") history.replaceState(null, "", "/");
  };

  return (
    <>
      <header className={`nav ${scrolled ? "is-scrolled" : ""}`}>
        <div className="wrap nav-inner">
          <a className="brand" href="/"><Logo size={30} />EaseShare</a>
          <nav className="nav-links">
            <a className="nav-link hide-sm" href="#how">How it works</a>
            <a className="nav-link" href={REPO} target="_blank" rel="noreferrer"><GithubIcon size={16} />GitHub</a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="wrap">
            <Cluster />
            <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, ease: "easeOut", delay: 0.3 }}>
              <div className="eyebrow"><span><i />Temporary file sharing</span></div>
              <h1>Share files that <em>expire</em> on their own.</h1>
              <p className="lede">Drop a file, set a timer and a PIN, send the link. When time runs out, EaseShare deletes everything. No account needed.</p>
              <div className="trust">
                <span><KeyRound size={15} />PIN-protected</span>
                <span><Clock3 size={15} />10 min to 7 days</span>
                <span><Trash2 size={15} />Auto-deleted</span>
                <span><ShieldCheck size={15} />5 wrong PINs and it's gone</span>
              </div>
            </motion.div>

            <motion.section className="tool" aria-label="EaseShare" initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease, delay: 0.42 }}>
              <div className="tabs" role="tablist">
                {(["send", "receive"] as Mode[]).map(m => (
                  <button key={m} role="tab" className="tab" aria-selected={mode === m} onClick={() => switchTo(m)}>
                    {mode === m && <motion.span layoutId="tab-pill" className="tab-pill" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                    {m === "send" ? <ArrowUpFromLine size={16} /> : <ArrowDownToLine size={16} />}
                    <span>{m === "send" ? "Send" : "Receive"}</span>
                  </button>
                ))}
              </div>
              <div className="tool-body">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.div key={mode} initial={{ opacity: 0, x: mode === "send" ? -10 : 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: mode === "send" ? 10 : -10 }} transition={{ duration: 0.2 }}>
                    {mode === "send" ? <SendPanel onStep={onStep} /> : <ReceivePanel initialCode={initialCode} onStep={() => setStep(-1)} />}
                  </motion.div>
                </AnimatePresence>
              </div>
            </motion.section>
          </div>
        </section>

        <section className="how" id="how">
          <div className="wrap">
            <motion.div className="how-head" {...reveal(0.1)}>
              <h2>How it works</h2>
              <p>Three steps from your device to theirs, and nothing left behind.</p>
            </motion.div>
            <div className="steps">
              {STEPS.map((s, i) => (
                <motion.div key={s.title} {...reveal(0.2 + i * 0.1)}>
                  <motion.article className={`step ${mode === "send" && step === i ? "is-active" : ""}`} initial="rest" animate={mode === "send" && step === i ? "hover" : "rest"} whileHover="hover">
                    <svg className="step-border" aria-hidden="true">
                      <motion.rect x="0" y="0" width="100%" height="100%" rx="32" fill="none" stroke="var(--accent)" strokeWidth="2" variants={border} />
                    </svg>
                    <motion.div variants={lift}>
                      <div className="step-badge">{String(i + 1).padStart(2, "0")}</div>
                      <h3>{s.title}</h3>
                      <p>{s.copy}</p>
                    </motion.div>
                  </motion.article>
                </motion.div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap foot">
          <a className="brand" href="/"><Logo size={24} />EaseShare</a>
          <span>Files are deleted at expiry or after 5 wrong PINs. No tracking.</span>
          <a href={REPO} target="_blank" rel="noreferrer">Open source on GitHub</a>
        </div>
      </footer>
    </>
  );
}
