<div align="center">

<img src="public/logo.svg" width="72" height="72" alt="EaseShare logo" />

# EaseShare

**Share files that never touch a server.**

Drop your files, set a 4-digit PIN, send the link.<br />
They travel straight from your browser to theirs, encrypted. No uploads, no size limit, no account.

**[easeshare.netlify.app](https://easeshare.netlify.app)**

![EaseShare](docs/hero.png)

</div>

## Features

- **Peer-to-peer.** Files go directly from the sender's browser to the receiver's over WebRTC. They are never uploaded or stored anywhere.
- **Any size.** No upload limit, because there is no upload. Large files on Chrome and Edge stream straight to disk.
- **PIN-protected.** The PIN is checked in the sender's browser. Five wrong tries close the share for everyone.
- **A real share link.** `https://easeshare.netlify.app/r/ABC123`, with copy, native share and a QR code, plus a short code to type by hand.
- **Live sender panel.** See who connected, what they are receiving and how far along it is. Stop sharing at any time.
- **Instant previews.** The sender's browser makes small thumbnails, so the receiver sees pictures before any full file moves.
- **Image metadata.** Dimensions, megapixels, format, camera, lens, exposure, focal length, date taken and GPS location (with a map link).
- **Coverflow for big shares.** Five files or more show as a 3D coverflow (swipe, arrow keys); the front card morphs into a full view.
- **Location warning.** The sender is told before sharing if a photo carries GPS coordinates.
- **Several receivers.** Each one gets their own direct connection.

| Share | Receive |
| --- | --- |
| ![Share link with QR code and live receivers](docs/share.png) | ![Image preview with metadata](docs/receive.png) |

## How it works

1. **Drop your files.** They stay on your device.
2. **Set a PIN and a time.** Share for 10 minutes, an hour or a day, and keep the page open.
3. **Send the link.** The receiver opens it, types the PIN, previews and downloads, straight from your browser.

```
Sender's browser                                          Receiver's browser
     │  1. opens a room "K7QM2X"                                 │
     │ ──────► EaseShare mailbox (/api, Netlify Function) ◄───── │  2. opens /r/K7QM2X
     │         encrypted handshake only, deleted on read         │
     │ ◄─────── 3. Cloudflare STUN: "what is my public address?" ►│
     │                                                           │
     │ ◄════════ 4. direct WebRTC data channel (DTLS) ══════════►│
     │           PIN check · file list · thumbnails · files      │
```

- **Handshake.** The two browsers swap one WebRTC offer and one answer through a tiny mailbox on EaseShare's own Netlify site. Each message is encrypted in the browser (AES-GCM, key derived from the share code), deleted the moment it is read, and anything unread is swept after 10 minutes. No file data ever goes there.
- **Finding a path.** Cloudflare's public STUN server (`stun.cloudflare.com`) tells each browser its public address. It sees only that request.
- **Transfer.** One ordered data channel, encrypted end to end with DTLS. Files are read from disk 1 MB at a time and sent in messages of up to 256 KB (the largest both browsers accept). Sending pauses when 8 MB is queued and resumes below 2 MB, so memory stays flat on the sender's side.
- **Receiving.** Small files are assembled in memory. Files over 256 MB on Chrome and Edge are written straight to disk with the File System Access API, and "Download all" for large shares saves into a folder you pick.

### Limits

- **The sender's page has to stay open** until the receivers are done. EaseShare warns before you leave and keeps the screen awake.
- **There is no relay.** Some office, school and mobile networks block direct connections between devices. Then the transfer can't start and EaseShare says so; trying another network (or both on the same Wi-Fi) usually works.
- On Firefox and Safari, very large files are held in memory while they arrive, so they are limited by RAM.

## Quick start

Requires Node 20+ and pnpm.

```sh
git clone https://github.com/subhadeeproy3902/easeshare.git
cd easeshare
pnpm install
pnpm build
pnpm start            # http://localhost:8740
```

`pnpm start` runs the same handshake mailbox that Netlify runs, on this computer only. To share with devices on the same Wi-Fi without the internet:

```sh
pnpm start:lan        # then open http://<your-ip>:8740 on the other device
```

On a plain-http LAN address the browser has no Web Crypto, so the handshake messages are sent unencrypted to your own machine (the files themselves are still DTLS-encrypted).

### Development

```sh
pnpm start            # the mailbox on :8740 (handshake messages are kept in ./data/signal)
pnpm dev              # Vite with hot reload on :5173, proxies /api
```

## Deploy to Netlify

The repo deploys as is: `netlify.toml` builds the site, publishes `dist`, and deploys two functions.

| Function | What it does |
| --- | --- |
| `netlify/functions/api.mjs` | The handshake mailbox on `/api/*`, kept in a Netlify Blobs store named `easeshare-signal` |
| `netlify/functions/sweep.mjs` | Every 10 minutes: removes expired rooms and unread handshake messages |

Nothing to configure. A deploy can't hold files because the server never receives them.

## Security model

- Share codes: 6 characters from a 31-symbol alphabet (no look-alikes such as `0/O`, `1/I`).
- The PIN never leaves the receiver except over the encrypted direct connection, and only the sender's browser checks it. 5 wrong tries in total stop the share. File names and contents are sent only after the right PIN.
- Handshake messages are AES-GCM encrypted with a key derived from the share code (PBKDF2), read once, then deleted. The mailbox only stores ciphertext and the room's expiry.
- Only the sender can read the sender's mailbox (a secret key returned when the room opens); each receiver reads from a random 144-bit mailbox id.
- Files are encrypted in transit by WebRTC (DTLS) between the two browsers.
- Received files are offered as downloads; only common image types are previewed, and thumbnails are accepted only as JPEG data.
- Share pages send `X-Robots-Tag: noindex` so links never end up in search results.

## API (handshake mailbox)

| Method | Path | |
| --- | --- | --- |
| `POST` | `/api/rooms` | `{ minutes }` → `{ code, key, expiresAt }` (up to 1 day) |
| `GET` | `/api/rooms/:code` | `{ online, expiresAt }`, or 404 when closed |
| `POST` | `/api/rooms/:code/inbox/:to` | `{ data }`: an encrypted message (max 16 KB) for `host` or a receiver id |
| `GET` | `/api/rooms/:code/inbox/:to` | Reads and deletes the waiting messages (`host` needs the `x-room-key` header) |
| `DELETE` | `/api/rooms/:code` | Sender closes the room (`x-room-key`); `POST /api/rooms/:code/close` does the same from a closing tab |

## Tech

React 19, Vite, WebRTC, Web Crypto, [Motion](https://motion.dev), [lucide](https://lucide.dev), [exifr](https://github.com/MikeKovarik/exifr) for photo metadata, [qrcode](https://github.com/soldair/node-qrcode), DM Sans and DM Mono, Netlify Functions and [Netlify Blobs](https://docs.netlify.com/blobs/overview/) (handshake only).

- The architecture follows browser-to-browser tools such as ToffeeShare: a short handshake through a server, then a direct encrypted channel.
- The file dropzone is [uiarc's File Dropzone](https://uiarc.dev/components/file-dropzone), included unchanged in `src/components/arc/file-dropzone/`. Its motion tokens in `src/components/arc/lib/` are EaseShare's own.
- The coverflow follows the [Glassy Coverflow Carousel](https://21st.dev/@automateflows/components/glassy-coverflow-carousel) by automateflows on 21st.dev; opening a card is a shared-layout morph in the spirit of [uiarc Layout Morph](https://uiarc.dev/components/blocks/layout-morph) and [cult-ui Morph Surface](https://www.cult-ui.com/docs/components/morph-surface).
- The hero light is [Aceternity UI's Spotlight](https://ui.aceternity.com/components/spotlight-new) (`src/components/aceternity/`), tinted blue, with the sway done in CSS so it pauses off screen.

## License

[MIT](LICENSE) © Subhadeep Roy. The uiarc File Dropzone and Aceternity UI Spotlight components remain under their authors' terms.
