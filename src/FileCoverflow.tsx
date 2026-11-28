// Coverflow for shares with many files.
// Geometry, swipe and keyboard handling follow the "Glassy Coverflow Carousel" by automateflows on 21st.dev
// (https://21st.dev/@automateflows/components/glassy-coverflow-carousel). Opening a card is a shared-layout
// morph (the card's surface and picture become the sheet), in the spirit of uiarc's Layout Morph and
// cult-ui's Morph Surface.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, type Transition } from "motion/react";
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, LoaderCircle, Maximize2, X } from "lucide-react";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { FileCard, Icon, ext, isPreviewable } from "./FileCard";
import { cachedPreview, loadPreview, type RemoteFile } from "./api";
import "./coverflow.css";

const wrap = (value: number, length: number) => ((value % length) + length) % length;
const MORPH: Transition = { type: "spring", bounce: 0.14, duration: 0.55 };

/** Picture for a card. Images load only when the card is near the centre, through the shared cache. */
function Thumb({ file, code, token, near }: { file: RemoteFile; code: string; token: string; near: boolean }) {
  const image = isPreviewable(file);
  const [url, setUrl] = useState(() => (image && cachedPreview(code, file)) || "");
  useEffect(() => {
    if (!image || url || !near) return;
    let live = true;
    loadPreview(code, file, token).then(u => { if (live) setUrl(u); }, () => {});
    return () => { live = false; };
  }, [image, url, near, code, file, token]);
  if (url) return <img src={url} alt="" draggable={false} />;
  return (
    <span className="cf-type">
      {image ? <LoaderCircle size={22} className="spin" /> : <Icon type={file.type} name={file.name} size={30} />}
      <b>{ext(file.name)}</b>
    </span>
  );
}

