// Every 10 minutes: removes expired rooms and handshake messages nobody read.
// It also empties the "easeshare" store that held uploaded files before EaseShare went peer-to-peer.
import { getStore } from "@netlify/blobs";
import { createSignal } from "../../lib/signal.mjs";

export default async () => {
  const removed = await createSignal(getStore({ name: "easeshare-signal", consistency: "strong" })).sweep();
  const old = getStore({ name: "easeshare", consistency: "strong" });
  const { blobs } = await old.list();
  for (let i = 0; i < blobs.length; i += 20) await Promise.all(blobs.slice(i, i + 20).map(b => old.delete(b.key)));
  console.log(`sweep: removed ${removed} signaling entries, ${blobs.length} old stored-file entries`);
};

export const config = { schedule: "*/10 * * * *" };
