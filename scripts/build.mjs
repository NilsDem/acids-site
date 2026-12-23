import { mkdir, readFile, readdir, rm, stat, writeFile, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url)).replace(/\/scripts$/, "");
const contentDir = join(root, "content");
const distDir = join(root, "dist");

const args = new Set(process.argv.slice(2));
// The local preview (npm run dev) adds switches for the menu, lines, scrolling and fade.
const preview = args.has("--watch");
// Added to the style and script links, so browsers never reuse an old copy.
const version = Date.now().toString(36);

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
      if (!data[currentKey] || Array.isArray(data[currentKey])) data[currentKey] = {};
      data[currentKey][nested[1].trim()] = parseScalar(nested[2]);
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
    if (data.draft) continue;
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

async function readPage(name) {
  const source = await readFile(join(contentDir, `${name}.md`), "utf8");
  const [data, body] = parseFrontmatter(source);
  return {
    ...data,
    slug: name,
    body,
  };
}

function linkList(links) {
  if (!links) return "";
  const items = Array.isArray(links)
    ? links.map((href) => [href, href])
    : Object.entries(links);
  const filtered = items.filter(([, href]) => href);
  if (!filtered.length) return "";
  return `<div class="links-row">${filtered
    .map(([label, href]) => `<a href="${escapeHtml(href)}"${linkAttrs(href)}>${escapeHtml(label)}</a>`)
    .join("")}</div>`;
}

function isYouTubeUrl(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    return host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be";
  } catch {
    return false;
  }
}

function nonYouTubeLinks(links) {
  if (!Array.isArray(links)) return links;
  return links.filter((href) => !isYouTubeUrl(href));
}

function mediaEmbed(entry) {
  const media = entry.media || "";
  if (!media) return "";
  const youtubeId = extractYouTubeId(media);
  if (youtubeId) {
    return `<iframe class="youtube-embed" src="https://www.youtube.com/embed/${escapeHtml(youtubeId)}" title="${escapeHtml(entry.title)}" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`;
  }
  if (/\.mp4$/i.test(media)) {
    const src = media.startsWith("Notion/")
      ? `/assets/${media.split("/").map(encodeURIComponent).join("/")}`
      : media;
    return `<video controls preload="metadata" src="${src}"></video>`;
  }
  return `<a class="media-link" href="${escapeHtml(media)}"${linkAttrs(media)}>${escapeHtml(media)}</a>`;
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

function youtubeEmbeds(entry) {
  if (entry.section !== "works") return "";
  const bodyUrls = String(entry.body || "").match(/https?:\/\/[^\s)]+/g) || [];
  const values = [
    ...(Array.isArray(entry.files) ? entry.files : []),
    ...bodyUrls,
  ];
  const ids = [...new Set(values.map(extractYouTubeId).filter(Boolean))];
  if (!ids.length) return "";
  return `<section class="youtube-grid" aria-label="YouTube videos">
    ${ids.map((id) => `<iframe src="https://www.youtube.com/embed/${escapeHtml(id)}" title="YouTube video" loading="lazy" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`).join("")}
  </section>`;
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
  return entry.section === "tech" && entry.type ? `<span class="tag">[${escapeHtml(entry.type)}]</span>` : "";
}

function listItem(entry, selected) {
  const summary = summaryOf(entry);
  const credit = entry.composer && [creditOf(entry), formatDate(entry.date, { short: true }).replace(/ (?=\d{4})/g, "\u00a0")].filter(Boolean).join(", ");
  return `<li>
        <h2><a class="entry" href="/${entry.url}"${selected ? ' aria-current="true"' : ""}>${escapeHtml(entry.title)}</a>${tag(entry) && `&nbsp;${tag(entry)}`}</h2>
        ${credit ? `<p class="credit">${escapeHtml(credit)}</p>` : ""}
        ${summary ? `<p class="summary">${escapeHtml(summary)}</p>` : ""}
      </li>`;
}

