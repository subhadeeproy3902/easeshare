// The signaling mailbox on /api/*. It carries only encrypted WebRTC handshake messages, never files.
import { getStore } from "@netlify/blobs";
import { createSignal } from "../../lib/signal.mjs";

let signal;
export default async (req, context) => {
  signal ??= createSignal(getStore({ name: "easeshare-signal", consistency: "strong" }));
  return signal.handle(req, { ip: context.ip });
};

export const config = { path: "/api/*" };
