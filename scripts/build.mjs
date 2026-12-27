import { constants } from "node:fs";
import { cp, mkdir, readFile, readdir, rm, stat, writeFile, copyFile as copy } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const contentDir = join(root, "content");

const args = new Set(process.argv.slice(2));
// The local preview (npm run dev) adds the editor, the display options and the drafts.
const preview = args.has("--watch");
const distDir = join(root, preview ? ".dev" : "dist");
// Where the site lives on its domain: "/acids-site" on GitHub Pages, "" at the root.
const base = (process.argv.find((arg) => arg.startsWith("--base=")) || "").slice(7).replace(/\/$/, "");
// Added to the style and script links, so browsers never reuse an old copy.
const version = Date.now().toString(36);

// Copies instantly where the disk allows it, so that a rebuild stays quick.
const copyFile = (from, to) => copy(from, to, constants.COPYFILE_FICLONE);

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Addresses are written from the root ("/works/", "/assets/…") everywhere; this puts the base in front.
function withBase(html) {
  return html.replace(/(\s(?:href|src)=")\/(?!\/)/g, `$1${base}/`);
}

function linkAttrs(href = "") {
  return /^https?:\/\//i.test(String(href)) ? ' target="_blank" rel="noreferrer"' : "";
}

function inlineMarkdown(value = "") {
  return escapeHtml(value)
    .replace(/\*\*(.*?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.*?)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => `<a href="${href}"${linkAttrs(href)}>${label}</a>`);
}

function markdownToHtml(markdown = "") {
  const lines = markdown.trim().split(/\r?\n/);
  let html = "";
  let inList = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (inList) {
        html += "</ul>";
        inList = false;
      }
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    if (heading) {
      if (inList) {
        html += "</ul>";
        inList = false;
      }
      const level = heading[1].length + 1;
      html += `<h${level}>${inlineMarkdown(heading[2])}</h${level}>`;
      continue;
    }

    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      if (!inList) {
        html += "<ul>";
        inList = true;
      }
      html += `<li>${inlineMarkdown(bullet[1])}</li>`;
      continue;
    }

    if (inList) {
      html += "</ul>";
      inList = false;
    }
    html += `<p>${inlineMarkdown(line)}</p>`;
  }

  if (inList) html += "</ul>";
  return html;
}

function parseScalar(value) {
  const trimmed = value.trim();
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed === "{}") return {};
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return trimmed.replace(/^["']|["']$/g, "");
}

function parseFrontmatter(source) {
  if (!source.startsWith("---")) return [{}, source];
  const end = source.indexOf("\n---", 3);
  if (end === -1) return [{}, source];
  const yaml = source.slice(3, end).trim().split(/\r?\n/);
  const body = source.slice(end + 4).trim();
  const data = {};
  let currentKey = null;

  for (const line of yaml) {
    if (!line.trim()) continue;
    const nested = /^  ([^:]+):\s*(.*)$/.exec(line);
    const listItem = /^  -\s*(.+)$/.exec(line);
    const pair = /^([^:]+):\s*(.*)$/.exec(line);

    if (listItem && currentKey) {
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push(parseScalar(listItem[1]));
      continue;
    }

    if (nested && currentKey) {
      // Kept as [name, value] pairs, since a name can be used several times.
      if (!Array.isArray(data[currentKey])) data[currentKey] = [];
      data[currentKey].push([nested[1].trim(), parseScalar(nested[2])]);
      continue;
    }

    if (pair) {
      currentKey = pair[1].trim();
      const value = pair[2];
      data[currentKey] = value === "" ? undefined : parseScalar(value);
    }
  }

  return [data, body];
}

async function readEntries(section) {
  const dir = join(contentDir, section);
  const names = (await readdir(dir)).filter((name) => name.endsWith(".md"));
  const entries = [];

  for (const name of names) {
    const source = await readFile(join(dir, name), "utf8");
    const [data, body] = parseFrontmatter(source);
    if (data.draft && !preview) continue;
    const slug = name.replace(/\.md$/, "");
    entries.push({
      ...data,
      slug,
      section,
      body,
      url: `${section}/${slug}.html`,
    });
  }

  return entries.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
}

// Links under an entry, as [label, address]: the named ones, then any plain address in "files".
function entryLinks(entry) {
  const named = Array.isArray(entry.links) ? entry.links.map((link) => (Array.isArray(link) ? link : [link, link])) : [];
  const files = Array.isArray(entry.files) ? entry.files : [];
  return [...named, ...files.filter((href) => !isVideo(href)).map((href) => [href, href])].filter(([, href]) => href);
}

function linkList(links) {
  if (!links.length) return "";
  return `<div class="links-row">${links
    .map(([label, href]) => `<a href="${escapeHtml(href)}"${linkAttrs(href)}>${escapeHtml(label)}</a>`)
    .join("")}</div>`;
}

function isVideo(url) {
  return /\.mp4$/i.test(url) || Boolean(playerUrl(url));
}

function extractYouTubeId(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    if (host === "youtu.be") return parsed.pathname.split("/").filter(Boolean)[0] || "";
    if (host === "youtube.com" || host === "m.youtube.com") {
      if (parsed.pathname === "/watch") return parsed.searchParams.get("v") || "";
      if (parsed.pathname.startsWith("/embed/")) return parsed.pathname.split("/")[2] || "";
      if (parsed.pathname.startsWith("/shorts/")) return parsed.pathname.split("/")[2] || "";
    }
  } catch {
    return "";
  }
  return "";
}

