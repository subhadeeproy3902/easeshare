import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, type Variants } from "motion/react";
import {
  ArrowDownToLine,
  ArrowRight,
  ArrowUpFromLine,
  Clock3,
  KeyRound,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import QRCode from "qrcode";
import { SendPanel } from "./SendPanel";
import { ReceivePanel } from "./ReceivePanel";
import { GithubIcon, Logo } from "./Logo";
import { Spotlight as SpotlightNew } from "./components/aceternity/spotlight-new";

type Mode = "send" | "receive";
const REPO = "https://github.com/subhadeeproy3902/easeshare";

/** A shared link looks like /r/ABC123 (older ?d=ABC123 links still open). */
const initialCode =
  location.pathname.match(/^\/r\/([A-Za-z0-9]{6})\/?$/)?.[1] ??
  new URLSearchParams(location.search).get("d") ??
  "";

const STEPS = [
  {
    title: "Drop your files",
    copy: "Photos, documents, anything up to 100 MB. They upload while you finish setting up.",
  },
  {
    title: "Lock it with a PIN",
    copy: "Pick how long it lives, from ten minutes to a week, and set four digits.",
  },
  {
    title: "Share the link",
    copy: "Send the link, tell them the PIN. When time is up, every file is deleted.",
  },
];

const ease = [0.2, 0, 0, 1] as const;
const reveal = (delay = 0) => ({
  initial: { opacity: 0, y: 16 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: "-80px" },
  transition: { duration: 0.6, ease, delay },
});
const border: Variants = {
  rest: { pathLength: 0, opacity: 0, transition: { duration: 0.3 } },
  hover: {
    pathLength: 1,
    opacity: 1,
    transition: { duration: 0.7, ease: "easeInOut" },
  },
};
const lift: Variants = {
  rest: { y: 0 },
  hover: { y: -4, transition: { duration: 0.2 } },
};

// Aceternity's spotlight, with the light pushed to a deeper, more visible SaaS blue.
const BLUE = {
  gradientFirst:
    "radial-gradient(68.54% 68.72% at 55.02% 31.46%, hsla(220, 100%, 72%, .28) 0, hsla(222, 95%, 55%, .1) 32%, hsla(224, 90%, 45%, 0) 60%)",
  gradientSecond:
    "radial-gradient(50% 50% at 50% 50%, hsla(220, 100%, 72%, .18) 0, hsla(222, 95%, 55%, .06) 80%, transparent 100%)",
  gradientThird:
    "radial-gradient(50% 50% at 50% 50%, hsla(220, 100%, 72%, .12) 0, hsla(224, 90%, 45%, .05) 80%, transparent 100%)",
};

function Spotlight() {
  return (
    <div className="stage" aria-hidden="true">
      <div className="grid-bg" />
      <SpotlightNew {...BLUE} />
    </div>
  );
}

function PhotoArt() {
  return (
    <svg
      width="100"
      height="100"
      viewBox="0 0 104 104"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="10"
        y="18"
        width="84"
        height="68"
        rx="16"
        fill="#202020"
        stroke="rgba(255,255,255,.1)"
      />
      <rect x="16" y="24" width="72" height="56" rx="11" fill="url(#es-sky)" />
      <circle cx="70" cy="40" r="7" fill="#fff" fillOpacity=".9" />
      <path
        d="M16 70l18-18 14 13 10-9 30 22v-3a11 11 0 0 1-11 11H27a11 11 0 0 1-11-11z"
        fill="#0b1a46"
        fillOpacity=".9"
      />
      <defs>
        <linearGradient
          id="es-sky"
          x1="16"
          y1="24"
          x2="88"
          y2="80"
          gradientUnits="userSpaceOnUse"
        >
          <stop stopColor="#7aa5ff" />
          <stop offset="1" stopColor="#1d4ed8" />
        </linearGradient>
      </defs>
    </svg>
  );
}

function DocArt() {
  return (
    <svg
      width="100"
      height="100"
      viewBox="0 0 104 104"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M26 14h36l18 18v54a8 8 0 0 1-8 8H26a8 8 0 0 1-8-8V22a8 8 0 0 1 8-8z"
        fill="#202020"
        stroke="rgba(255,255,255,.12)"
      />
      <path d="M62 14v12a6 6 0 0 0 6 6h12" stroke="rgba(255,255,255,.12)" />
      <rect x="28" y="46" width="40" height="4" rx="2" fill="#3a3a3a" />
      <rect x="28" y="56" width="48" height="4" rx="2" fill="#3a3a3a" />
      <rect x="28" y="66" width="30" height="4" rx="2" fill="#3a3a3a" />
      <rect
        x="28"
        y="24"
        width="28"
        height="14"
        rx="7"
        fill="rgba(59,123,255,.18)"
      />
      <text
        x="42"
        y="34"
        textAnchor="middle"
        fontFamily="DM Sans, sans-serif"
        fontSize="8.5"
        fontWeight="700"
        fill="#7aa5ff"
      >
        PDF
      </text>
    </svg>
  );
}

function Cluster() {
  const tiles = [
    {
      key: "photo",
      cls: "tile",
      z: 2,
      x: -108,
      rotate: -14,
      y: 24,
      delay: 0.15,
      art: <PhotoArt />,
    },
    {
      key: "doc",
      cls: "tile",
      z: 1,
      x: 108,
      rotate: 12,
      y: 14,
      delay: 0.3,
      art: <DocArt />,
    },
    {
      key: "brand",
      cls: "tile center",
      z: 3,
      x: 0,
      rotate: 0,
      y: -10,
      delay: 0.22,
      art: (
        <div style={{ display: "grid", placeItems: "center", gap: 8 }}>
          <svg
            width="62"
            height="62"
            viewBox="0 0 64 64"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M19 45c0-12 7-21 24-21"
              stroke="#fff"
              strokeWidth="5.5"
              strokeLinecap="round"
            />
            <path
              d="M35 15.5 44 24l-9 8.5"
              stroke="#fff"
              strokeWidth="5.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="19" cy="46" r="4.5" fill="#fff" fillOpacity=".55" />
          </svg>
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              height: 24,
              padding: "0 10px",
              borderRadius: 999,
              background: "rgb(0 0 0 / .22)",
              color: "#fff",
              fontSize: 11.5,
              fontWeight: 500,
              boxShadow: "inset 0 1px 0 rgb(255 255 255 / .12)",
            }}
          >
            <Clock3 size={12} strokeWidth={2.4} />
            Expires in 1h
          </span>
        </div>
      ),
    },
  ];
  return (
    <div className="cluster" aria-hidden="true">
      {tiles.map((t) => (
        <motion.div
          key={t.key}
          className={t.cls}
          style={{ zIndex: t.z }}
          initial={{ opacity: 0, y: 30 + t.y, x: t.x * 0.6, rotate: 0 }}
          animate={{ opacity: 1, y: t.y, x: t.x, rotate: t.rotate }}
          whileHover={{
            rotate: t.rotate * 0.25,
            scale: 1.06,
            y: t.y - 10,
            transition: { type: "spring", stiffness: 300, damping: 18 },
          }}
          transition={{ duration: 0.9, ease, delay: t.delay }}
        >
          {t.art}
        </motion.div>
      ))}
    </div>
  );
}

