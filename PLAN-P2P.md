# Plan: EaseShare goes peer-to-peer

Branch: `feat/p2p`. `main` and easeshare.netlify.app stay as they are until this is approved and merged.

## Goal

Files go straight from the sender's browser to the receiver's browser over WebRTC, the way ToffeeShare works.
No file is ever uploaded or stored. **No third-party servers** apart from Cloudflare's public STUN address lookup.

**Status (28 Nov 2026): built and tested on this branch.** Decisions taken with the owner:
own handshake on EaseShare's Netlify site (not Trystero/Nostr), Cloudflare STUN, no TURN relay,
Netlify Blobs only for the encrypted handshake (deleted on read, swept after 10 minutes).

## How it works

```
Sender's browser                                          Receiver's browser
     │  1. opens a room "K7QM2X"                                 │
     │ ──────► EaseShare mailbox (/api, Netlify Function) ◄───── │  2. opens /r/K7QM2X
     │         encrypted offer/answer only, deleted on read      │
     │ ◄─────── 3. Cloudflare STUN: public address lookup ──────►│
     │ ◄════════ 4. direct WebRTC data channel (DTLS) ══════════►│
     │           PIN check · file list · thumbnails · files      │
```

- **Handshake (signaling):** `lib/signal.mjs`, served by `netlify/functions/api.mjs` (and `server.js` locally).
  A room per share code; one mailbox for the sender (needs the room key) and one per receiver (random id).
  The receiver posts one offer with all its candidates, the sender posts one answer (no trickle ICE: 2 messages per connection).
  Messages are AES-GCM encrypted in the browser with a PBKDF2 key from the code. The sender polls every 1 s while
  someone is connecting, every 2.5 s otherwise.
- **Finding a path:** `stun:stun.cloudflare.com:3478` only.
- **Transfer:** one ordered data channel opened by the receiver.
- **Encryption:** WebRTC's DTLS, end to end between the two browsers.

## What stays the same for users

- Drop files, pick a timer, set a 4-digit PIN, get a link `/r/CODE`, a 6-character code and a QR code.
- The receiver types the PIN, sees previews, metadata (EXIF, GPS) and the coverflow for 5+ files, and downloads.
- 5 wrong PINs close the share.

## What changes for users

| | Now | P2P |
|---|---|---|
| Sender's tab | Can be closed after sending | **Must stay open** until receivers are done (big notice + "leave page?" warning, screen kept awake) |
| Timer | 10 min to 7 days, then deleted | 10 min, 1 hour or 1 day; sharing stops at expiry or when the tab closes |
| Size limit | 100 MB per file, 250 MB per share | Effectively none (see "Memory") |
| Several receivers | Yes | Yes, each gets their own connection |
| Speed | Up to Netlify and back | Direct; on the same Wi-Fi it stays inside the network |

## Speed and memory

- Messages of the largest size both browsers accept (`pc.sctp.maxMessageSize`), capped at 256 KB, 64 KB if unknown.
  Read from disk in 1 MB blocks with one block read ahead. Measured Firefox→Firefox on one laptop:
  9.5 MB/s with 64 KB messages, 31.8 MB/s with 256 KB.
- Flow control: pause above 8 MB queued, resume below 2 MB (`bufferedAmountLowThreshold`).
  Fast without ever loading a whole file into memory on the sender's side.
- Receiver: small files are assembled in memory. Large files (over 256 MB) on Chrome/Edge stream straight to disk
  with the File System Access API (a "Save as" dialog appears first). Firefox and Safari keep them in memory,
  so very large files there are limited by RAM.
- Thumbnails (about 10 KB each) are made in the sender's browser and sent with the file list.
  The coverflow shows them at once; full images transfer only when opened or downloaded.

## Security

- PIN is checked in the sender's browser; 5 wrong tries in total close the share for everyone.
- Only people with the code can make a handshake the sender can decrypt.
- The mailbox stores only ciphertext and room expiry; messages are deleted when read.
- Files are never written to any server.

## Known limit (decided: no relay)

About 10–20% of networks (strict office, university or some mobile carriers) block direct connections.
Without a TURN relay those transfers fail, and the receiver is told to try another network.

## Files

| Change | File |
|---|---|
| New | `src/p2p.ts`: WebRTC, protocol, `Host` (sender) and `Guest` (receiver) |
| New | `lib/signal.mjs`: the handshake mailbox (replaces `lib/core.mjs`, the old file store) |
| Rewrite | `src/api.ts`: mailbox client + encryption; `src/SendPanel.tsx`; `src/ReceivePanel.tsx` |
| Update | `src/FileCard.tsx`, `src/FileCoverflow.tsx` (read from the peer, sender thumbnails) |
| Update | `netlify/functions/*`, `server.js`, `src/App.tsx` copy, `index.html` meta, `public/og.png`, `README.md` |
| Removed | `lib/core.mjs`, the `trystero` dependency |

## Protocol (JSON control messages + binary chunks on one ordered channel)

| Message | Direction | Meaning |
|---|---|---|
| `hello {role}` | both | sender or receiver |
| `info {count, size, expiresAt}` | S → R | shown before the PIN |
| `pin {pin}` | R → S | unlock attempt |
| `denied {left}` / `bye {reason}` | S → R | wrong PIN / share closed |
| `manifest {files, expiresAt}` | S → R | after the right PIN |
| `thumb {i, data}` | S → R | small preview |
| `get {i}` | R → S | request file `i` |
| `start {i, size}` … binary … `end {i}` | S → R | the file |

## Tested (local, two headless Firefox tabs)

| Test | Result |
|---|---|
| 1 photo | Byte-identical (SHA-256 match), preview and details shown |
| 8 mixed files (5 photos, PNG, text, 200 MB) | Coverflow with sender thumbnails at once; 200 MB byte-identical |
| Speed, 200 MB | 6.3 s (31.8 MB/s) Firefox→Firefox |
| Wrong PIN ×5 | 4, 3, 2, 1 tries left, then closed on both sides; room gone on the server |
| Stop sharing | Receiver told "The sender stopped sharing"; room deleted; files already received stay |
| Sender tab closes mid-transfer | Receiver: "The sender went offline", that download shows Retry |
| Sender navigates away | Beacon closes the room at once |

Still to do by hand: phone on the same Wi-Fi, phone on mobile data (real NAT), Chrome/Safari pairs, a >256 MB save on Chrome.

## Two modes (2026-12-11)

Upload mode from `main` is back beside peer-to-peer, chosen with a tab bar in the Send panel (a "?" opens an explainer).
`lib/easeshare.mjs` routes `/api/rooms*` to the mailbox (`lib/signal.mjs`, store `easeshare-signal`) and everything
else to the upload API (`lib/core.mjs`, store `easeshare`). Codes are unique across both. The receiver page peeks both
and picks the right flow, so links stay `/r/CODE`. Peer-to-peer has no timer any more: a room lives while the sender's
page polls and closes 10 minutes after it goes quiet. The `easeshare` store is in use again, so the sweep no longer
empties it.