// The address to embed for a YouTube or Vimeo link, or "" for anything else.
function playerUrl(url) {
  const youtubeId = extractYouTubeId(url);
  if (youtubeId) return `https://www.youtube.com/embed/${youtubeId}`;
  // vimeo.com/123, vimeo.com/123/key (unlisted), vimeo.com/channels/name/123, player.vimeo.com/video/123?h=key
  const [, id, key] = /^https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d+)(?:\/(\w+))?\/?(?:[?#]|$)/i.exec(url) || [];
  if (!id) return "";
  const hash = key || /[?&]h=(\w+)/.exec(url)?.[1];
  return `https://player.vimeo.com/video/${id}${hash ? `?h=${hash}` : ""}`;
}

function videoEmbed(url, title) {
  if (/\.mp4$/i.test(url)) return `<video controls preload="metadata" src="${escapeHtml(url)}"></video>`;
  return `<iframe src="${escapeHtml(playerUrl(url))}" title="${escapeHtml(title)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; fullscreen; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
}

// Full-width images, then videos ("media", "files" and, for works, addresses in the text).
function mediaBlock(entry) {
  const urls = [
    entry.media,
    ...(Array.isArray(entry.files) ? entry.files : []),
    ...(entry.section === "works" ? String(entry.body).match(/https?:\/\/[^\s)]+/g) || [] : []),
  ].filter((url) => url && isVideo(url));
  const videos = [...new Map(urls.map((url) => [playerUrl(url) || url, url])).values()];
  const images = Array.isArray(entry.images) ? entry.images : [];
  if (!images.length && !videos.length) return "";
  return `<div class="media">
        ${images.map((src) => `<img src="${escapeHtml(src)}" alt="${escapeHtml(entry.title)}">`).join("")}
        ${videos.map((url) => videoEmbed(url, entry.title)).join("")}
      </div>`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// "2026-03-25" -> "25 March 2026" (or "Mar 2026" when short), "A to B" -> "A – B".
function formatDate(value, { short = false } = {}) {
  if (!value) return "";
  const parts = String(value).split(/\s+to\s+/).map((part) => {
    const match = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(part.trim());
    if (!match) return { text: part.trim() };
    const [, year, month, day] = match;
    const dayMonth = [!short && day ? Number(day) : "", short ? MONTHS[Number(month) - 1].slice(0, 3) : MONTHS[Number(month) - 1]].filter(Boolean).join(" ");
    return { year, dayMonth, text: `${dayMonth} ${year}` };
  });
  const [from, to] = parts;
  if (!to || from.text === to.text) return from.text;
  return `${from.year && from.year === to.year ? from.dayMonth : from.text} – ${to.text}`;
}

function plainText(markdown = "") {
  return markdown
    .replace(/^#{1,3}\s+/gm, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*+/g, "")
    .trim();
}

// One sentence for the lists: the summary, a role, or the first sentence of the text.
function summaryOf(entry) {
  if (entry.summary || entry.role) return entry.summary || entry.role;
  const firstLine = plainText(entry.body).split(/\n/)[0] || "";
  return /^.*?[.!?](?=\s|$)/.exec(firstLine)?.[0] || firstLine;
}

// Only technologies show their type, as [tool] or [hardware].
function tag(entry) {
  if (entry.draft) return `<span class="tag">[draft]</span>`; // drafts only exist in the preview
  return entry.section === "tech" && entry.type ? `<span class="tag">[${escapeHtml(entry.type)}]</span>` : "";
}

function listItem(entry, selected) {
  let summary = summaryOf(entry);
  if (entry.section === "research") summary = entry.summary || entry.place; // where it was published, rather than the start of the abstract
  if (entry.section === "team") summary = ""; // just names
  const credit = entry.composer && [entry.composer, formatDate(entry.date, { short: true })].filter(Boolean).join(", ");
  return `<li${entry.draft ? ' class="draft"' : ""}>
        <h2><a class="entry" href="/${entry.url}"${selected ? ' aria-current="true"' : ""}>${escapeHtml(entry.title)}</a>${tag(entry) && `&nbsp;${tag(entry)}`}</h2>
        ${credit ? `<p class="credit">${escapeHtml(credit)}</p>` : ""}
        ${summary ? `<p class="summary">${escapeHtml(summary)}</p>` : ""}
      </li>`;
}

function facts(entry) {
  const place = [entry.place, entry.location].filter(Boolean).join(", ");
  const date = formatDate(entry.date);
  const rows = [
    ["who", entry.composer || entry.role],
    // Works have both on one line.
    ...(entry.section === "works" ? [["when", [date, place].filter(Boolean).join(", ")]] : [["when", date], ["where", place]]),
  ].filter(([, value]) => value);
  if (!rows.length) return "";
  return `<div class="facts">${rows.map(([name, value]) => `<p class="${name}">${escapeHtml(value)}</p>`).join("")}</div>`;
}

// Many texts open with a "# Title by ..." heading that repeats the page title.
function bodyWithoutTitle(entry) {
  const [first, ...rest] = entry.body.split(/\r?\n/);
  return /^#\s/.test(first) && first.toLowerCase().includes(entry.title.toLowerCase()) ? rest.join("\n") : entry.body;
}

// Justified text stretches badly around a written-out web address: keep those paragraphs left-aligned.
function proseHtml(entry) {
  return markdownToHtml(bodyWithoutTitle(entry)).replace(/<p>(.*?)<\/p>/gs, (paragraph, inner) =>
    /https?:\/\//.test(inner.replace(/<[^>]*>/g, "")) ? `<p class="ragged">${inner}</p>` : paragraph);
}

function detail(entry, section) {
  return `<article>
      <a class="back" href="/${section.id}/">← ${section.label}</a>
      <header>
        <h1 tabindex="-1">${escapeHtml(entry.title)}</h1>
        ${tag(entry)}
        ${entry.logo ? `<img class="logo" src="${escapeHtml(entry.logo)}" alt="">` : ""}
      </header>
      ${facts(entry)}
      <div class="prose">${proseHtml(entry)}</div>
      ${mediaBlock(entry)}
      ${linkList(entryLinks(entry))}
    </article>`;
}

function sectionPage(section, sections, site, entry) {
  const body = `<main class="split" data-section="${section.id}" data-selected="${entry ? "true" : "false"}">
    <nav class="list" aria-label="${section.label}">
      ${list(section, site, entry)}
    </nav>
    <section class="detail" id="detail">${entry ? detail(entry, section) : ""}</section>
  </main>`;
  return pageShell({
    title: `${entry ? entry.title : section.label} / ACIDS`,
    description: entry ? summaryOf(entry) : site.summary,
    body,
    sections,
    site,
    current: section.id,
  });
}

// Every possible section; "sections" in site.md picks the ones shown, in order.
// With groups, entries are listed under the heading of their "category" ("fallback" if they have none).
const SECTIONS = {
  news: { label: "News" },
  works: { label: "Works" },
  tech: { label: "Tech" },
  research: { label: "Research", groups: { paper: "Papers", thesis: "PhD thesis", conference: "Conferences" }, fallback: "paper" },
  resources: { label: "Resources", groups: { education: "Education", media: "Medias", social: "Socials" }, fallback: "education" },
  team: { label: "Team" },
};

function list(section, site, selected) {
  const items = (entries) => entries.map((item) => listItem(item, item === selected)).join("");
  if (!section.groups) return `<ul>${items(section.entries)}</ul>`;
  return Object.entries(section.groups).map(([id, label]) => {
    const content = id === "social"
      ? (site.links || []).filter(([, href]) => href).map(([name, href]) => `<li><h2><a class="outside" href="${escapeHtml(href)}"${linkAttrs(href)}>${escapeHtml(name)}</a></h2></li>`).join("")
      : items(section.entries.filter(({ category }) => (category in section.groups ? category : section.fallback) === id));
    return content && `<h2 class="group">${label}</h2>\n      <ul${id === "social" ? ' class="socials"' : ""}>${content}</ul>`;
  }).filter(Boolean).join("\n      ");
}

// The public site only has the RAVE tab once "rave_models" in site.md says where the models are online.
const hasRave = (site) => preview || Boolean(site.rave_models);

// Separation lines: one black, one grey, two grey, or two cut from the squares' own lines.
const LINES = ["black", "single", "double", "drawn"];

// "head" replaces the scripts of the normal pages.
function pageShell({ title, description, body, sections, site, current = "", head = "" }) {
  const menu = site.menu === "top" ? "top" : "side";
  const scroll = site.background_scroll === false ? "off" : "on";
  const line = LINES.includes(site.line) ? site.line : "single";
  const fade = Number(site.fade_ms ?? 150);
  const credit = site.artist_font === "mono" ? "mono" : "text";
  const lighten = Number(site.lighten_percent ?? 60);
  return `<!doctype html>
<html lang="en" data-menu="${menu}" data-scroll="${scroll}" data-line="${line}" data-fade="${fade}" data-lighten="${lighten}" data-credit="${credit}"${preview ? ' data-edit="off"' : ""}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description || "ACIDS")}" />
  <link rel="stylesheet" href="/styles.css?v=${version}">
  ${preview ? `<script>for (const key of ["menu", "scroll", "line", "fade", "lighten", "credit", "edit"]) document.documentElement.dataset[key] = localStorage.getItem(key) || document.documentElement.dataset[key];</script>` : ""}
  ${head || `<script src="/site.js?v=${version}" defer></script>`}
  ${preview && !head ? `<link rel="stylesheet" href="/editor.css?v=${version}">
  <script src="/editor.js?v=${version}" defer></script>` : ""}
