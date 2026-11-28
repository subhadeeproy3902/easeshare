// A filesystem store with the same surface as Netlify Blobs, for running EaseShare locally.
import fs from "node:fs/promises";
import path from "node:path";

export function fsStore(root) {
  const file = key => {
    const target = path.resolve(root, key);
    if (!target.startsWith(path.resolve(root) + path.sep)) throw new Error("Bad key");
    return target;
  };
  async function walk(dir, out) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, out); else out.push(path.relative(root, full).split(path.sep).join("/"));
    }
    return out;
  }
  return {
    async get(key, { type } = {}) {
      try {
        const buf = await fs.readFile(file(key));
        if (type === "json") return JSON.parse(buf.toString("utf8"));
        if (type === "arrayBuffer") return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        return buf.toString("utf8");
      } catch { return null; }
    },
    async set(key, data) {
      await fs.mkdir(path.dirname(file(key)), { recursive: true });
      await fs.writeFile(file(key), Buffer.from(data));
    },
    async setJSON(key, value) {
      await fs.mkdir(path.dirname(file(key)), { recursive: true });
      await fs.writeFile(file(key), JSON.stringify(value));
    },
    async delete(key) {
      await fs.rm(file(key), { force: true });
      // tidy empty folders up to the root
      let dir = path.dirname(file(key));
      while (dir.startsWith(path.resolve(root) + path.sep)) {
        try { await fs.rmdir(dir); } catch { break; }
        dir = path.dirname(dir);
      }
    },
    async list({ prefix = "" } = {}) {
      const base = prefix.includes("/") ? prefix.slice(0, prefix.lastIndexOf("/")) : "";
      const keys = await walk(base ? path.join(root, base) : root, []);
      return { blobs: keys.filter(k => k.startsWith(prefix)).map(key => ({ key })) };
    },
  };
}
