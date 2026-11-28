<div align="center">

<img src="public/logo.svg" width="72" height="72" alt="EaseShare logo" />

# EaseShare

**Share files that expire on their own.**

Drop a file, set a timer and a 4-digit PIN, send the link.<br />
When time runs out, every byte is deleted. No accounts, no tracking.

**[easeshare.netlify.app](https://easeshare.netlify.app)**

![EaseShare](docs/hero.png)

</div>

## Features

- **Drag, drop, paste.** Files upload while you set the timer and PIN. Up to 10 files, 100 MB each, 250 MB per share.
- **Self-destructing.** Pick 10 minutes, 1 hour, 1 day or 7 days. Expired shares are deleted from storage.
- **PIN-protected.** The PIN is stored only as a scrypt hash. Five wrong attempts delete the share.
- **A real share link.** `https://easeshare.netlify.app/r/ABC123`, with copy, native share and a QR code, plus a short code to type by hand.
- **Image previews with metadata.** The receiver sees dimensions, megapixels, format, camera, lens, exposure, focal length, date taken and GPS location (with a map link), then downloads with one click.
- **Coverflow for big shares.** Five files or more show as a 3D coverflow (swipe, arrow keys); the front card morphs into a full view with the preview, details and download.
- **Location warning.** The sender is told before sharing if a photo carries GPS coordinates.
- **Delete any time.** The sender can delete a share early.
- **Serverless.** Netlify Functions and Netlify Blobs in production; the same API runs locally on a small Node server.

| Share | Receive |
| --- | --- |
| ![Share link with QR code](docs/share.png) | ![Image preview with metadata](docs/receive.png) |

## How it works

1. **Drop your files.** They upload straight away into a private draft.
2. **Lock it with a PIN.** Choose how long it lives and set four digits.
3. **Share the link.** The receiver opens it, types the PIN, previews and downloads.

Files travel in 3 MB chunks, so large files fit within serverless request limits. The browser joins the chunks back together before saving.

## Quick start

Requires Node 20+ and pnpm.

```sh
git clone https://github.com/subhadeeproy3902/easeshare.git
cd easeshare
pnpm install
pnpm build
pnpm start            # http://localhost:8740
```

`pnpm start` listens on this computer only. To share with devices on the same Wi-Fi:

```sh
pnpm start:lan        # then open http://<your-ip>:8740 on the other device
```

### Development

```sh
pnpm start            # API on :8740 (files are kept in ./data)
pnpm dev              # Vite with hot reload on :5173, proxies /api
```

## Deploy to Netlify

The repo is ready to deploy as is: `netlify.toml` builds the site, publishes `dist`, and deploys two functions.

| Function | What it does |
| --- | --- |
| `netlify/functions/api.mjs` | The whole API on `/api/*`, storing files and metadata in a Netlify Blobs store named `easeshare` |
| `netlify/functions/sweep.mjs` | Runs every 15 minutes and deletes expired shares (they are also removed on first access after expiry) |

1. Import the repository in Netlify (or run `netlify deploy --prod`).
2. Optional: set `EASESHARE_SECRET` to a long random string. Without it, a secret is generated once and kept in the Blobs store.

### Configuration

| Variable | Default | |
| --- | --- | --- |
| `EASESHARE_SECRET` | generated | Signs download tokens |
| `EASESHARE_MAX_FILE_MB` | `100` | Largest single file |
| `EASESHARE_MAX_TOTAL_MB` | `250` | Largest share |
| `EASESHARE_MAX_FILES` | `10` | Files per share |
| `PORT` | `8740` | Local server only |
| `HOST` | `127.0.0.1` | Local server only; `0.0.0.0` to listen on all networks |
| `EASESHARE_DATA` | `./data` | Local server only: where files are stored |

## Security model

- Share codes: 6 characters from a 31-symbol alphabet (no look-alikes such as `0/O`, `1/I`).
- PINs: scrypt-hashed with a per-share salt and compared in constant time. 5 wrong tries delete the share, and each IP is limited to 30 attempts per 10 minutes (best effort).
- Downloads need an HMAC token that only the correct PIN returns. File names are never shown before the PIN.
- File bytes are always served as `application/octet-stream` with `nosniff`; previews are built in the browser from the downloaded bytes.
- Share pages send `X-Robots-Tag: noindex` so links never end up in search results.
- Unsent drafts are removed after an hour.

EaseShare does not encrypt files at rest. Files live in your Netlify Blobs store (or `./data` locally).

## API

Owner routes need the `x-upload-key` header returned when the draft is created.

| Method | Path | |
| --- | --- | --- |
| `GET` | `/api/config` | Size and count limits |
| `POST` | `/api/drops` | Create a draft → `{ code, key, ...limits }` |
| `POST` | `/api/drops/:code/files` | `{ name, type, size }` → `{ id, chunks, chunkSize }` |
| `PUT` | `/api/drops/:code/files/:id/chunks/:n` | Upload chunk `n` (raw body) |
| `POST` | `/api/drops/:code/files/:id/complete` | Mark a file as fully uploaded |
| `DELETE` | `/api/drops/:code/files/:id` | Remove a file from a draft |
| `POST` | `/api/drops/:code/seal` | `{ pin, minutes }` → makes the share live |
| `GET` | `/api/drops/:code` | File count, total size, expiry (no names) |
| `POST` | `/api/drops/:code/unlock` | `{ pin }` → files + download token |
| `GET` | `/api/drops/:code/files/:id/chunks/:n?t=` | Download chunk `n` |
| `DELETE` | `/api/drops/:code` | Sender deletes the share |

## Tech

React 19, Vite, [Motion](https://motion.dev), [lucide](https://lucide.dev), [exifr](https://github.com/MikeKovarik/exifr) for photo metadata, [qrcode](https://github.com/soldair/node-qrcode), DM Sans and DM Mono, Netlify Functions and [Netlify Blobs](https://docs.netlify.com/blobs/overview/).

- The file dropzone is [uiarc's File Dropzone](https://uiarc.dev/components/file-dropzone), included unchanged in `src/components/arc/file-dropzone/`. Its motion tokens in `src/components/arc/lib/` are EaseShare's own.
- The coverflow follows the [Glassy Coverflow Carousel](https://21st.dev/@automateflows/components/glassy-coverflow-carousel) by automateflows on 21st.dev; opening a card is a shared-layout morph in the spirit of [uiarc Layout Morph](https://uiarc.dev/components/blocks/layout-morph) and [cult-ui Morph Surface](https://www.cult-ui.com/docs/components/morph-surface).
- The hero light is [Aceternity UI's Spotlight](https://ui.aceternity.com/components/spotlight-new) (`src/components/aceternity/`), tinted blue, with the sway done in CSS so it pauses off screen.

## License

[MIT](LICENSE) © Subhadeep Roy. The uiarc File Dropzone and Aceternity UI Spotlight components remain under their authors' terms.