</head>
<body>
  <header class="menu">
    <a class="brand" href="/"><img src="/assets/logo/acids-logo-transparent.png" alt="ACIDS"></a>
    <nav aria-label="Main navigation">
      ${sections.map(({ id, label }) => `<a href="/${id}/"${id === current ? ' aria-current="page"' : ""}>${label}</a>`).join("\n      ")}
      ${hasRave(site) ? `<a class="app-link" href="/rave/"${current === "rave" ? ' aria-current="page"' : ""}>RAVE</a>` : ""}
    </nav>
    ${preview && !head ? `<div class="menu-switch" role="group" aria-label="Preview options">
      <div><button type="button" data-set="menu" data-value="side">Side</button><button type="button" data-set="menu" data-value="top">Top</button></div>
      <div class="line-options">${LINES.map((line) => `<button type="button" data-set="line" data-value="${line}">${line}</button>`).join("")}</div>
      <div title="Font of the artist and date"><button type="button" data-set="credit" data-value="text">Text</button><button type="button" data-set="credit" data-value="mono">Mono</button></div>
      <div><button type="button" data-set="scroll" data-value="on" title="Background scrolls with the text">Scroll</button></div>
      <label>Fade <output></output><input type="range" data-slider="fade" data-unit=" ms" min="0" max="1000" step="10"></label>
      <label title="How much lighter the squares are">Light <output></output><input type="range" data-slider="lighten" data-unit="%" min="0" max="100" step="5"></label>
      <div class="edit-toggle"><button type="button">Edit</button></div>
    </div>` : ""}
  </header>
  ${body}
