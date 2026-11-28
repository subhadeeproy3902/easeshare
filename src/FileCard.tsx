import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ChevronDown, Download, File as FileIcon, FileArchive, FileImage, FilePlay, FileText } from "lucide-react";
import exifr from "exifr";
import { formatFileSize } from "./components/arc/file-dropzone/file-dropzone";
import { fileUrl, type RemoteFile } from "./api";

const PREVIEW = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const ext = (name: string) => (name.includes(".") ? name.split(".").pop()!.toUpperCase() : "FILE");

function Icon({ type, name }: { type: string; name: string }) {
  const p = { size: 19, strokeWidth: 1.75 };
  const e = ext(name).toLowerCase();
  if (type.startsWith("image/")) return <FileImage {...p} />;
  if (type.startsWith("video/")) return <FilePlay {...p} />;
  if (["zip", "gz", "tar", "rar", "7z"].includes(e)) return <FileArchive {...p} />;
  if (type.startsWith("text/") || ["pdf", "md", "doc", "docx"].includes(e)) return <FileText {...p} />;
  return <FileIcon {...p} />;
}

type Exif = Partial<{
  Make: string; Model: string; LensModel: string; ISO: number; FNumber: number; ExposureTime: number; FocalLength: number;
  DateTimeOriginal: Date; CreateDate: Date; Software: string; latitude: number; longitude: number; ColorSpace: number;
}>;

const shutter = (t: number) => (t >= 1 ? `${t}s` : `1/${Math.round(1 / t)}s`);

export function FileCard({ file, code, token }: { file: RemoteFile; code: string; token: string }) {
  const image = PREVIEW.has(file.type);
  const inlineUrl = fileUrl(code, file.index, token, true);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [exif, setExif] = useState<Exif | null>(null);
  const [showMeta, setShowMeta] = useState(true);

  useEffect(() => {
    if (!image) return;
    let live = true;
    exifr.parse(inlineUrl, { tiff: true, exif: true, gps: true }).then((d: Exif | undefined) => { if (live) setExif(d ?? {}); }, () => { if (live) setExif({}); });
    return () => { live = false; };
  }, [image, inlineUrl]);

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
    if (exif.LensModel) rows.push({ k: "Lens", v: exif.LensModel, wide: true });
    const exposure = [exif.ExposureTime && shutter(exif.ExposureTime), exif.FNumber && `f/${exif.FNumber}`, exif.ISO && `ISO ${exif.ISO}`].filter(Boolean).join(" · ");
    if (exposure) rows.push({ k: "Exposure", v: exposure });
    if (exif.FocalLength) rows.push({ k: "Focal length", v: `${exif.FocalLength < 10 ? Number(exif.FocalLength.toFixed(1)) : Math.round(exif.FocalLength)} mm` });
    const taken = exif.DateTimeOriginal ?? exif.CreateDate;
    if (taken instanceof Date && !isNaN(+taken)) rows.push({ k: "Taken", v: taken.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) });
    if (exif.Software) rows.push({ k: "Software", v: exif.Software });
    if (typeof exif.latitude === "number" && typeof exif.longitude === "number") {
      const lat = exif.latitude.toFixed(5), lon = exif.longitude.toFixed(5);
      rows.push({ k: "Location", wide: true, v: <a href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`} target="_blank" rel="noreferrer noopener">{lat}, {lon} ↗</a> });
    }
  }

  const narrow = rows.filter(r => !r.wide), wide = rows.filter(r => r.wide);

  return (
    <article className="file">
      {image && (
        <a className="file-preview" href={inlineUrl} target="_blank" rel="noreferrer">
          <motion.img src={inlineUrl} alt={file.name} initial={{ opacity: 0, scale: 1.02 }} animate={dims ? { opacity: 1, scale: 1 } : {}} transition={{ duration: 0.5 }}
            onLoad={e => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
        </a>
      )}
      <div className="file-head">
        <span className="file-icon"><Icon type={file.type} name={file.name} /></span>
        <div style={{ minWidth: 0 }}>
          <div className="file-name" title={file.name}>{file.name}</div>
          <div className="file-sub">{formatFileSize(file.size)} · {ext(file.name)}{dims ? ` · ${dims.w}×${dims.h}` : ""}</div>
        </div>
        <a className="btn btn-primary btn-sm" href={fileUrl(code, file.index, token)} download={file.name}><Download size={15} />Download</a>
      </div>
      {image && (
        <>
          <button className="meta-toggle" onClick={() => setShowMeta(s => !s)} aria-expanded={showMeta}>
            <span>Image details</span>
            <motion.span animate={{ rotate: showMeta ? 180 : 0 }} style={{ display: "grid" }}><ChevronDown size={15} /></motion.span>
          </button>
          <AnimatePresence initial={false}>
            {showMeta && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: "spring", stiffness: 320, damping: 36 }} style={{ overflow: "hidden" }}>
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
    </article>
  );
}