function Ring() {
  return (
    <div className="mini-ring">
      <svg viewBox="0 0 112 112" width="112" height="112" fill="none">
        <circle cx="56" cy="56" r="48" stroke="#262626" strokeWidth="8" />
        <motion.circle
          cx="56"
          cy="56"
          r="48"
          stroke="url(#es-ring)"
          strokeWidth="8"
          strokeLinecap="round"
          initial={{ pathLength: 1 }}
          whileInView={{ pathLength: 0.62 }}
          viewport={{ once: true }}
          transition={{ duration: 1.6, ease }}
        />
        <defs>
          <linearGradient
            id="es-ring"
            x1="0"
            y1="0"
            x2="112"
            y2="112"
            gradientUnits="userSpaceOnUse"
          >
            <stop stopColor="#7aa5ff" />
            <stop offset="1" stopColor="#1d4ed8" />
          </linearGradient>
        </defs>
      </svg>
      <strong>
        <span>
          37m<small>left</small>
        </span>
      </strong>
    </div>
  );
}

function Features() {
  const [qr, setQr] = useState("");
  useEffect(() => {
    QRCode.toString(`${location.origin}/r/K7QM2X`, {
      type: "svg",
      margin: 0,
      color: { dark: "#0a0a0a", light: "#ffffff00" },
    }).then(setQr, () => {});
  }, []);
  return (
    <section className="section" id="features">
      <div className="wrap" style={{ maxWidth: 1080 }}>
        <motion.div className="section-head" {...reveal()}>
          <span className="kicker">Built for quick hand-offs</span>
          <h2>Small tool. Careful details.</h2>
          <p>
            Everything you need to pass a file to someone, and nothing that
            keeps it around.
          </p>
        </motion.div>
        <div className="bento">
          <motion.article className="feature" {...reveal(0.05)}>
            <div className="feature-art">
              <div className="mini-pin">
                <span>4</span>
                <span>8</span>
                <span className="on">2</span>
                <span className="dot">·</span>
              </div>
            </div>
            <h3>A PIN on every share</h3>
            <p>
              Four digits stand between the link and your files. Five wrong
              tries and the share deletes itself.
            </p>
          </motion.article>
          <motion.article className="feature" {...reveal(0.1)}>
            <div className="feature-art">
              <Ring />
            </div>
            <h3>A timer you choose</h3>
            <p>10 minutes to 7 days. Then it's gone.</p>
          </motion.article>
          <motion.article className="feature" {...reveal(0.15)}>
            <div className="feature-art">
              <div className="mini-share">
                {qr && (
                  <div
                    className="qr"
                    dangerouslySetInnerHTML={{ __html: qr }}
                  />
                )}
              </div>
            </div>
            <h3>Link, code or QR</h3>
            <p>Copy a link, read out a code, or let them scan it.</p>
          </motion.article>
          <motion.article className="feature" {...reveal(0.2)}>
            <div className="feature-art">
              <dl className="mini-meta">
                <div>
                  <dt>Camera</dt>
                  <dd>OnePlus 12</dd>
                </div>
                <div>
                  <dt>Exposure</dt>
                  <dd>1/250s · f/1.8</dd>
                </div>
                <div>
                  <dt>Dimensions</dt>
                  <dd>4096 × 3072</dd>
                </div>
                <div>
                  <dt>Location</dt>
                  <dd className="link">22.5695, 88.3593 ↗</dd>
                </div>
              </dl>
            </div>
            <h3>Photo details, up front</h3>
            <p>
              Receivers see a preview with size, camera, exposure and location.
              Senders get a heads-up when a photo carries GPS.
            </p>
          </motion.article>
        </div>
      </div>
    </section>
  );
}

