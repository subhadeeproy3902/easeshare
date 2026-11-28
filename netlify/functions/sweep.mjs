// Deletes expired shares every 15 minutes. Expired shares are also refused (and removed) on access.
import { getStore } from "@netlify/blobs";
import { createApi } from "../../lib/core.mjs";

export default async () => {
  const removed = await createApi(getStore({ name: "easeshare", consistency: "strong" })).sweep();
  console.log(`sweep: removed ${removed} expired share(s)`);
};

export const config = { schedule: "*/15 * * * *" };