// "Collaboration with Molecule", "Solo live piece by Philippe Esling": the work's type, then its artist.
function creditOf(entry) {
  if (!entry.composer || !entry.type || entry.section !== "works") return entry.composer;
  const type = entry.type[0].toUpperCase() + entry.type.slice(1);
  return `${type} ${/^collaboration$/i.test(entry.type) ? "with" : "by"} ${entry.composer}`;
}

function facts(entry) {
  const place = [entry.place, entry.location].filter(Boolean).join(", ");
  const rows = [
    ["who", creditOf(entry) || entry.role],
    ["when", formatDate(entry.date)],
    ["where", place],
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
      </header>
      ${facts(entry)}
      <div class="prose">${proseHtml(entry)}</div>
      ${mediaEmbed(entry)}
      ${youtubeEmbeds(entry)}
      ${linkList(entry.links || nonYouTubeLinks(entry.files))}
    </article>`;
}

function sectionPage(section, sections, site, entry) {
  const body = `<main class="split" data-section="${section.id}" data-selected="${entry ? "true" : "false"}">
    <nav class="list" aria-label="${section.label}">
      <ul>${section.entries.map((item) => listItem(item, item === entry)).join("")}</ul>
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

// Separation lines: one black, one grey, two grey, or two cut from the squares' own lines.
const LINES = ["black", "single", "double", "drawn"];

function pageShell({ title, description, body, sections, site, current = "" }) {
  const menu = site.menu === "top" ? "top" : "side";
  const scroll = site.background_scroll === false ? "off" : "on";
  const line = LINES.includes(site.line) ? site.line : "single";
  const fade = Number(site.fade_ms ?? 150);
  const credit = site.artist_font === "mono" ? "mono" : "text";
  const lighten = Number(site.lighten_percent ?? 60);
  return `<!doctype html>
<html lang="en" data-menu="${menu}" data-scroll="${scroll}" data-line="${line}" data-fade="${fade}" data-lighten="${lighten}" data-credit="${credit}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description || "ACIDS")}" />
  <link rel="stylesheet" href="/styles.css?v=${version}">
  ${preview ? `<script>for (const key of ["menu", "scroll", "line", "fade", "lighten", "credit"]) document.documentElement.dataset[key] = localStorage.getItem(key) || document.documentElement.dataset[key];</script>` : ""}
  <script src="/site.js?v=${version}" defer></script>
</head>
<body>
  <header class="menu">
    <a class="brand" href="/"><img src="/assets/logo/acids-logo-transparent.png" alt="ACIDS"></a>
    <nav aria-label="Main navigation">
      ${sections.map(({ id, label }) => `<a href="/${id}/"${id === current ? ' aria-current="page"' : ""}>${label}</a>`).join("\n      ")}
    </nav>
    ${preview ? `<div class="menu-switch" role="group" aria-label="Preview options">
      <div><button type="button" data-set="menu" data-value="side">Side</button><button type="button" data-set="menu" data-value="top">Top</button></div>
      <div class="line-options">${LINES.map((line) => `<button type="button" data-set="line" data-value="${line}">${line}</button>`).join("")}</div>
      <div title="Font of the artist and date"><button type="button" data-set="credit" data-value="text">Text</button><button type="button" data-set="credit" data-value="mono">Mono</button></div>
      <div><button type="button" data-set="scroll" data-value="on" title="Background scrolls with the text">Scroll</button></div>
      <label>Fade <output></output><input type="range" data-slider="fade" data-unit=" ms" min="0" max="1000" step="10"></label>
      <label title="How much lighter the squares are">Light <output></output><input type="range" data-slider="lighten" data-unit="%" min="0" max="100" step="5"></label>
    </div>` : ""}
  </header>
  ${body}
</body>
</html>`;
}

async function copyAssets() {
  const assets = [
    "site/demo_after_drums.mp4",
    "site/demo_after_midi.mp4",
  ];

  for (const asset of assets) {
    const source = join(root, "assets", asset);

    try {
      await stat(source);
      const target = join(distDir, "assets", asset);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
    } catch {
      // Optional exported assets may be missing on another machine.
    }
  }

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

async function build() {
  await rm(distDir, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });

  const siteSource = await readFile(join(contentDir, "site.md"), "utf8");
  const [site, siteBody] = parseFrontmatter(siteSource);
  const [news, works, tech, media, team, academicResearch, teachingConfs] = await Promise.all([
    readEntries("news"),
    readEntries("works"),
    readEntries("tech"),
    readEntries("media"),
    readEntries("team"),
    readPage("academic-research"),
    readPage("teaching-confs"),
  ]);
  const techOrder = ["rave", "after", "nn", "torchbend", "flowsynth", "junk", "ravetable"];
  const teamOrder = ["philippe-esling", "axel-chemla", "nils-demerle", "david-genova", "guillaume-piccarreta"];
  tech.sort((a, b) => techOrder.indexOf(a.slug) - techOrder.indexOf(b.slug));
  team.sort((a, b) => teamOrder.indexOf(a.slug) - teamOrder.indexOf(b.slug));

  const socialLinks = Object.fromEntries(Object.entries(site.links || {})
    .filter(([, href]) => href)
    .map(([name, href]) => [name[0].toUpperCase() + name.slice(1), href]));
  const socials = { title: "Socials", slug: "socials", summary: Object.keys(socialLinks).join(", "), body: "", links: socialLinks };
  const links = [academicResearch, teachingConfs, socials]
    .map((page) => ({ ...page, section: "links", url: `links/${page.slug}.html` }));

  const sections = [
    { id: "news", label: "News", entries: news },
    { id: "works", label: "Works", entries: works },
    { id: "tech", label: "Tech", entries: tech },
    { id: "media", label: "Medias", entries: media },
    { id: "team", label: "Team", entries: team },
    { id: "links", label: "Links", entries: links },
  ];

  await copyAssets();
  await writeFile(join(distDir, "styles.css"), css, "utf8");
  await copyFile(join(root, "scripts/site.js"), join(distDir, "site.js"));

  for (const section of sections) {
    await mkdir(join(distDir, section.id), { recursive: true });
    await writeFile(join(distDir, section.id, "index.html"), sectionPage(section, sections, site), "utf8");
    for (const entry of section.entries) {
      await writeFile(join(distDir, entry.url), sectionPage(section, sections, site, entry), "utf8");
    }
  }

  await writeFile(join(distDir, "index.html"), pageShell({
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
  }), "utf8");
}

const FONT_FACES = [
  ["Argentum Sans", "ArgentumSans-Thin.ttf", 100, "normal"],
  ["Argentum Sans", "ArgentumSans-ThinItalic.ttf", 100, "italic"],
  ["Argentum Sans", "ArgentumSans-ExtraLight.ttf", 200, "normal"],
  ["Argentum Sans", "ArgentumSans-ExtraLightItalic.ttf", 200, "italic"],
  ["Argentum Sans", "ArgentumSans-Light.ttf", 300, "normal"],
  ["Argentum Sans", "ArgentumSans-LightItalic.ttf", 300, "italic"],
  ["Argentum Sans", "ArgentumSans-Regular.ttf", 400, "normal"],
  ["Argentum Sans", "ArgentumSans-Italic.ttf", 400, "italic"],
  ["Argentum Sans", "ArgentumSans-Medium.ttf", 500, "normal"],
  ["Argentum Sans", "ArgentumSans-MediumItalic.ttf", 500, "italic"],
  ["Argentum Sans", "ArgentumSans-SemiBold.ttf", 600, "normal"],
  ["Argentum Sans", "ArgentumSans-SemiBoldItalic.ttf", 600, "italic"],
  ["Argentum Sans", "ArgentumSans-Bold.ttf", 700, "normal"],
  ["Argentum Sans", "ArgentumSans-BoldItalic.ttf", 700, "italic"],
  ["Argentum Sans", "ArgentumSans-ExtraBold.ttf", 800, "normal"],
  ["Argentum Sans", "ArgentumSans-ExtraBoldItalic.ttf", 800, "italic"],
  ["Argentum Sans", "ArgentumSans-Black.ttf", 900, "normal"],
  ["Argentum Sans", "ArgentumSans-BlackItalic.ttf", 900, "italic"],
  ["DIN", "DIN-Light.ttf", 300, "normal"],
  ["DIN", "DIN-Regular.ttf", 400, "normal"],
  ["DIN", "DIN-Medium.ttf", 500, "normal"],
  ["DIN", "DIN-Bold.ttf", 700, "normal"],
  ["DIN Black Alternate", "DIN-BlackAlternate.ttf", 900, "normal"],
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
  ["Gilroy", "Gilroy-Heavy.ttf", 900, "normal"],
  ["Oswald", "Oswald-Regular.ttf", 400, "normal"],
  ["Bounded", "Bounded-Bold.otf", 700, "normal"],
];

const fontFaceCss = FONT_FACES.map(([family, file, weight, style]) => {
  const format = file.endsWith(".otf") ? "opentype" : "truetype";
  return `@font-face {
  font-family: "${family}";
  src: url("/assets/fonts/${file}") format("${format}");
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
[data-menu="side"] { --menu-width: 116px; }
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
.list { overflow-y: auto; background: var(--rule-v); }
.list ul { padding: var(--pad); list-style: none; }
.list li + li { margin-top: 36px; }
.list h2 { font-size: 23px; }
.summary { margin-top: 3px; color: var(--muted); line-height: 1.35; }
.credit { margin-top: 3px; font-size: 16px; line-height: 1.35; }
.credit + .summary { margin-top: 2px; }
/* Typewriter variant; the indent brings its letters in line with the title. */
[data-credit="mono"] .credit { margin-top: 4px; color: var(--muted); font: 400 14px/1.3 var(--font-mono); text-indent: 0.5px; }
[data-credit="mono"] .credit + .summary { margin-top: 4px; }
.entry { text-decoration: none; }
.entry:hover, .entry[aria-current] { text-decoration: underline; }
.tag { font: 400 13px/1.4 var(--font-mono); white-space: nowrap; }

.detail article { padding: var(--pad) clamp(24px, 3vw, 48px) 64px; }
.detail article > * { max-width: 640px; } /* text and videos share one column */
.detail h1 { font-size: clamp(34px, 3.6vw, 56px); outline: none; overflow-wrap: break-word; }
.detail header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 16px; margin-bottom: 20px; }
.back { display: none; }
.facts { margin-bottom: 28px; color: var(--muted); line-height: 1.45; }
.facts .who { margin-bottom: 4px; color: var(--ink); font-size: 21px; line-height: 1.3; }
.detail iframe, .detail video { display: block; width: 100%; aspect-ratio: 16 / 9; margin-bottom: 20px; border: var(--rule); background: #000; }
.prose { overflow-wrap: break-word; text-align: justify; -webkit-hyphens: auto; hyphens: auto; hyphenate-limit-chars: 8 4 4; }
.prose .ragged { text-align: left; }
.prose > * + *, .home p + p { margin-top: 1em; }
.prose ul { padding-left: 1.2em; }
.prose:not(:empty) + :is(iframe, video, .youtube-grid, .media-link) { margin-top: 28px; }
.media-link { display: inline-block; }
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

await build();

if (args.has("--watch")) {
  const { watch } = await import("node:fs");
  console.log("Built dist/. Watching content and scripts...");
  watch(contentDir, { recursive: true }, async () => {
    try {
      await build();
      console.log("Rebuilt dist/.");
    } catch (error) {
      console.error(error);
    }
  });
}
