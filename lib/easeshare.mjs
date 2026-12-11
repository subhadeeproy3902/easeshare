// Both kinds of share behind one /api:
//   /api/rooms/...  peer-to-peer handshake mailbox (lib/signal.mjs), never sees a file
//   /api/...        upload shares (lib/core.mjs), files kept until their timer runs out
// They share one code space, so a code always means exactly one share.
import { createApi } from "./core.mjs";
import { createSignal } from "./signal.mjs";

export function createEaseShare({ drops, rooms }) {
  const signal = createSignal(rooms, { taken: async code => !!(await drops.get(`d/${code}/meta`, { type: "json" })) });
  const api = createApi(drops, { taken: async code => !!(await rooms.get(`r/${code}`, { type: "json" })) });
  return {
    handle(req, ctx) {
      const { pathname } = new URL(req.url);
      return (pathname === "/api/rooms" || pathname.startsWith("/api/rooms/") ? signal : api).handle(req, ctx);
    },
    async sweep() {
      return { uploads: await api.sweep(), handshakes: await signal.sweep() };
    },
  };
}
