// Local preview (npm run dev): serves dist/, rebuilds when content changes, and
// lets the editor read and write the files in content/. Never part of the published site.

import { createReadStream, watch } from "node:fs";
import { access, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { extname, join, sep } from "node:path";

const PORT = Number(process.env.PORT || 4173);

const TYPES = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".gif": "image/gif",
  ".mp4": "video/mp4", ".otf": "font/otf", ".ttf": "font/ttf",
};
const IMAGE_TYPES = { "image/jpeg": "jpg", "image/png": "png", "image/svg+xml": "svg", "image/gif": "gif" };

// What the editor shows for each section, in order.
const FIELDS = {
  works: ["title", "composer", "date", "place", "location", "summary", "body", "images", "videos", "links", "draft"],
  tech: ["title", "type", "logo", "summary", "body", "images", "videos", "links", "position", "draft"],
  research: ["title", "category", "composer", "date", "place", "location", "summary", "body", "videos", "links", "draft"],
  resources: ["title", "category", "date", "summary", "body", "videos", "links", "draft"],
  news: ["title", "date", "place", "location", "summary", "body", "images", "videos", "links", "draft"],
  team: ["title", "role", "body", "links", "position", "draft"],
};
const TEXTS = ["title", "composer", "date", "place", "location", "type", "category", "role", "summary"];

const fail = (status, message) => Object.assign(new Error(message), { status });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hash = (source) => createHash("sha1").update(source).digest("hex");
const exists = (path) => access(path).then(() => true, () => false);
const slugify = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60).replace(/-$/, "");

