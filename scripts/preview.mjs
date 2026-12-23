// npm run preview: shows dist/ exactly as published, at the same kind of address as GitHub Pages.

import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { sendFile } from "./files.mjs";

const PORT = Number(process.env.PORT || 4174);
const BASE = "/acids-site";
const dist = join(dirname(dirname(fileURLToPath(import.meta.url))), "dist");

createServer(async (request, response) => {
  const { pathname } = new URL(request.url, "http://localhost");
  try {
    if (pathname === "/" || pathname === BASE) {
      response.writeHead(302, { location: `${BASE}/` });
      response.end();
    } else if (pathname.startsWith(`${BASE}/`)) {
      await sendFile(request, response, dist, pathname.slice(BASE.length));
    } else {
      throw new Error("Outside the site");
    }
  } catch {
    if (response.headersSent) return response.destroy();
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not found");
  }
}).on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? `Port ${PORT} is already in use: is the preview already running?` : error);
  process.exit(1);
}).listen(PORT, "127.0.0.1", () => console.log(`Open http://localhost:${PORT}${BASE}/`));
