import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, CircleAlert, Download, File as FileIcon, FileArchive, FileImage, FilePlay, FileText, LoaderCircle } from "lucide-react";
import exifr from "exifr";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { cachedPreview, fetchFile, loadBlob, loadPreview, saveBlob, type RemoteFile } from "./api";

const PREVIEW = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const PREVIEW_MAX = 30 * 1024 * 1024;
export const isPreviewable = (f: RemoteFile) => PREVIEW.has(f.type) && f.size <= PREVIEW_MAX;
export const ext = (name: string) => (name.includes(".") ? name.split(".").pop()!.toUpperCase() : "FILE");

export function Icon({ type, name, size = 19 }: { type: string; name: string; size?: number }) {
  const p = { size, strokeWidth: 1.75 };
  const e = ext(name).toLowerCase();
  if (type.startsWith("image/")) return <FileImage {...p} />;
  if (type.startsWith("video/")) return <FilePlay {...p} />;
  if (["zip", "gz", "tar", "rar", "7z"].includes(e)) return <FileArchive {...p} />;
  if (type.startsWith("text/") || ["pdf", "md", "doc", "docx"].includes(e)) return <FileText {...p} />;
  return <FileIcon {...p} />;
}

type Exif = Partial<{
  Make: string; Model: string; LensModel: string; ISO: number; FNumber: number; ExposureTime: number; FocalLength: number;
  DateTimeOriginal: Date; CreateDate: Date; Software: string; latitude: number; longitude: number;
}>;

const shutter = (t: number) => (t >= 1 ? `${t}s` : `1/${Math.round(1 / t)}s`);

/** `morphId` is set when the card opens out of the carousel: the picture morphs from the carousel card
 *  (shared layoutId) and the rest fades in once the surface has taken its new shape. */