export async function serve({ root, contentDir, distDir, sections, build, parseFrontmatter, parseScalar, isVideo }) {
  // One build at a time; pages wait for it.
  let building = Promise.resolve();
  const rebuild = () => {
    const next = building.catch(() => {}).then(build);
    building = next.catch(() => {});
    return next;
  };

  /* ---------- Frontmatter: only the changed fields are rewritten ---------- */

  function scalar(value) {
    const text = String(value).replace(/\s+/g, " ").trim();
    return parseScalar(text) === text ? text : `"${text}"`;
  }

  function fieldLines(key, value) {
    if (value === true) return [`${key}: true`];
    if (Array.isArray(value)) return [`${key}:`, ...value.map((item) => (Array.isArray(item) ? `  ${item[0]}: ${scalar(item[1])}` : `  - ${scalar(item)}`))];
    return [`${key}: ${scalar(value)}`];
  }

  const isEmpty = (value) => !value || (typeof value === "object" && !Object.keys(value).length);

  function setFields(source, changes, body) {
    const end = source.startsWith("---") ? source.indexOf("\n---", 3) : -1;
    const head = end === -1 ? "" : source.slice(3, end).trim();
    let rest = end === -1 ? `\n\n${source}` : source.slice(end + 4);
    const blocks = [];
    for (const line of head ? head.split(/\r?\n/) : []) {
      const key = /^([^\s:][^:]*):/.exec(line)?.[1].trim();
      if (key || !blocks.length) blocks.push({ key, lines: [line] });
      else blocks.at(-1).lines.push(line);
    }
    for (const [key, value] of Object.entries(changes)) {
      const index = blocks.findIndex((block) => block.key === key);
      const block = isEmpty(value) ? [] : [{ key, lines: fieldLines(key, value) }];
      if (index === -1) blocks.push(...block);
      else blocks.splice(index, 1, ...block);
    }
    if (body !== undefined) rest = `\n\n${body.trim()}\n`;
    return `---\n${blocks.flatMap(({ lines }) => lines).join("\n")}\n---${rest}`;
  }

  /* ---------- Entries: file <-> form ---------- */

  const entryPath = (section, slug) => {
    if (!Object.hasOwn(FIELDS, section)) throw fail(400, "Unknown section.");
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw fail(400, "Unknown entry.");
    return join(contentDir, section, `${slug}.md`);
  };

  async function readOrder(section) {
    const source = await readFile(join(contentDir, "site.md"), "utf8");
    const order = parseFrontmatter(source)[0][`${section}_order`];
    return { source, order };
  }

  const writeOrder = (section, site, order) =>
    writeFile(join(contentDir, "site.md"), site.replace(new RegExp(`^${section}_order:.*$`, "m"), `${section}_order: [${order.join(", ")}]`));

  function toForm(section, source) {
    const [data, body] = parseFrontmatter(source);
    const files = Array.isArray(data.files) ? data.files : [];
    const links = Array.isArray(data.links) ? data.links.map((link) => (Array.isArray(link) ? link : ["", link])) : [];
    const form = Object.fromEntries(TEXTS.map((key) => [key, [data[key] ?? ""].flat().join(", ")]));
    const groups = Object.keys(sections[section].groups || {});
    if (groups.length && !groups.includes(form.category)) form.category = sections[section].fallback;
    return {
      ...form,
      body,
      draft: data.draft === true,
      logo: data.logo ? { path: data.logo } : null,
      images: (Array.isArray(data.images) ? data.images : []).map((path) => ({ path })),
      videos: [data.media, ...files].filter((url) => url && isVideo(url)),
      links: [...links, ...[data.media, ...files].filter((url) => url && !isVideo(url)).map((url) => ["", url])]
        .map(([label, url]) => ({ label, url: url || "" })),
    };
  }

  async function readEntry(section, slug) {
    const groups = Object.entries(sections[section]?.groups || {}).filter(([id]) => id !== "social");
    const source = slug ? await readFile(entryPath(section, slug), "utf8").catch(() => { throw fail(404, "This entry has no file."); }) : "";
    if (!slug) entryPath(section, "new"); // checks the section
    const values = toForm(section, source);
    if (!slug) values.draft = true;
    let count = 0;
    if (FIELDS[section].includes("position")) {
      const { order = [] } = await readOrder(section);
      count = order.length + (order.includes(slug) ? 0 : 1);
      values.position = order.includes(slug) ? order.indexOf(slug) + 1 : count;
    }
    return { section, slug, base: slug ? hash(source) : null, fields: FIELDS[section], groups, count, values };
  }

  function checkDate(value) {
    if (!value) return "";
    const valid = value.split(" to ").every((part) => {
      const [, year, month = "01", day = "01"] = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(part) || [];
      const date = new Date(`${year}-${month}-${day}T00:00:00Z`);
      return year && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === `${year}-${month}-${day}`;
    });
    if (!valid) throw fail(400, "Write dates as 2026, 2026-03 or 2026-03-25.");
    return value;
  }

  // Accepts a whole embed code (<iframe src="…">) in place of the address.
  function videoAddress(value) {
    const text = String(value).trim();
    return /<iframe\b[^>]*?\ssrc=["']([^"']+)/i.exec(text)?.[1].replace(/&amp;/g, "&").replace(/^\/\//, "https://") || text;
  }

  function checkUrl(value) {
    const url = String(value).trim();
    if (/^https?:\/\/\S+$|^\/\S+$|^mailto:\S+$/i.test(url)) return url;
    if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(url)) return `https://${url}`;
    throw fail(400, `"${url}" is not a web address.`);
  }

  function checkLinks(links) {
    const named = [];
    const plain = [];
    for (const { label, url } of links) {
      const name = String(label).trim().replace(/\s+/g, " ");
      if (!name && !String(url).trim()) continue;
      const address = checkUrl(url);
      if (!name) {
        plain.push(address);
        continue;
      }
      if (/:|^-/.test(name)) throw fail(400, `The link name "${name}" can't contain ":" or start with "-".`);
      named.push([name, address]);
    }
    return { named, plain };
  }

  // Keeps images already in place, and prepares new ones to be written.
  function checkImage(item, section, slug, uploads) {
    if (item.path) {
      if (!/^\/assets\/[\w./-]+$/.test(item.path) || item.path.includes("..")) throw fail(400, "Unknown image.");
      return item.path;
    }
    const [, mime, data] = /^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(item.data || "") || [];
    if (!IMAGE_TYPES[mime]) throw fail(400, `${item.name || "This file"} is not an image the site can show.`);
    const bytes = Buffer.from(data, "base64");
    const name = slugify(String(item.name || "").replace(/\.\w+$/, "")) || "image";
    const path = `/assets/entries/${section}/${slug}/${name}-${createHash("sha1").update(bytes).digest("hex").slice(0, 6)}.${IMAGE_TYPES[mime]}`;
    uploads.push({ path, bytes });
    return path;
  }

  async function saveEntry({ section, slug, base, force, values }) {
    const isNew = !slug;
    const title = String(values.title || "").trim();
    if (!title) throw fail(400, "Give it a title first.");
    if (isNew) {
      const wanted = slugify(title) || "entry";
      slug = wanted;
      for (let n = 2; await exists(entryPath(section, slug)); n += 1) slug = `${wanted}-${n}`;
    }
    const path = entryPath(section, slug);
    const source = isNew ? "" : await readFile(path, "utf8");
    if (!isNew && !force && hash(source) !== base) throw fail(409, "This file was changed outside the editor.");

    const before = toForm(section, source);
    const [data] = parseFrontmatter(source);
    const fields = FIELDS[section];
    const changes = {};
    const uploads = [];

    for (const key of TEXTS.filter((name) => fields.includes(name))) {
      const value = String(values[key] ?? "").replace(/\s+/g, " ").trim();
      if (value !== before[key] || (isNew && value)) changes[key] = key === "date" ? checkDate(value) : value;
    }
    if (fields.includes("videos") || fields.includes("links")) {
      const videos = (fields.includes("videos") ? values.videos : before.videos).map(videoAddress).filter(Boolean).map(checkUrl);
      const wrong = videos.find((url) => !isVideo(url));
      if (wrong) throw fail(400, `${wrong} is not a YouTube, Vimeo or .mp4 video. Add it under Links instead.`);
      const links = values.links.filter(({ label, url }) => label.trim() || url.trim());
      if (!same(videos, before.videos) || !same(links, before.links.filter(({ url }) => url))) {
        const { named, plain } = checkLinks(links);
        const media = data.media && videos.length ? videos[0] : undefined;
        const next = { media, files: [...(media ? videos.slice(1) : videos), ...plain], links: named };
        for (const [key, value] of Object.entries(next)) {
          if (!same(value, data[key]) && !(isEmpty(value) && isEmpty(data[key]))) changes[key] = value;
        }
      }
    }
    if (fields.includes("logo")) {
      const logo = values.logo ? checkImage(values.logo, section, slug, uploads) : "";
      if (logo !== (data.logo || "")) changes.logo = logo;
    }
    if (fields.includes("images")) {
      const images = values.images.map((item) => checkImage(item, section, slug, uploads));
      if (!same(images, data.images || [])) changes.images = images;
    }
    if (Boolean(values.draft) !== before.draft) changes.draft = Boolean(values.draft);
    const body = String(values.body ?? "").replace(/\r\n/g, "\n").trim();

    for (const { path: imagePath, bytes } of uploads) {
      await mkdir(join(root, "assets/entries", section, slug), { recursive: true });
      await writeFile(join(root, imagePath), bytes);
    }
    if (Object.keys(changes).length || body !== before.body) {
      await writeFile(path, setFields(source, changes, isNew || body !== before.body ? body : undefined), isNew ? { flag: "wx" } : {});
    }
    if (fields.includes("position")) {
      const { source: site, order = [] } = await readOrder(section);
      const next = order.filter((item) => item !== slug);
      next.splice(Math.max(0, Number(values.position) - 1), 0, slug);
      if (!same(next, order)) {
        await writeOrder(section, site, next);
      }
    }
    await rebuild();
    return readEntry(section, slug);
  }

  async function deleteEntry({ section, slug, base, force }) {
    const path = entryPath(section, String(slug));
    const source = await readFile(path, "utf8").catch(() => { throw fail(404, "This entry has no file."); });
    if (!force && hash(source) !== base) throw fail(409, "This file was changed outside the editor.");
    await unlink(path);
    if (FIELDS[section].includes("position")) {
      const { source: site, order = [] } = await readOrder(section);
      if (order.includes(slug)) await writeOrder(section, site, order.filter((item) => item !== slug));
    }
    await rebuild();
    return { deleted: true };
  }

  /* ---------- Server ---------- */

  async function readBody(request, limit, message) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > limit) throw fail(413, message);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  // Stores a video at once and answers with its path; the entry itself is saved separately.
  async function saveVideo(request, params) {
    const section = params.get("section");
    entryPath(section, "new"); // checks the section
    const bytes = await readBody(request, 50e6, "This video is over 50 MB. Shrink it first, or put it on YouTube or Vimeo.");
    if (bytes.toString("latin1", 4, 8) !== "ftyp") throw fail(400, "This is not an .mp4 video.");
    const name = slugify(String(params.get("name")).replace(/\.\w+$/, "")) || "video";
    const path = `/assets/entries/${section}/videos/${name}-${createHash("sha1").update(bytes).digest("hex").slice(0, 6)}.mp4`;
    await mkdir(join(root, "assets/entries", section, "videos"), { recursive: true });
    await writeFile(join(root, path), bytes);
    return { path };
  }

  async function api(request, response, url) {
    let result;
    const sameSite = request.headers.origin === `http://${request.headers.host}`;
    if (url.pathname === "/api/video" && request.method === "POST" && request.headers["content-type"] === "video/mp4" && sameSite) {
      result = await saveVideo(request, url.searchParams);
    } else if (url.pathname !== "/api/entry") {
      throw fail(404, "Not found");
    } else if (request.method === "GET") {
      result = await readEntry(url.searchParams.get("section"), url.searchParams.get("slug") || null);
    } else if (["POST", "DELETE"].includes(request.method) && request.headers["content-type"] === "application/json" && sameSite) {
      const body = JSON.parse(await readBody(request, 80e6, "These images are too big to save together."));
      result = await (request.method === "DELETE" ? deleteEntry : saveEntry)(body);
    } else {
      throw fail(403, "Not allowed.");
    }
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify(result));
  }

  async function file(request, response, url) {
    await building;
    let path = join(distDir, decodeURIComponent(url.pathname));
    if (path !== distDir && !path.startsWith(distDir + sep)) throw fail(404, "Not found");
    let info = await stat(path).catch(() => { throw fail(404, "Not found"); });
    if (info.isDirectory()) {
      if (!url.pathname.endsWith("/")) {
        response.writeHead(302, { location: `${url.pathname.replace(/^\/+/, "/")}/` });
        response.end();
        return;
      }
      path = join(path, "index.html");
      info = await stat(path).catch(() => { throw fail(404, "Not found"); });
    }
    const headers = { "content-type": TYPES[extname(path)] || "application/octet-stream", "cache-control": "no-cache", "accept-ranges": "bytes" };
    // Videos are read in parts.
    const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || "") || [];
    const start = Number(from || 0);
    const end = Math.min(to ? Number(to) : Infinity, info.size - 1);
    if (from && start <= end) response.writeHead(206, { ...headers, "content-length": end - start + 1, "content-range": `bytes ${start}-${end}/${info.size}` });
    else response.writeHead(200, { ...headers, "content-length": info.size });
    if (request.method === "HEAD" || !info.size) response.end();
    else createReadStream(path, from && start <= end ? { start, end } : {}).on("error", () => response.destroy()).pipe(response);
  }

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    try {
      // Only this computer, and only pages served from here.
      if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(request.headers.host)) throw fail(403, "Not allowed.");
      await (url.pathname.startsWith("/api/") ? api : file)(request, response, url);
    } catch (error) {
      if (!error.status) console.error(error);
      if (response.headersSent) return response.destroy();
      response.writeHead(error.status || 500, { "content-type": "application/json", "cache-control": "no-store" });
      response.end(JSON.stringify({ error: error.status ? error.message : "Something went wrong. The terminal has the details." }));
    }
  });
  server.on("error", (error) => {
    console.error(error.code === "EADDRINUSE" ? `Port ${PORT} is already in use: is the site already running?` : error);
    process.exit(1);
  });

  await rebuild();
  let timer;
  watch(contentDir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => rebuild().catch(console.error), 100);
  });
  server.listen(PORT, "127.0.0.1", () => console.log(`Open http://localhost:${PORT}`));
}