export default function App() {
  const [mode, setMode] = useState<Mode>(initialCode ? "receive" : "send");
  const [step, setStep] = useState(-1);
  const [scrolled, setScrolled] = useState(false);
  const toolRef = useRef<HTMLDivElement>(null);
  const onStep = useCallback((n: number) => setStep(n), []);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const track = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = toolRef.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - box.left}px`);
    el.style.setProperty("--my", `${e.clientY - box.top}px`);
    el.style.setProperty("--rim", "1");
  };

  const switchTo = (m: Mode) => {
    setMode(m);
    if (m === "send" && location.pathname !== "/")
      history.replaceState(null, "", "/");
  };

  const startSharing = () => {
    switchTo("send");
    document
      .getElementById("tool")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <>
      <Spotlight />
      <header className={`nav ${scrolled ? "is-scrolled" : ""}`}>
        <div className="nav-inner">
          <a className="brand" href="/">
            <Logo size={30} />
            EaseShare
          </a>
          <nav className="nav-links">
            <a className="nav-link hide-sm" href="#features">
              Features
            </a>
            <a className="nav-link hide-sm" href="#how">
              How it works
            </a>
            <a
              className="nav-link solid"
              href={REPO}
              target="_blank"
              rel="noreferrer"
            >
              <GithubIcon size={16} />
              GitHub
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="wrap">
            <Cluster />
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.7, ease, delay: 0.3 }}
            >
              <div className="eyebrow">
                <span>
                  <b>New</b>Temporary, PIN-protected file sharing
                </span>
              </div>
              <h1>
                Share files that <em>expire</em> on their own.
              </h1>
              <p className="lede">
                Drop a file, set a timer and a PIN, send the link. When time
                runs out, EaseShare deletes everything. No account needed.
              </p>
              <div className="trust">
                <span>
                  <KeyRound size={15} />
                  PIN-protected
                </span>
                <span>
                  <Clock3 size={15} />
                  10 min to 7 days
                </span>
                <span>
                  <Trash2 size={15} />
                  Auto-deleted
                </span>
                <span>
                  <ShieldCheck size={15} />5 wrong PINs and it's gone
                </span>
              </div>
            </motion.div>

            <motion.div
              className="tool-wrap"
              id="tool"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.8, ease, delay: 0.45 }}
            >
              <section
                ref={toolRef}
                className="tool"
                aria-label="EaseShare"
                onPointerMove={track}
                onPointerLeave={() =>
                  toolRef.current?.style.setProperty("--rim", ".5")
                }
              >
                <div className="tabs" role="tablist">
                  {(["send", "receive"] as Mode[]).map((m) => (
                    <button
                      key={m}
                      role="tab"
                      className="tab"
                      aria-selected={mode === m}
                      onClick={() => switchTo(m)}
                    >
                      {mode === m && (
                        <motion.span
                          layoutId="tab-pill"
                          className="tab-pill"
                          transition={{
                            type: "spring",
                            stiffness: 420,
                            damping: 38,
                          }}
                        />
                      )}
                      {m === "send" ? (
                        <ArrowUpFromLine size={16} />
                      ) : (
                        <ArrowDownToLine size={16} />
                      )}
                      <span>{m === "send" ? "Send" : "Receive"}</span>
                    </button>
                  ))}
                </div>
                <div className="tool-body">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.div
                      key={mode}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.15, ease: "easeOut" }}
                    >
                      {mode === "send" ? (
                        <SendPanel onStep={onStep} />
                      ) : (
                        <ReceivePanel initialCode={initialCode} />
                      )}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </section>
            </motion.div>
          </div>
        </section>

        <Features />

        <section className="section" id="how">
          <div className="wrap">
            <motion.div className="section-head" {...reveal()}>
              <span className="kicker">How it works</span>
              <h2>Three steps, nothing left behind.</h2>
              <p>From your device to theirs in under a minute.</p>
            </motion.div>
            <div className="steps">
              {STEPS.map((s, i) => {
                const active = mode === "send" && step === i;
                return (
                  <motion.div key={s.title} {...reveal(0.1 + i * 0.1)}>
                    <motion.article
                      className={`step ${active ? "is-active" : ""}`}
                      initial="rest"
                      animate={active ? "hover" : "rest"}
                      whileHover="hover"
                    >
                      <svg className="step-border" aria-hidden="true">
                        <motion.rect
                          x="1"
                          y="1"
                          width="99%"
                          height="99%"
                          rx="31"
                          fill="none"
                          stroke="#3b7bff"
                          strokeWidth="2"
                          variants={border}
                          style={{
                            width: "calc(100% - 2px)",
                            height: "calc(100% - 2px)",
                          }}
                        />
                      </svg>
                      <motion.div variants={lift}>
                        <div className="step-badge">
                          {String(i + 1).padStart(2, "0")}
                        </div>
                        <h3>{s.title}</h3>
                        <p>{s.copy}</p>
                      </motion.div>
                    </motion.article>
                  </motion.div>
                );
              })}
            </div>

            <motion.div className="cta" {...reveal(0.1)}>
              <h2>Got a file to hand over?</h2>
              <p>It takes a few seconds, and it cleans up after itself.</p>
              <button className="btn btn-primary" onClick={startSharing}>
                Start sharing
                <ArrowRight size={17} />
              </button>
            </motion.div>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap foot">
          <a className="brand" href="/">
            <Logo size={24} />
            EaseShare
          </a>
          <span>
            Files are deleted at expiry or after 5 wrong PINs. No accounts, no
            tracking.
          </span>
          <a href={REPO} target="_blank" rel="noreferrer">
            Open source · MIT
          </a>
        </div>
      </footer>
    </>
  );
}
