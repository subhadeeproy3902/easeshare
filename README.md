<div align="center">

<img src="public/logo.svg" width="72" height="72" alt="EaseShare logo" />

# EaseShare

**Send files directly, or let them expire.**

Two ways to share, one 4-digit PIN, one link.<br />
**Peer-to-peer:** straight from your browser to theirs, never uploaded, no size limit.<br />
**Third Party:** a link, kept on EaseShare's server, that works while you're offline and deletes itself when time is up. No account.

**[easeshare.netlify.app](https://easeshare.netlify.app)**

![EaseShare](docs/hero.png)

</div>

## Features

- **Two modes, one switch.** Pick **Peer-to-peer** or **Third Party** on the tabs at the top of the card; the **?** next to GitHub opens a short explainer of both. The last choice is remembered, and when receiving the tab shows which kind of share the code is.
- **Peer-to-peer.** Files go directly from the sender's browser to the receiver's over WebRTC. They are never uploaded or stored anywhere. No timer: the share lives while the sender's page is open.
- **Any size (peer-to-peer).** No upload limit, because there is no upload. Large files on Chrome and Edge stream straight to disk.
- **Third Party.** Files are uploaded to EaseShare's server (Netlify Blobs), so the sender can close the page. They are deleted when the timer ends (10 minutes to 7 days) or after 5 wrong PINs. Up to 100 MB per file, 250 MB and 10 files per share.
- **One kind of link.** `/r/CODE` works for both; the receiver's page finds out which kind of share it is.
- **PIN-protected.** The PIN is checked in the sender's browser. Five wrong tries close the share for everyone.
- **A real share link.** `https://easeshare.netlify.app/r/ABC123`, with copy, native share and a QR code, plus a short code to type by hand.
- **Live sender panel (peer-to-peer).** See who connected, what they are receiving and how far along it is. Stop sharing at any time.
- **Instant previews.** The sender's browser makes small thumbnails, so the receiver sees pictures before any full file moves.
- **Image metadata.** Dimensions, megapixels, format, camera, lens, exposure, focal length, date taken and GPS location (with a map link).
- **Coverflow for big shares.** Five files or more show as a 3D coverflow (swipe, arrow keys); the front card morphs into a full view.
- **Location warning.** The sender is told before sharing if a photo carries GPS coordinates.
- **Several receivers.** Each one gets their own direct connection, or downloads the upload.

| Share | Receive |
| --- | --- |
| ![Mode tabs on the card, and a Third Party link with QR code](docs/share.png) | ![Image preview with metadata](docs/receive.png) |

## How it works

1. **Pick a mode and drop your files.** Peer-to-peer keeps them on your device; Third Party sends them to EaseShare's server.
2. **Set a PIN.** Third Party shares also get a timer, from 10 minutes to 7 days.
3. **Send the link.** The receiver opens it, types the PIN, previews and downloads. Peer-to-peer: keep your page open until they're done.

### Peer-to-peer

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

### Third Party

Files are uploaded in 3 MB chunks to a Netlify Function and kept in a Netlify Blobs store (`easeshare`). The PIN is stored only as a scrypt hash. A share is deleted when its timer ends, after 5 wrong PINs, or when the sender presses "Delete now"; a sweep every 10 minutes removes anything left over.

### Limits

- **Peer-to-peer: the sender's page has to stay open** until the receivers are done. EaseShare warns before you leave and keeps the screen awake.
- **Peer-to-peer: there is no relay.** Some office, school and mobile networks block direct connections between devices. Then the transfer can't start and EaseShare says so; trying another network (or both on the same Wi-Fi) usually works.
- **Third Party:** 100 MB per file, 250 MB and 10 files per share.
- On Firefox and Safari, very large peer-to-peer files are held in memory while they arrive, so they are limited by RAM.

## Quick start

Requires Node 20+ and pnpm.

```sh
git clone https://github.com/subhadeeproy3902/easeshare.git
cd easeshare
pnpm install
pnpm build
pnpm start            # http://localhost:8740
```

`pnpm start` runs the same API that Netlify runs (handshake mailbox and uploads), on this computer only. Uploads are kept in `./data`. To share with devices on the same Wi-Fi without the internet:

```sh
pnpm start:lan        # then open http://<your-ip>:8740 on the other device
```

On a plain-http LAN address the browser has no Web Crypto, so the handshake messages are sent unencrypted to your own machine (the files themselves are still DTLS-encrypted).

### Development

```sh
pnpm start            # the API on :8740 (uploads in ./data, handshake messages in ./data/signal)
pnpm dev              # Vite with hot reload on :5173, proxies /api
```

## Deploy to Netlify

The repo deploys as is: `netlify.toml` builds the site, publishes `dist`, and deploys two functions.

| Function | What it does |
| --- | --- |
| `netlify/functions/api.mjs` | `/api/*`: uploads (Blobs store `easeshare`) and the handshake mailbox (store `easeshare-signal`) |
| `netlify/functions/sweep.mjs` | Every 10 minutes: deletes expired uploads, closed rooms and unread handshake messages |

Nothing to configure. Peer-to-peer files never reach the deploy; uploaded files stay only until they expire.

## Security model

- Share codes: 6 characters from a 31-symbol alphabet (no look-alikes such as `0/O`, `1/I`).
- Share codes are unique across both modes.
- Peer-to-peer: the PIN never leaves the receiver except over the encrypted direct connection, and only the sender's browser checks it. 5 wrong tries in total stop the share. File names and contents are sent only after the right PIN.
- Handshake messages are AES-GCM encrypted with a key derived from the share code (PBKDF2), read once, then deleted. The mailbox only stores ciphertext. A room closes when the sender stops, leaves, or its page is silent for 10 minutes.
- Third Party: the PIN is checked on the server against a scrypt hash; 5 wrong tries delete the share. File names are shown only after the right PIN, and downloads need a token from the unlock. Files are not end-to-end encrypted in this mode (HTTPS in transit, Netlify's storage at rest).
- Only the sender can read the sender's mailbox (a secret key returned when the room opens); each receiver reads from a random 144-bit mailbox id.
- Files are encrypted in transit by WebRTC (DTLS) between the two browsers.
- Received files are offered as downloads; only common image types are previewed, and thumbnails are accepted only as JPEG data.
- Share pages send `X-Robots-Tag: noindex` so links never end up in search results.

## API

### Handshake mailbox (peer-to-peer)

| Method | Path | |
| --- | --- | --- |
| `POST` | `/api/rooms` | → `{ code, key }`. No timer: the room stays while the sender polls, and closes 10 minutes after it stops |
| `GET` | `/api/rooms/:code` | `{ online }`, or 404 when closed |
| `POST` | `/api/rooms/:code/inbox/:to` | `{ data }`: an encrypted message (max 16 KB) for `host` or a receiver id |
| `GET` | `/api/rooms/:code/inbox/:to` | Reads and deletes the waiting messages (`host` needs the `x-room-key` header) |
| `DELETE` | `/api/rooms/:code` | Sender closes the room (`x-room-key`); `POST /api/rooms/:code/close` does the same from a closing tab |


### Uploads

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

React 19, Vite, WebRTC, Web Crypto, [Motion](https://motion.dev), [lucide](https://lucide.dev), [exifr](https://github.com/MikeKovarik/exifr) for photo metadata, [qrcode](https://github.com/soldair/node-qrcode), DM Sans and DM Mono, Netlify Functions and [Netlify Blobs](https://docs.netlify.com/blobs/overview/) (uploads and the handshake).

- The mode switch follows [remvze's Tab Bar](https://remvze.com/ui/tab-bar/).
- The peer-to-peer architecture follows browser-to-browser tools such as ToffeeShare: a short handshake through a server, then a direct encrypted channel.
- The file dropzone is [uiarc's File Dropzone](https://uiarc.dev/components/file-dropzone), included unchanged in `src/components/arc/file-dropzone/`. Its motion tokens in `src/components/arc/lib/` are EaseShare's own.
- The coverflow follows the [Glassy Coverflow Carousel](https://21st.dev/@automateflows/components/glassy-coverflow-carousel) by automateflows on 21st.dev; opening a card is a shared-layout morph in the spirit of [uiarc Layout Morph](https://uiarc.dev/components/blocks/layout-morph) and [cult-ui Morph Surface](https://www.cult-ui.com/docs/components/morph-surface).
- The hero light is [Aceternity UI's Spotlight](https://ui.aceternity.com/components/spotlight-new) (`src/components/aceternity/`), tinted blue, with the sway done in CSS so it pauses off screen.

## License

[MIT](LICENSE) © Subhadeep Roy. The uiarc File Dropzone and Aceternity UI Spotlight components remain under their authors' terms.
