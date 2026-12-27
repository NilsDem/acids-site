// Sends a built file to the browser; shared by the two local servers.

import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".gif": "image/gif",
  ".mp4": "video/mp4", ".otf": "font/otf", ".ttf": "font/ttf", ".wasm": "application/wasm", ".json": "application/json",
};

export const fail = (status, message) => Object.assign(new Error(message), { status });

export async function sendFile(request, response, dir, pathname, extraHeaders = {}) {
  let path = join(dir, decodeURIComponent(pathname));
  if (path !== dir && !path.startsWith(dir + sep)) throw fail(404, "Not found");
  let info = await stat(path).catch(() => { throw fail(404, "Not found"); });
  if (info.isDirectory()) {
    if (!pathname.endsWith("/")) {
      response.writeHead(302, { location: `${new URL(request.url, "http://localhost").pathname.replace(/^\/+/, "/")}/` });
      response.end();
      return;
    }
    path = join(path, "index.html");
    info = await stat(path).catch(() => { throw fail(404, "Not found"); });
  }
  const headers = { "content-type": TYPES[extname(path)] || "application/octet-stream", "cache-control": "no-cache", "accept-ranges": "bytes", ...extraHeaders };
  // Videos are read in parts.
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || "") || [];
  const start = Number(from || 0);
  const end = Math.min(to ? Number(to) : Infinity, info.size - 1);
  if (from && start <= end) response.writeHead(206, { ...headers, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${info.size}` });
  else response.writeHead(200, { ...headers, "content-length": info.size });
  if (request.method === "HEAD" || !info.size) response.end();
  else createReadStream(path, from && start <= end ? { start, end } : {}).on("error", () => response.destroy()).pipe(response);
}