</body>
</html>`;
}

// The RAVE page: rave/app.html in the site's own shell. Always a full page load, never swapped in
// place, because its engine needs browser isolation (rave/sw.js) that the other pages can't have.
async function ravePage(sections, site) {
  const built = await stat(join(root, "rave/dist/rave.js")).then(() => true, () => false);
  if (!built && !preview) throw new Error('RAVE is not built: run "npm run rave".');
  const models = await raveModels();
  const app = (await readFile(join(root, "rave/app.html"), "utf8")).trim()
    .replace("{{models}}", models.map(({ id, name, file, size }) => `<option value="${escapeHtml(id)}"${file ? ` data-file="${file}" data-size="${size}"` : ""}>${escapeHtml(name)}</option>`).join("") || '<option value="">no models</option>');
  return pageShell({
    title: "RAVE / ACIDS",
    description: "Play with RAVE models in the browser.",
    body: built
      ? `<main class="rave" data-models="${escapeHtml(preview ? "/rave/models/" : `${site.rave_models.replace(/\/$/, "")}/`)}">
    ${app}
  </main>`
      : `<main class="rave-missing"><h1>RAVE</h1><p>The RAVE app isn't installed on this computer yet. Stop the site, run <code>npm run rave</code> once, then start it again.</p></main>`,
    head: `<link rel="stylesheet" href="/rave/style.css?v=${version}">
  ${built ? `<script src="/rave/isolate.js?v=${version}"></script>
  <script type="module" src="/rave/app/rave.js?v=${version}"></script>` : ""}`,
    sections,
    site,
    current: "rave",
  });
}

