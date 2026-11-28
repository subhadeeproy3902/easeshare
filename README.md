<div align="center">

<img src="public/logo.svg" width="72" height="72" alt="EaseShare logo" />

# EaseShare

**Share files that expire on their own.**

Drop a file, set a timer and a 4-digit PIN, send the link.<br />
When time runs out, every byte is deleted. No accounts, no tracking.

![EaseShare](docs/hero.png)

</div>

## Features

- **Drag, drop, paste.** Files upload while you set the timer and PIN. Up to 20 files and 2 GB per share.
- **Self-destructing.** Pick 10 minutes, 1 hour, 1 day or 7 days. Expired shares are deleted from disk.
- **PIN-protected.** The PIN is stored only as a scrypt hash. Five wrong attempts destroy the share.
- **A real share link.** `https://your-host/r/ABC123`, with copy, native share and a QR code, plus a short code to type by hand.
- **Image previews with metadata.** The receiver sees dimensions, megapixels, format, camera, lens, exposure, focal length, date taken and GPS location (with a map link), then downloads with one click.
- **Location warning.** The sender is told before sharing if a photo carries GPS coordinates.
- **Delete any time.** The sender can delete a share early.
- **Tiny backend.** One Node file with no runtime dependencies (`server.js`).

| Share | Receive |
| --- | --- |
| ![Share link with QR code](docs/share.png) | ![Image preview with metadata](docs/receive.png) |

## How it works

1. **Drop your files.** They upload straight away into a private draft.
2. **Lock it with a PIN.** Choose how long it lives and set four digits.
3. **Share the link.** The receiver opens it, types the PIN, previews and downloads.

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
pnpm start            # API on :8740
pnpm dev              # Vite with hot reload on :5173, proxies /api
```

### Docker

```sh
docker build -t easeshare .
docker run -p 8740:8740 -v easeshare-data:/app/data easeshare
```

### Configuration

| Variable | Default | |
| --- | --- | --- |
| `PORT` | `8740` | HTTP port |
| `HOST` | `127.0.0.1` | `0.0.0.0` to listen on all networks |
| `EASESHARE_DATA` | `./data` | Where files and share metadata are stored |

Put it behind HTTPS (Caddy, nginx, Cloudflare Tunnel) before sharing with people outside your network.

## Security model

- Share codes: 6 characters from a 31-symbol alphabet (no look-alikes such as `0/O`, `1/I`).
- PINs: scrypt-hashed with a per-share salt and compared in constant time. 5 wrong tries delete the share, and each IP is limited to 30 attempts per 10 minutes.
- Downloads need an HMAC token that only the correct PIN returns. File names are never shown before the PIN.
- Files are served with `Content-Disposition: attachment`, `nosniff` and a sandboxing CSP. Only raster images are shown inline.
- Unsent drafts are removed after an hour. A sweep deletes expired shares every 30 seconds.

EaseShare does not encrypt files at rest. Run it on a machine you trust.

## API

| Method | Path | |
| --- | --- | --- |
| `POST` | `/api/drops` | Create a draft → `{ code, key }` |
| `PUT` | `/api/drops/:code/files?name=&type=` | Upload one file (raw body, `x-upload-key`) |
| `DELETE` | `/api/drops/:code/files/:i` | Remove a file from a draft |
| `POST` | `/api/drops/:code/seal` | `{ pin, minutes }` → makes the share live |
| `GET` | `/api/drops/:code` | File count, total size, expiry (no names) |
| `POST` | `/api/drops/:code/unlock` | `{ pin }` → files + download token |
| `GET` | `/api/drops/:code/files/:i?t=` | Download (`&inline=1` for image previews) |
| `DELETE` | `/api/drops/:code` | Sender deletes the share |

## Tech

React 19, Vite, [Motion](https://motion.dev), [lucide](https://lucide.dev), [exifr](https://github.com/MikeKovarik/exifr) for photo metadata, [qrcode](https://github.com/soldair/node-qrcode), and Inter. The file dropzone is [uiarc's File Dropzone](https://uiarc.dev/components/file-dropzone), included unchanged in `src/components/arc/file-dropzone/`. Its motion tokens in `src/components/arc/lib/` are EaseShare's own.

## License

[MIT](LICENSE) © Subhadeep Roy. The uiarc File Dropzone component remains under uiarc's terms.
