// What the file cards and the coverflow read from. Both kinds of share provide it:
// a peer-to-peer Guest (bytes come from the sender's browser) and an upload share (bytes come from /api).
export type ShareFile = { id: string; name: string; size: number; type: string; thumb?: string };

export interface FileSource {
  /** One transfer per file, shared by the preview, the metadata and Download. */
  load(file: ShareFile, onProgress?: (pct: number) => void): Promise<Blob>;
  /** A one-off download that is not kept in memory afterwards. */
  fetch(file: ShareFile, onProgress?: (pct: number) => void): Promise<Blob>;
  /** Streams straight to disk (peer-to-peer only; uploads are small enough for memory). */
  save?(file: ShareFile, writable: FileSystemWritableFileStream, onProgress?: (pct: number) => void): Promise<void>;
  cached(file: ShareFile): Promise<Blob> | undefined;
  cachedPreview(file: ShareFile): string | undefined;
  preview(file: ShareFile): Promise<string>;
}