export function FileCoverflow({ files, code, token }: { files: RemoteFile[]; code: string; token: string }) {
  const [index, setIndex] = useState(0);
  const [drag, setDrag] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [width, setWidth] = useState(560);
  const [open, setOpen] = useState<RemoteFile | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const gesture = useRef<{ x: number; y: number; time: number; horizontal: boolean } | null>(null);
  const suppressClickUntil = useRef(0);

  const n = files.length;
  const activeIndex = wrap(index, n);
  const active = files[activeIndex]!;
  // Cards overlap tightly so the deck stays inside the panel: nothing has to be clipped, and the
  // morph back into the deck is never cut off.
  const cardWidth = Math.round(Math.min(210, width * 0.4));
  const step = cardWidth * 0.6;
  const before = Math.min(2, Math.floor((n - 1) / 2));
  const after = Math.min(2, Math.ceil((n - 1) / 2));
  // Offstage virtual slots recycle invisibly instead of crossing the deck at the wraparound.
  const slots = n > 1 ? Array.from({ length: before + after + 3 }, (_, p) => index + p - before - 1) : [index];

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The sheet: Escape closes, the page behind does not scroll, focus goes in and comes back.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    const prev = root.style.overflow;
    root.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    const t = setTimeout(() => closeBtn.current?.focus({ preventScroll: true }), 60);
    return () => { root.style.overflow = prev; window.removeEventListener("keydown", onKey); clearTimeout(t); };
  }, [open]);

  function close() {
    setOpen(null);
    setTimeout(() => stage.current?.querySelector<HTMLButtonElement>(".cf-card[data-active]")?.focus({ preventScroll: true }), 80);
  }

  const select = (next: number) => { setIndex(next); setDrag(0); };

  const pointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === "mouse" && e.button !== 0)) return;
    gesture.current = { x: e.clientX, y: e.clientY, time: performance.now(), horizontal: false };
  };
  const pointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const start = gesture.current;
    if (!start) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!start.horizontal && Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { gesture.current = null; return; }
    if (!start.horizontal && Math.abs(dx) > 8) {
      start.horizontal = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDragging(true);
    }
    if (start.horizontal) setDrag(Math.max(-1.2, Math.min(1.2, dx / (step * 1.6))));
  };
  const pointerUp = (e: PointerEvent<HTMLDivElement>, cancel = false) => {
    const start = gesture.current;
    gesture.current = null;
    if (start?.horizontal) {
      const dx = e.clientX - start.x;
      const velocity = Math.abs(dx) / Math.max(1, performance.now() - start.time);
      if (!cancel && (Math.abs(dx) > Math.min(55, cardWidth * 0.22) || (Math.abs(dx) > 14 && velocity > 0.35))) setIndex(i => i + (dx < 0 ? 1 : -1));
      suppressClickUntil.current = performance.now() + 300;
    }
    setDrag(0);
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <section className="cf" aria-roledescription="carousel" aria-label="Shared files"
      onKeyDown={e => {
        if (open || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowRight") { e.preventDefault(); select(index + 1); }
        if (e.key === "ArrowLeft") { e.preventDefault(); select(index - 1); }
        if (e.key === "Home") { e.preventDefault(); select(index - activeIndex); }
        if (e.key === "End") { e.preventDefault(); select(index - activeIndex + n - 1); }
      }}>
      <div className="cf-stage" ref={stage} data-dragging={dragging || undefined} style={{ "--cf-w": `${cardWidth}px` } as CSSProperties}
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={e => pointerUp(e)} onPointerCancel={e => pointerUp(e, true)}>
        <div className="cf-floor" aria-hidden="true" />
        {slots.map(slot => {
          const f = files[wrap(slot, n)]!;
          const d = slot - index;
          const offset = d + drag;
          const abs = Math.abs(offset);
          const offstage = d < -before || d > after;
          const selected = d === 0;
          const morph = selected ? `cf-${f.id}` : undefined;
          return (
            <button key={slot} type="button" className="cf-card" data-active={selected || undefined} tabIndex={selected ? 0 : -1}
              aria-label={selected ? `Open ${f.name}` : `Show ${f.name}`} aria-current={selected || undefined} aria-hidden={offstage || undefined}
              onClick={() => {
                if (performance.now() < suppressClickUntil.current) return;
                if (selected) setOpen(f); else select(index + d);
              }}
              style={{
                transform: `translate3d(${offset * step}px, 0, ${-Math.min(abs, 3) * 120}px) rotateY(${-Math.max(-48, Math.min(48, offset * 38))}deg) scale(${1 - Math.min(abs, 3) * 0.06})`,
                opacity: offstage ? 0 : 1,
                zIndex: 10 - Math.abs(d),
                pointerEvents: offstage ? "none" : undefined,
                "--shade": Math.min(abs, 2) * 0.24,
              } as CSSProperties}>
              {!(selected && open?.id === f.id) && (
                <motion.span className="cf-surface" layoutId={morph} transition={MORPH} style={{ borderRadius: 22 }}>
                  <motion.span className="cf-media" layoutId={morph && `${morph}-media`} transition={MORPH} style={{ borderRadius: 16 }}>
                    <Thumb file={f} code={code} token={token} near={Math.abs(d) <= 2} />
                    <span className="cf-shade" aria-hidden="true" />
                    {selected && <span className="cf-open" aria-hidden="true"><Maximize2 size={12} />Open</span>}
                  </motion.span>
                  <span className="cf-info">
                    <strong>{f.name}</strong>
                    <span>{formatFileSize(f.size)} · {ext(f.name)}</span>
                  </span>
                </motion.span>
              )}
            </button>
          );
        })}
      </div>

      <div className="cf-bottom">
        <div className="cf-dock" role="group" aria-label="Carousel controls">
          <span className="cf-pos" aria-hidden="true"><span>{String(activeIndex + 1).padStart(2, "0")}</span>/<span>{String(n).padStart(2, "0")}</span></span>
          <button type="button" onClick={() => select(index - 1)} aria-label="Previous file"><ChevronLeft size={18} /></button>
          <button type="button" onClick={() => select(index + 1)} aria-label="Next file"><ChevronRight size={18} /></button>
        </div>
        <p className="cf-hint">Drag or use <ArrowLeft size={12} /><ArrowRight size={12} /> to browse, click the front card to open it</p>
      </div>
      <p className="sr-only" aria-live="polite" aria-atomic="true">{`${active.name}. ${activeIndex + 1} of ${n}.`}</p>

      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div key="backdrop" className="cf-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.22 }} onClick={close} />
          )}
          {open && (
            <div key="sheet" className="cf-sheet-wrap" onClick={e => { if (e.target === e.currentTarget) close(); }}>
              <motion.div className="cf-sheet" layoutId={`cf-${open.id}`} transition={MORPH} style={{ borderRadius: 26 }}
                role="dialog" aria-modal="true" aria-label={open.name}>
                <motion.button ref={closeBtn} type="button" className="cf-close" aria-label="Close" onClick={close}
                  initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1, transition: { delay: 0.2 } }} exit={{ opacity: 0, transition: { duration: 0.08 } }}>
                  <X size={16} />
                </motion.button>
                <FileCard file={open} code={code} token={token} morphId={`cf-${open.id}`} />
              </motion.div>
            </div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </section>
  );
}
