// Every 10 minutes: deletes expired upload shares, peer-to-peer rooms whose sender went quiet,
// and handshake messages nobody read. Expired uploads are also refused (and removed) on access.
import { getStore } from "@netlify/blobs";
import { createEaseShare } from "../../lib/easeshare.mjs";

export default async () => {
  const removed = await createEaseShare({
    drops: getStore({ name: "easeshare", consistency: "strong" }),
    rooms: getStore({ name: "easeshare-signal", consistency: "strong" }),
  }).sweep();
  console.log(`sweep: ${removed.uploads} upload share(s), ${removed.handshakes} handshake entries`);
};

export const config = { schedule: "*/10 * * * *" };