// Named in rave/models.json. The public site has their packed files, the preview reads the folders in
// rave/models/ and lists the other ones too.
async function raveModels() {
  const named = JSON.parse(await readFile(join(root, "rave/models.json"), "utf8"));
  if (!preview) return named.map(({ id, file, size }) => ({ id, name: id, file, size }));
  const found = (await readdir(join(root, "rave/models")).catch(() => [])).filter((name) => !name.startsWith("."));
  return [...named.filter(({ folder }) => found.includes(folder)).map(({ id, folder }) => ({ id: folder, name: id })), ...found.filter((id) => !named.some(({ folder }) => folder === id)).map((id) => ({ id, name: id }))];
}

async function buildRave(sections, site) {
  const dir = join(distDir, "rave");
  await mkdir(join(dir, "app"), { recursive: true });
  for (const file of ["style.css", "isolate.js", "sw.js"]) await copyFile(join(root, "rave", file), join(dir, file));
  await cp(join(root, "rave/dist"), join(dir, "app"), { recursive: true, mode: constants.COPYFILE_FICLONE }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  await writeFile(join(dir, "index.html"), withBase(await ravePage(sections, site)), "utf8");
}

async function copyAssets() {
  const logoSource = join(root, "assets/logo/acids-logo-transparent.png");
  try {
    await stat(logoSource);
    await mkdir(join(distDir, "assets/logo"), { recursive: true });
    await copyFile(logoSource, join(distDir, "assets/logo/acids-logo-transparent.png"));
  } catch {
    // Logo is optional for builds outside the ACIDS folder.
  }

  const fontsSource = join(root, "assets/fonts");
  try {
    const files = await readdir(fontsSource);
    await mkdir(join(distDir, "assets/fonts"), { recursive: true });
    for (const file of files) {
      await copyFile(join(fontsSource, file), join(distDir, "assets/fonts", file));
    }
  } catch {
    // Fonts are optional for builds outside the ACIDS folder.
  }

  const imagesSource = join(root, "assets/images");
  try {
    const files = await readdir(imagesSource);
    await mkdir(join(distDir, "assets/images"), { recursive: true });
    for (const file of files) {
      await copyFile(join(imagesSource, file), join(distDir, "assets/images", file));
    }
  } catch {
    // Images are optional for builds outside the ACIDS folder.
  }
}

// Only the images and local videos that a page shows.
async function copyEntryFiles(entries) {
  for (const path of new Set(entries.flatMap(({ logo, images, media, files }) => [logo, images, media, files].flat()).filter(Boolean))) {
    if (!path.startsWith("/assets/")) continue;
    try {
      await mkdir(dirname(join(distDir, path)), { recursive: true });
      await copyFile(join(root, path), join(distDir, path));
    } catch {
      console.warn(`File not found: ${path}`);
    }
  }
}

async function build() {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  const siteSource = await readFile(join(contentDir, "site.md"), "utf8");
  const [site, siteBody] = parseFrontmatter(siteSource);
  const sections = [];
  for (const id of site.sections) {
    const entries = await readEntries(id);
    // The team is sorted by last name (what follows the first space).
    const lastName = ({ title }) => title.slice(title.indexOf(" ") + 1);
    if (id === "team") entries.sort((a, b) => lastName(a).localeCompare(lastName(b), "fr"));
    // Tech follows the order given in site.md; anything not in it comes last.
    const order = site[`${id}_order`];
    const rank = ({ slug }) => (order.includes(slug) ? order.indexOf(slug) : order.length);
    if (order) entries.sort((a, b) => rank(a) - rank(b));
    sections.push({ id, ...SECTIONS[id], entries });
  }

  await copyAssets();
  await copyEntryFiles(sections.flatMap((section) => section.entries));
  if (preview) for (const file of ["editor.js", "editor.css"]) await copyFile(join(root, "scripts", file), join(distDir, file));
  await writeFile(join(distDir, "styles.css"), css, "utf8");
  await copyFile(join(root, "scripts/site.js"), join(distDir, "site.js"));

  if (hasRave(site)) await buildRave(sections, site);

  for (const section of sections) {
    await mkdir(join(distDir, section.id), { recursive: true });
    await writeFile(join(distDir, section.id, "index.html"), withBase(sectionPage(section, sections, site)), "utf8");
    for (const entry of section.entries) {
      await writeFile(join(distDir, entry.url), withBase(sectionPage(section, sections, site, entry)), "utf8");
    }
  }

  await writeFile(join(distDir, "index.html"), withBase(pageShell({
    title: "ACIDS",
    description: site.summary,
    body: `<main class="home">
    <article>
      <h1>${escapeHtml(site.tagline)}</h1>
      ${markdownToHtml(siteBody)}
    </article>
  </main>`,
    sections,
    site,
  })), "utf8");
}

const FONT_FACES = [
  ["Decalotype", "Decalotype-Light.otf", 300, "normal"],
  ["Decalotype", "Decalotype-LightItalic.otf", 300, "italic"],
  ["Decalotype", "Decalotype-Regular.otf", 400, "normal"],
  ["Decalotype", "Decalotype-Italic.otf", 400, "italic"],
  ["Decalotype", "Decalotype-Medium.otf", 500, "normal"],
  ["Decalotype", "Decalotype-MediumItalic.otf", 500, "italic"],
  ["Decalotype", "Decalotype-SemiBold.otf", 600, "normal"],
  ["Decalotype", "Decalotype-SemiBoldItalic.otf", 600, "italic"],
  ["Decalotype", "Decalotype-Bold.otf", 700, "normal"],
  ["Decalotype", "Decalotype-BoldItalic.otf", 700, "italic"],
  ["Decalotype", "Decalotype-ExtraBold.otf", 800, "normal"],
  ["Decalotype", "Decalotype-ExtraBoldItalic.otf", 800, "italic"],
  ["Decalotype", "Decalotype-Black.otf", 900, "normal"],
  ["Decalotype", "Decalotype-BlackItalic.otf", 900, "italic"],
  ["Oswald", "Oswald-Regular.ttf", 400, "normal"],
];

const fontFaceCss = FONT_FACES.map(([family, file, weight, style]) => {
  const format = file.endsWith(".otf") ? "opentype" : "truetype";
  return `@font-face {
  font-family: "${family}";
  src: url("assets/fonts/${file}") format("${format}");
  font-weight: ${weight};
  font-style: ${style};
  font-display: swap;
}`;
}).join("\n");

const css = `
${fontFaceCss}

:root {
  --ink: #050505;
  --muted: #515151;
  --paper: #ffffff;
  --soft: #f4f4f4;
  --rule: 1px solid var(--ink);
  --pad: 24px;
  --menu-width: 0px;
  --list-width: max(300px, (100vw - var(--menu-width)) * 5 / 13);
  /* Lines between menu, list and entry: up to two, 3px apart. */
  --edge: linear-gradient(#dedede, #dedede);
  --edge-v1: var(--edge); --edge-v2: var(--edge); --edge-h1: var(--edge); --edge-h2: var(--edge);
  --rule-v: var(--edge-v1) right 0 top / 1px auto repeat-y, var(--edge-v2) right 4px top / 1px auto repeat-y, var(--paper);
  --rule-h: var(--edge-h1) left bottom 0 / auto 1px repeat-x, var(--edge-h2) left bottom 4px / auto 1px repeat-x, var(--paper);
  --font-body: "Decalotype", "Avenir Next", "Inter", "Helvetica Neue", Arial, sans-serif;
  --font-display: "Oswald", "Avenir Next Condensed", "DIN Condensed", "Helvetica Neue", Arial, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}

[data-line="black"] { --edge: linear-gradient(var(--ink), var(--ink)); }
[data-line="black"], [data-line="single"] { --edge-v2: linear-gradient(transparent, transparent); --edge-h2: var(--edge-v2); }
/* Strips of the squares' own hand-drawn lines, cut out of the image by site.js */
[data-line="drawn"] {
  --edge-v1: var(--drawn-v1, var(--edge)); --edge-v2: var(--drawn-v2, var(--edge));
  --edge-h1: var(--drawn-h1, var(--edge)); --edge-h2: var(--drawn-h2, var(--edge));
}

* { box-sizing: border-box; }
body {
  margin: 0;
  height: 100vh;
  height: 100dvh;
  display: grid;
  overflow: hidden;
  color: var(--ink);
  background: var(--paper);
  font: 400 17px/1.45 var(--font-body);
}
h1, h2, h3, p, ul, dl, dd { margin: 0; }
h1, h2, h3 { font-family: var(--font-display); font-weight: 400; line-height: 1.12; }
a { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
a:focus-visible, button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }

/* Background squares, drawn by site.js behind the entry (or the home text).
   They start at the menu, so that a grid line falls on the list / entry
   edge; the 2px tuck that line under the separation line. */
.detail, .home { position: relative; isolation: isolate; overflow-y: auto; }
.squares { --shift: 0px; z-index: -1; height: var(--height); width: calc(100% - var(--shift)); margin-left: var(--shift); overflow: hidden; pointer-events: none; }
.detail .squares { --shift: calc(-1 * var(--list-width) - 2px); }
.home .squares { --shift: -2px; }
.squares canvas { position: absolute; top: 0; left: 0; }
[data-scroll="on"] .squares { position: absolute; top: 0; left: 0; }
[data-scroll="off"] .squares { position: sticky; top: 0; margin-bottom: calc(-1 * var(--height)); }

/* Menu: "side" or "top", set by "menu" in content/site.md */
[data-menu="side"] { --menu-width: 138px; }
[data-menu="side"] body { grid-template: minmax(0, 1fr) / var(--menu-width) minmax(0, 1fr); }
[data-menu="top"] body { grid-template: auto minmax(0, 1fr) / minmax(0, 1fr); }
.menu { display: flex; background: var(--rule-h); }
[data-menu="side"] .menu { flex-direction: column; gap: 18px; padding: var(--pad) 18px; overflow-y: auto; background: var(--rule-v); }
[data-menu="top"] .menu { align-items: center; gap: 40px; padding: 14px var(--pad); }
.brand img { display: block; height: 26px; }
.menu nav { display: flex; font: 400 18px/1.2 var(--font-display); letter-spacing: 0.06em; text-transform: uppercase; }
[data-menu="side"] .menu nav { flex-direction: column; align-items: flex-start; gap: 12px; }
[data-menu="top"] .menu nav { gap: 26px; }
.menu nav a { padding-bottom: 2px; text-decoration: none; border-bottom: 1px solid transparent; }
.menu nav a:hover, .menu nav a[aria-current] { border-bottom-color: var(--ink); }
[data-menu="side"] .app-link { margin-top: 36px; }
[data-menu="top"] .app-link { margin-left: 26px; }
.menu-switch { display: flex; gap: 8px; font: 600 10px/1 var(--font-body); letter-spacing: 0.06em; text-transform: uppercase; }
[data-menu="side"] .menu-switch { flex-direction: column; margin: auto -10px 0 0; }
[data-menu="top"] .menu-switch { align-items: center; margin-left: auto; }
.menu-switch div { display: flex; }
.menu-switch button { padding: 6px 5px; border: var(--rule); background: var(--paper); color: var(--ink); font: inherit; letter-spacing: inherit; text-transform: inherit; cursor: pointer; }
.menu-switch button + button { margin-left: -1px; }
.menu-switch .line-options { display: grid; grid-template-columns: auto auto; justify-content: start; }
.menu-switch .line-options button { margin: 0 0 0 -1px; }
.menu-switch .line-options button:nth-child(odd) { margin-left: 0; }
.menu-switch .line-options button:nth-child(n + 3) { margin-top: -1px; }
[data-menu="side"] .menu-switch .line-options button { padding: 6px 3px; letter-spacing: 0; }
[data-menu="top"] .menu-switch .line-options { grid-template-columns: repeat(4, auto); }
[data-menu="top"] .menu-switch .line-options button { margin: 0 0 0 -1px; }
.menu-switch button[aria-pressed="true"] { background: var(--ink); color: var(--paper); }
.menu-switch label { width: 80px; }
.menu-switch output { text-transform: none; }
.menu-switch input { display: block; width: 100%; height: 12px; margin: 4px 0 0; accent-color: var(--ink); }

/* List on the left, selected entry on the right, over the background */
.split { display: grid; grid-template: minmax(0, 1fr) / var(--list-width) minmax(0, 1fr); min-height: 0; }
.list { overflow-y: auto; padding: var(--pad); background: var(--rule-v); }
.list ul { display: grid; grid-template-columns: minmax(0, 1fr); gap: 36px; padding: 0; list-style: none; }
.list .group { margin-bottom: 14px; color: var(--muted); font: 400 13px/1.4 var(--font-mono); }
.list ul + .group { margin-top: 48px; }
.list .socials { gap: 8px; }
.outside { text-transform: capitalize; }
.list h2 { font-size: 23px; }
.summary { margin-top: 3px; color: var(--muted); line-height: 1.35; }
.credit { margin-top: 3px; font-size: 16px; line-height: 1.35; }
.credit + .summary { margin-top: 2px; }
/* Typewriter variant; the indent brings its letters in line with the title. */
[data-credit="mono"] .credit { margin-top: 4px; color: var(--muted); font: 400 14px/1.3 var(--font-mono); text-indent: 0.5px; }
[data-credit="mono"] .credit + .summary { margin-top: 4px; }
.entry, .outside { text-decoration: none; }
.outside:hover, .entry:hover, .entry[aria-current] { text-decoration: underline; }
.tag { font: 400 13px/1.4 var(--font-mono); white-space: nowrap; }

.detail article { padding: var(--pad) clamp(24px, 3vw, 48px) 64px; }
.detail article > * { max-width: 640px; } /* text and videos share one column */
.detail h1 { font-size: clamp(34px, 3.6vw, 56px); outline: none; overflow-wrap: break-word; }
.detail header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-bottom: 20px; }
.detail header:has(.logo) { flex-wrap: nowrap; max-width: none; }
.detail .logo { flex: none; align-self: flex-start; height: 64px; max-width: 40%; margin-left: auto; object-fit: contain; object-position: right top; }
.back { display: none; }
.facts { margin-bottom: 28px; color: var(--muted); line-height: 1.45; }
.facts .who { margin-bottom: 4px; color: var(--ink); font-size: 21px; line-height: 1.3; }
.media { display: grid; gap: 20px; }
.media > * { display: block; width: 100%; }
.media iframe, .media video { aspect-ratio: 16 / 9; border: var(--rule); background: #000; }
.prose { overflow-wrap: break-word; text-align: justify; -webkit-hyphens: auto; hyphens: auto; hyphenate-limit-chars: 8 4 4; }
.prose .ragged { text-align: left; }
.prose > * + *, .home p + p { margin-top: 1em; }
.prose ul { padding-left: 1.2em; }
.prose:not(:empty) + .media { margin-top: 28px; }
.links-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 28px; }
.links-row a { max-width: 100%; padding: 8px 12px; border: var(--rule); text-decoration: none; overflow-wrap: anywhere; line-height: 1.2; }
.links-row a:hover { background: var(--ink); color: var(--paper); }

.home article { padding: clamp(24px, 9vh, 96px) clamp(24px, 6vw, 96px); }
.home h1 { margin-bottom: 28px; font-size: clamp(72px, 11vw, 160px); line-height: 1; }
.home p { max-width: 62ch; font-size: 18px; }

/* Phone: the menu is always on top; the list, then the entry full screen */
@media (max-width: 860px) {
  :root { --pad: 18px; }
  body, [data-menu] body { display: grid; grid-template: auto 1fr / minmax(0, 1fr); height: auto; min-height: 100vh; min-height: 100dvh; overflow: visible; }
  [data-menu] .menu { flex-direction: column; align-items: stretch; gap: 14px; padding: 14px var(--pad) 18px; background: var(--rule-h); }
  [data-menu] .menu nav { flex-direction: row; flex-wrap: wrap; gap: 8px 14px; font-size: 16px; }
  [data-menu] .app-link { margin: 0; }
  .brand { align-self: flex-start; }
  .menu-switch { display: none; }
  .split { grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  .detail, .home { overflow: clip; }
  .detail .squares { --shift: -2px; }
  [data-selected="true"] .list, [data-selected="false"] .detail { display: none; }
  .list { background: var(--paper); }
  .detail article { padding: var(--pad) var(--pad) 48px; }
  .back { display: inline-block; margin-bottom: 18px; }
}
`;

if (preview) {
  const { serve } = await import("./dev.mjs");
  await serve({ root, contentDir, distDir, sections: SECTIONS, build, parseFrontmatter, parseScalar, isVideo });
} else {
  await build();
}