export function FileCard({ file, code, token, morphId }: { file: RemoteFile; code: string; token: string; morphId?: string }) {
  const image = isPreviewable(file);
  const blob = useRef<Blob | null>(null);
  const [preview, setPreview] = useState(() => (image && cachedPreview(code, file)) || "");
  const [cached] = useState(() => !!preview);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [exif, setExif] = useState<Exif | null>(null);
  const [showMeta, setShowMeta] = useState(true);
  const [state, setState] = useState<{ phase: "idle" | "loading" | "done" | "error"; pct?: number; msg?: string }>({ phase: "idle" });

  // Images are fetched once: the same bytes feed the preview, the metadata and the download.
  useEffect(() => {
    if (!image) return;
    let live = true;
    loadPreview(code, file, token).then(url => { if (live) setPreview(url); }, () => {});
    loadBlob(code, file, token).then(b => {
      if (!live) return;
      blob.current = b;
      exifr.parse(b, { tiff: true, exif: true, gps: true }).then((d: Exif | undefined) => live && setExif(d ?? {}), () => live && setExif({}));
    }, () => live && setExif({}));
    return () => { live = false; };
  }, [image, code, file, token]);

  async function download() {
    if (state.phase === "loading") return;
    try {
      if (!blob.current) {
        setState({ phase: "loading", pct: 0 });
        blob.current = await fetchFile(code, file, token, pct => setState({ phase: "loading", pct }));
      }
      saveBlob(blob.current, file.name);
      setState({ phase: "done" });
      setTimeout(() => setState({ phase: "idle" }), 1800);
    } catch (err) {
      setState({ phase: "error", msg: (err as Error).message });
    }
  }

  const rows: { k: string; v: React.ReactNode; wide?: boolean }[] = [];
  if (dims) {
    rows.push({ k: "Dimensions", v: `${dims.w} × ${dims.h}` });
    rows.push({ k: "Resolution", v: `${((dims.w * dims.h) / 1e6).toFixed(1)} MP` });
  }
  rows.push({ k: "Format", v: `${ext(file.name)} · ${file.type || "unknown"}` });
  rows.push({ k: "Size", v: formatFileSize(file.size) });
  if (exif) {
    const camera = [exif.Make, exif.Model?.replace(exif.Make ?? "", "").trim()].filter(Boolean).join(" ");
    if (camera) rows.push({ k: "Camera", v: camera });
    const exposure = [exif.ExposureTime && shutter(exif.ExposureTime), exif.FNumber && `f/${exif.FNumber}`, exif.ISO && `ISO ${exif.ISO}`].filter(Boolean).join(" · ");
    if (exposure) rows.push({ k: "Exposure", v: exposure });
    if (exif.FocalLength) rows.push({ k: "Focal length", v: `${exif.FocalLength < 10 ? Number(exif.FocalLength.toFixed(1)) : Math.round(exif.FocalLength)} mm` });
    const taken = exif.DateTimeOriginal ?? exif.CreateDate;
    if (taken instanceof Date && !isNaN(+taken)) rows.push({ k: "Taken", v: taken.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) });
    if (exif.Software) rows.push({ k: "Software", v: exif.Software });
    if (exif.LensModel) rows.push({ k: "Lens", v: exif.LensModel, wide: true });
    if (typeof exif.latitude === "number" && typeof exif.longitude === "number") {
      const lat = exif.latitude.toFixed(5), lon = exif.longitude.toFixed(5);
      rows.push({ k: "Location", wide: true, v: <a href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`} target="_blank" rel="noreferrer noopener">{lat}, {lon} ↗</a> });
    }
  }
  const narrow = rows.filter(r => !r.wide), wide = rows.filter(r => r.wide);

  const later = morphId
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { delay: 0.16, duration: 0.22 } }, exit: { opacity: 0, transition: { duration: 0.08 } } }
    : {};

  return (
    <article className={morphId ? "file in-sheet" : "file"}>
      {image && (
        <motion.div className="file-preview" layoutId={morphId ? `${morphId}-media` : undefined} style={{ borderRadius: 20 }}>
          {preview ? (
            <motion.img src={preview} alt={file.name} initial={{ opacity: cached ? 1 : 0 }} animate={{ opacity: cached || dims ? 1 : 0 }} transition={{ duration: 0.3 }}
              onLoad={e => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
          ) : <span className="loading"><LoaderCircle size={15} className="spin" />Loading preview</span>}
        </motion.div>
      )}
      {!image && morphId && (
        <motion.div className="file-preview file-type" layoutId={`${morphId}-media`} style={{ borderRadius: 20 }}>
          <Icon type={file.type} name={file.name} size={44} />
          <b>{ext(file.name)}</b>
        </motion.div>
      )}
      <motion.div {...later}>
      <div className="file-head">
        <span className="file-icon"><Icon type={file.type} name={file.name} /></span>
        <div style={{ minWidth: 0 }}>
          <div className="file-name" title={file.name}>{file.name}</div>
          <div className="file-sub">{formatFileSize(file.size)} · {ext(file.name)}{dims ? ` · ${dims.w}×${dims.h}` : ""}</div>
        </div>
        <button className={`btn btn-sm ${state.phase === "error" ? "btn-danger" : "btn-primary"}`} onClick={download} aria-label={`Download ${file.name}`}>
          {state.phase === "loading" ? <><LoaderCircle size={15} className="spin" />{Math.round(state.pct ?? 0)}%</>
            : state.phase === "done" ? <><Check size={15} />Saved</>
            : state.phase === "error" ? <><CircleAlert size={15} />Retry</>
            : <><Download size={15} />Download</>}
        </button>
      </div>
      {state.phase === "error" && <p className="error-text" style={{ margin: "0 16px 12px" }}>{state.msg}</p>}
      {image && (
        <>
          <button className="meta-toggle" onClick={() => setShowMeta(s => !s)} aria-expanded={showMeta}>
            <span>Image details</span>
            <motion.span animate={{ rotate: showMeta ? 180 : 0 }} transition={{ duration: 0.12 }} style={{ display: "grid" }}><ChevronDown size={15} /></motion.span>
          </button>
          <AnimatePresence initial={false}>
            {showMeta && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.26, ease: [0.2, 0, 0, 1] }} style={{ overflow: "hidden" }}>
                <dl className="meta-grid">
                  {narrow.map(r => <div key={r.k} className="meta-cell"><dt>{r.k}</dt><dd>{r.v}</dd></div>)}
                  {narrow.length % 2 === 1 && <div className="meta-cell" aria-hidden="true" />}
                  {wide.map(r => <div key={r.k} className="meta-cell wide"><dt>{r.k}</dt><dd>{r.v}</dd></div>)}
                </dl>
              </motion.div>
            )}
          </AnimatePresence>
        </>
      )}
      </motion.div>
    </article>
  );
}
