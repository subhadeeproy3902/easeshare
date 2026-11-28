# Plan: EaseShare goes peer-to-peer

Branch: `feat/p2p`. `main` and easeshare.netlify.app stay as they are until this is approved and merged.

## Goal

Files go straight from the sender's browser to the receiver's browser over WebRTC, the way ToffeeShare works.
No server stores anything: no Netlify Functions, no Netlify Blobs, no S3. Netlify only hosts the static page.

## How it works

```
Sender's browser                                        Receiver's browser
     │  1. joins room "K7QM2X" (password = code)               │
     │ ───────► public Nostr relays (handshake only) ◄──────── │  2. opens /r/K7QM2X, joins the same room
     │          encrypted SDP offer/answer, no file data       │
     │                                                         │
     │ ◄═══════ 3. direct WebRTC connection (DTLS-encrypted) ══►│
     │          4. receiver sends PIN → sender's browser checks │
     │          5. file list + small thumbnails                 │
     │          6. receiver asks for a file → sender streams it │
```

- **Handshake (signaling):** [Trystero](https://github.com/dmotz/trystero) (MIT) over public Nostr relays.
  Offers are AES-GCM encrypted with a key derived from the room password, so relay operators can't read them.
  We run nothing.
- **Finding a path:** public STUN (Google, Cloudflare), Trystero's defaults.
- **Transfer:** our own WebRTC data channel on the peer connection Trystero opens (negotiated channel),
  so we control speed and memory ourselves.
- **Encryption:** WebRTC's DTLS, end to end between the two browsers.

## What stays the same for users

- Drop files, pick a timer, set a 4-digit PIN, get a link `/r/CODE`, a 6-character code and a QR code.
- The receiver types the PIN, sees previews, metadata (EXIF, GPS) and the coverflow for 5+ files, and downloads.
- 5 wrong PINs close the share.

## What changes for users

| | Now | P2P |
|---|---|---|
| Sender's tab | Can be closed after sending | **Must stay open** until receivers are done (big notice + "leave page?" warning, screen kept awake) |
| Timer | Files deleted at expiry | Sharing stops at expiry or when the tab closes |
| Size limit | 100 MB per file, 250 MB per share | Effectively none (see "Memory") |
| Several receivers | Yes | Yes, each gets their own connection |
| Speed | Up to Netlify and back | Direct; on the same Wi-Fi it stays inside the network |

## Speed and memory

- 64 KB messages (safe between Chrome, Firefox and Safari), read from disk in 1 MB blocks.
- Flow control: pause above 8 MB queued, resume below 2 MB (`bufferedAmountLowThreshold`).
  Fast without ever loading a whole file into memory on the sender's side.
- Receiver: small files are assembled in memory. Large files (over 256 MB) on Chrome/Edge stream straight to disk
  with the File System Access API (a "Save as" dialog appears first). Firefox and Safari keep them in memory,
  so very large files there are limited by RAM.
- Thumbnails (about 10 KB each) are made in the sender's browser and sent with the file list.
  The coverflow shows them at once; full images transfer only when opened or downloaded.

## Security

- PIN is checked in the sender's browser; 5 wrong tries in total close the share for everyone.
- Room password = the share code, so only people with the code can even start a handshake.
- Handshake signed and fingerprint-checked (Trystero verifies the DTLS certificate), so a relay can't sit in the middle.
- Nothing is written to any server, ever.

## Known limit (needs a decision)

About 10–20% of networks (strict office, university or some mobile carriers) block direct connections.
Without a TURN relay those transfers fail. Options:

1. **No relay (default in this plan):** pure P2P. On failure, show "couldn't connect directly, try another network".
2. **Add a TURN relay later:** for example the free tier of a hosted TURN service. Data stays encrypted, but it passes through the relay.

## Files

| Change | File |
|---|---|
| New | `src/p2p.ts`: room, data channel, protocol, sender and receiver |
| Rewrite | `src/SendPanel.tsx`: "Start sharing", live panel (receivers, progress, Stop sharing) |
| Rewrite | `src/ReceivePanel.tsx`: looks for the sender, PIN, file list or coverflow |
| Update | `src/FileCard.tsx`, `src/FileCoverflow.tsx`, `src/api.ts` → read from the peer instead of `/api` |
| Update | `src/App.tsx`: copy (no more "auto-deleted", "100 MB", "uploads") |
| Remove | `lib/`, `netlify/functions/`, `server.js`, `@netlify/blobs`, `/api` proxy in `vite.config.ts` |
| Update | `netlify.toml` (static only), `package.json` (`start` = `vite preview`), `README.md`, `index.html` meta, OG image chips |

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

## Testing before push

1. Two browsers on this laptop: 1 photo, 7 mixed files (coverflow), a 1 GB file (speed, memory, progress).
2. Wrong PIN ×5 → share closes on both sides.
3. Sender closes the tab mid-transfer → receiver sees "sender went offline".
4. Phone on the same Wi-Fi ↔ laptop, and phone on mobile data ↔ laptop (real NAT check).
5. Deploy preview: Netlify builds a preview for the branch, so the live site stays on `main`.

## Old data

Netlify Blobs still hold shares from the current version. They expire, but with the sweep function gone nothing
deletes them. Before merging, delete the `easeshare` Blobs store in the Netlify dashboard
(or keep the current version deployed until they have expired, at most 7 days).
