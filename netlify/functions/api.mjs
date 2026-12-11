// The whole API on /api/*: upload shares (files kept until their timer ends) and the
// peer-to-peer handshake mailbox (encrypted connection setup only, never files).
import { getStore } from "@netlify/blobs";
import { createEaseShare } from "../../lib/easeshare.mjs";

let app;
export default async (req, context) => {
  app ??= createEaseShare({
    drops: getStore({ name: "easeshare", consistency: "strong" }),
    rooms: getStore({ name: "easeshare-signal", consistency: "strong" }),
  });
  return app.handle(req, { ip: context.ip });
};

export const config = { path: "/api/*" };
