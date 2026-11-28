import { getStore } from "@netlify/blobs";
import { createApi } from "../../lib/core.mjs";

let api;

export default async (req, context) => {
  api ??= createApi(getStore({ name: "easeshare", consistency: "strong" }));
  return api.handle(req, { ip: context.ip });
};

export const config = { path: "/api/*" };
