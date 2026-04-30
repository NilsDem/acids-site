import { mkdir, readFile, readdir, rm, stat, writeFile, copyFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url)).replace(/\/scripts$/, "");
const contentDir = join(root, "content");
const distDir = join(root, "dist");

const args = new Set(process.argv.slice(2));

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
      bodyHtml: markdownToHtml(body),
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
    bodyHtml: markdownToHtml(body),
  };
}

function metaLine(entry) {
  return [entry.composer, entry.date, entry.place || entry.location, entry.type]
    .filter(Boolean)
    .map(escapeHtml)
    .join(" / ");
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

function chips(values) {
  if (!values) return "";
  const list = Array.isArray(values) ? values : [values];
  return `<div class="chips">${list.map((value) => `<span>${escapeHtml(value)}</span>`).join("")}</div>`;
}

function card(entry) {
  return `<article class="card ${entry.featured ? "featured" : ""}">
    <a class="card-link" href="${entry.url}">
      <span class="kicker">${escapeHtml(entry.type || entry.status || entry.section)}</span>
      <h3>${escapeHtml(entry.title)}</h3>
      ${metaLine(entry) ? `<p class="meta">${metaLine(entry)}</p>` : ""}
      <p>${escapeHtml(entry.summary || entry.body.split(/\n/)[0] || "")}</p>
      ${chips(entry.technologies || entry.tool)}
    </a>
  </article>`;
}

function cardGrid(entries) {
  return entries.map(card).join("");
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

function personCard(entry) {
  return `<article class="person-card">
    <div class="person-copy">
      <h3>${escapeHtml(entry.title)}</h3>
      ${entry.role ? `<p class="meta">${escapeHtml(entry.role)}</p>` : ""}
      ${entry.bodyHtml ? `<div class="person-bio">${entry.bodyHtml}</div>` : ""}
      ${linkList(entry.links)}
    </div>
  </article>`;
}

function peopleGrid(entries) {
  return `<div class="people-grid">${entries.map(personCard).join("")}</div>`;
}

function mainNav(current = "") {
  const itemClass = (id) => (current === id ? "nav-item active" : "nav-item");
  return `<nav class="main-nav" aria-label="Main navigation">
    <div class="${itemClass("news")}"><a href="/#news">News</a></div>
    <div class="${itemClass("works")}">
      <a href="/#works">Works</a>
      <div class="submenu">
        <a href="/#works">artistic collaborations</a>
        <a href="/#people">featured artists</a>
      </div>
    </div>
    <div class="${itemClass("tech")}">
      <a href="/#tech">Tech</a>
      <div class="submenu">
        <a href="/tech/rave.html">RAVE</a>
        <a href="/tech/after.html">AFTER</a>
      </div>
    </div>
    <div class="${itemClass("media")}"><a href="/#media">Medias</a></div>
    <div class="${itemClass("links")}">
      <a href="/#links">Links</a>
      <div class="submenu">
        <a href="https://www.instagram.com/acids.paris/" target="_blank" rel="noreferrer">Instagram</a>
        <a href="https://discord.gg/UJz6NczEj" target="_blank" rel="noreferrer">Discord</a>
        <span>Youtube</span>
        <a href="https://github.com/acids-ircam" target="_blank" rel="noreferrer">Github</a>
      </div>
    </div>
  </nav>`;
}

function pageShell({ title, description, body, current = "" }) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description || "ACIDS")}" />
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="topbar">
    <a class="brand" href="/"><img src="/assets/logo/acids-logo-transparent.png" alt=""><span>ACIDS</span></a>
    ${mainNav(current)}
  </header>
  ${body}
</body>
</html>`;
}

function detailPage(entry) {
  const description = entry.summary || entry.body.split(/\n/)[0];
  const body = `<main class="detail">
    <a class="back" href="/#${entry.section}">← Back to ${entry.section}</a>
    <p class="kicker">${escapeHtml(entry.type || entry.section)}</p>
    <h1>${escapeHtml(entry.title)}</h1>
    ${metaLine(entry) ? `<p class="lead meta">${metaLine(entry)}</p>` : ""}
    ${chips(entry.technologies || entry.tool)}
    <section class="prose">${entry.bodyHtml}</section>
    ${mediaEmbed(entry)}
    ${youtubeEmbeds(entry)}
    ${linkList(entry.links || nonYouTubeLinks(entry.files))}
  </main>`;
  return pageShell({ title: `${entry.title} / ACIDS`, description, body, current: entry.section });
}

async function copyAssets() {
  const assets = [
    "Notion/Demo Press-kit/acids-eps-converted-to_pages-to-jpg-0001.jpg",
    "Notion/Demo Press-kit/Rave/image.png",
    "Notion/Demo Press-kit/AFTER/image.png",
    "Notion/Demo Press-kit/AFTER/demo_after_drums.mp4",
    "Notion/Demo Press-kit/AFTER/demo_after_midi.mp4",
    "Notion/Demo Press-kit/All works collection/Past Works/The Call - Holly Herndon & Mat Dryhurst/holly_copie.png",
  ];

  for (const asset of assets) {
    const source = join(root, "..", asset);
    try {
      await stat(source);
      const target = join(distDir, "assets", asset);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
    } catch {
      // Optional exported assets may be missing on another machine.
    }
  }

  const logoSource = join(root, "..", "images/logo/acids-logo-transparent.png");
  try {
    await stat(logoSource);
    await mkdir(join(distDir, "assets/logo"), { recursive: true });
    await copyFile(logoSource, join(distDir, "assets/logo/acids-logo-transparent.png"));
  } catch {
    // Logo is optional for builds outside the ACIDS folder.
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
  const pressKitNews = news.find((entry) => entry.slug === "press-kit") || news[0];

  await copyAssets();
  await writeFile(join(distDir, "styles.css"), css, "utf8");

  for (const entry of [...news, ...works, ...tech, ...media]) {
    const file = join(distDir, entry.url);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, detailPage(entry), "utf8");
  }

  const intro = markdownToHtml(siteBody);
  const body = `<main>
    <section class="hero">
      <div class="hero-copy">
        <div class="hero-title-lockup">
        <figure class="hero-mark">
          <img src="/assets/logo/acids-logo-transparent.png" alt="ACIDS">
        </figure>
          <h1>${escapeHtml(site.tagline)}</h1>
        </div>
        <div class="lead">${intro}</div>
      </div>
    </section>

    ${pressKitNews ? `<section id="news" class="band align-left">
      <div class="section-head"><h2>${escapeHtml(pressKitNews.title)}</h2></div>
      <div class="press-prose">${pressKitNews.bodyHtml}</div>
    </section>` : ""}

    <section id="works" class="align-left">
      <div class="section-head"><p class="kicker">Works</p><h2>Artistic projects</h2></div>
      <div class="grid">${cardGrid(works)}</div>
    </section>

    <section id="tech" class="band align-left">
      <div class="section-head"><p class="kicker">Tech</p><h2>Research & Technologies</h2></div>
      <div class="grid">${cardGrid(tech)}</div>
    </section>

    <section id="media" class="align-left">
      <div class="section-head"><p class="kicker">Medias</p><h2>Videos</h2></div>
      <div class="media-grid">${media.map((entry) => `<article class="media-card"><h3><a href="${entry.url}">${escapeHtml(entry.title)}</a></h3>${mediaEmbed(entry)}<p>${escapeHtml(entry.body)}</p></article>`).join("")}</div>
    </section>

    <section id="academic-research" class="band align-left">
      <div class="section-head"><p class="kicker">Research</p><h2>${escapeHtml(academicResearch.title)}</h2></div>
      <div class="press-prose">${academicResearch.bodyHtml}</div>
    </section>

    <section id="teaching-confs" class="align-left">
      <div class="section-head"><p class="kicker">Resources</p><h2>Teaching / Conferences</h2></div>
      <div class="press-prose">${teachingConfs.bodyHtml}</div>
    </section>

    <section id="people" class="band align-left">
      <div class="section-head"><p class="kicker">ACIDS Team</p><h2>Members</h2></div>
      ${peopleGrid(team)}
    </section>

    <section id="links" class="align-left">
      <div class="section-head"><p class="kicker">Links</p><h2>Socials</h2></div>
      <div class="links-row links-main">
        <a href="https://www.instagram.com/acids.paris/" target="_blank" rel="noreferrer">Instagram</a>
        <a href="https://discord.gg/UJz6NczEj" target="_blank" rel="noreferrer">Discord</a>
        <span>Youtube</span>
        <a href="https://github.com/acids-ircam" target="_blank" rel="noreferrer">Github</a>
      </div>
    </section>
  </main>`;

  await writeFile(join(distDir, "index.html"), pageShell({
    title: "ACIDS",
    description: site.summary,
    body,
  }), "utf8");
}

const css = `
:root {
  --ink: #050505;
  --muted: #515151;
  --paper: #ffffff;
  --line: #050505;
  --soft: #f4f4f4;
  --acid: #b6ff00;
  --red: #ff4b4b;
  --blue: #2248ff;
  --grid: rgba(5, 5, 5, 0.035);
  --grid-strong: rgba(5, 5, 5, 0.055);
  --font-body: "Avenir Next", "Inter", "Helvetica Neue", Arial, sans-serif;
  --font-display: "Avenir Next Condensed", "DIN Condensed", "Helvetica Neue", Arial, sans-serif;
}

* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  color: var(--ink);
  background:
    linear-gradient(90deg, var(--grid) 1px, transparent 1px),
    linear-gradient(0deg, var(--grid) 1px, transparent 1px),
    linear-gradient(90deg, transparent 95px, var(--grid-strong) 96px, transparent 97px),
    linear-gradient(0deg, transparent 95px, var(--grid-strong) 96px, transparent 97px),
    var(--paper);
  background-size: 24px 24px, 24px 24px, 96px 96px, 96px 96px, auto;
  font-family: var(--font-body);
  line-height: 1.45;
}
a { color: inherit; text-decoration-thickness: 0.08em; text-underline-offset: 0.18em; }
.topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.85rem clamp(1rem, 3vw, 2rem);
  background: color-mix(in srgb, var(--paper) 94%, transparent);
  border-bottom: 1px solid var(--line);
  backdrop-filter: blur(12px);
}
.brand {
  display: flex;
  gap: 0.75rem;
  align-items: center;
  text-decoration: none;
}
.brand img {
  width: 4.5rem;
  height: auto;
}
.brand span { font-weight: 800; letter-spacing: 0; }
.main-nav {
  display: flex;
  gap: 0.9rem;
  flex-wrap: wrap;
  align-items: center;
}
.nav-item {
  position: relative;
}
.nav-item > a {
  color: var(--muted);
  text-decoration: none;
}
.nav-item:hover > a,
.nav-item.active > a {
  color: var(--blue);
}
.submenu {
  position: absolute;
  top: calc(100% + 0.55rem);
  left: 0;
  z-index: 20;
  display: none;
  min-width: 12rem;
  padding: 0.45rem;
  background: var(--paper);
  border: 1px solid var(--ink);
}
.nav-item:hover .submenu,
.nav-item:focus-within .submenu {
  display: grid;
  gap: 0.2rem;
}
.submenu a,
.submenu span {
  display: block;
  padding: 0.35rem 0.45rem;
  color: var(--ink);
  text-decoration: none;
  white-space: nowrap;
}
.submenu a:hover {
  background: var(--acid);
}
.submenu span {
  color: var(--muted);
}
main { width: min(1200px, calc(100% - 2rem)); margin: 0 auto; }
.hero {
  position: relative;
  min-height: calc(100vh - 4rem);
  display: flex;
  align-items: center;
  padding: clamp(3rem, 8vw, 6rem) 0;
  overflow: hidden;
}
.hero-copy {
  width: min(100%, 1040px);
}
.hero-title-lockup {
  display: grid;
  grid-template-columns: clamp(96px, 13vw, 170px) minmax(0, auto);
  align-items: center;
  gap: clamp(1rem, 2.8vw, 2.5rem);
  margin-bottom: clamp(1.2rem, 3vw, 2.4rem);
}
.hero-mark {
  margin: 0;
}
.hero-mark img {
  display: block;
  width: 100%;
  height: auto;
}
.kicker {
  margin: 0 0 0.8rem;
  color: var(--blue);
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0;
  text-transform: uppercase;
}
h1, h2, h3 { line-height: 1.02; letter-spacing: 0; }
h1, h2, h3 { font-family: var(--font-display); font-weight: 800; }
h1 {
  margin: 0;
  font-size: clamp(5rem, 13vw, 13rem);
  text-transform: uppercase;
}
h2 { margin: 0; font-size: clamp(1.8rem, 4vw, 3.7rem); max-width: none; }
h3 { margin: 0.5rem 0; font-size: 1.25rem; }
.lead {
  max-width: 66ch;
  margin-left: calc(clamp(96px, 13vw, 170px) + clamp(1rem, 2.8vw, 2.5rem));
  font-size: clamp(0.98rem, 1.08vw, 1.12rem);
  color: var(--ink);
}
.lead p { margin: 0 0 1rem; }
section { padding: clamp(3rem, 7vw, 6rem) 0; }
.band {
  width: 100vw;
  margin-left: calc(50% - 50vw);
  padding-left: max(1rem, calc((100vw - 1200px) / 2));
  padding-right: max(1rem, calc((100vw - 1200px) / 2));
  background:
    linear-gradient(90deg, var(--grid) 1px, transparent 1px),
    linear-gradient(0deg, var(--grid) 1px, transparent 1px),
    var(--soft);
  background-size: 24px 24px, 24px 24px, auto;
  border-block: 1px solid var(--line);
}
.section-head {
  display: block;
  margin-bottom: 1.3rem;
}
.section-head h2 {
  white-space: nowrap;
}
.align-left .section-head {
  text-align: left;
}
.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0;
  background: transparent;
  border: 0;
}
.grid.compact { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.card {
  min-height: 260px;
  background: var(--paper);
  border: 1px solid var(--ink);
  margin: 0 -1px -1px 0;
}
.card.featured { background: var(--paper); }
.card-link {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  padding: 1rem;
  text-decoration: none;
}
.card p { color: var(--muted); margin: 0.6rem 0; }
.card .meta { color: var(--ink); font-size: 0.86rem; }
.chips {
  display: flex;
  gap: 0.35rem;
  flex-wrap: wrap;
  margin-top: auto;
  padding-top: 1rem;
}
.chips span {
  padding: 0.18rem 0.42rem;
  border: 1px solid var(--ink);
  background: var(--acid);
  font-size: 0.76rem;
}
.links-row {
  display: flex;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin-top: 1.25rem;
}
.links-row a,
.links-row span {
  padding: 0.5rem 0.7rem;
  border: 1px solid var(--ink);
  background: var(--paper);
  text-decoration: none;
}
.links-row a:hover { background: var(--acid); }
.links-row span {
  color: var(--muted);
}
.media-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1rem;
}
.media-card {
  border-top: 1px solid var(--ink);
  padding-top: 0.75rem;
  background:
    linear-gradient(90deg, transparent 23px, var(--grid) 24px),
    linear-gradient(0deg, transparent 23px, var(--grid) 24px);
  background-size: 24px 24px;
}
.youtube-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
  margin-top: 1rem;
  padding: 0;
}
.youtube-grid::before { display: none; }
.youtube-grid iframe,
.youtube-embed {
  width: 100%;
  aspect-ratio: 16 / 9;
  border: 1px solid var(--ink);
  background: #000;
}
video {
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #111;
  display: block;
  border: 1px solid var(--ink);
}
.detail {
  max-width: 860px;
  padding: clamp(3rem, 7vw, 6rem) 0;
}
.detail h1 { max-width: 14ch; font-size: clamp(3rem, 8vw, 7rem); }
.back { display: inline-block; margin-bottom: 2rem; color: var(--muted); }
.detail .lead {
  max-width: 100%;
  margin-left: 0;
}
.detail .meta {
  margin: 0.4rem 0 0;
  color: var(--muted);
}
.detail .chips {
  margin-top: 0.8rem;
  padding-top: 0;
}
.prose {
  margin-top: 0.5rem;
  padding: clamp(1.5rem, 3.5vw, 3rem) 0;
  font-size: 1.08rem;
}
.prose p { max-width: 68ch; }
.prose p:last-child { margin-bottom: 0; }
.media-link { display: inline-block; margin-top: 1rem; word-break: break-word; }
.press-prose {
  max-width: 760px;
  font-size: 1.06rem;
}
.press-prose h2,
.press-prose h3 {
  margin: 1.6rem 0 0.5rem;
  font-family: var(--font-body);
  font-size: 1rem;
}
.press-prose p {
  margin: 0 0 1rem;
}
.press-prose a {
  color: var(--blue);
}
.people-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0;
}
.person-card {
  min-height: 0;
  margin: 0 -1px -1px 0;
  background: var(--paper);
  border: 1px solid var(--ink);
}
.person-copy {
  min-width: 0;
  padding: 1rem;
}
.person-copy h3 {
  margin-top: 0;
}
.person-copy .meta,
.person-bio p {
  color: var(--muted);
  margin: 0 0 0.75rem;
}
.person-card .links-row {
  margin-top: 0.9rem;
}
.person-card .links-row a {
  max-width: 100%;
  overflow-wrap: anywhere;
}

@media (max-width: 860px) {
  .topbar { position: static; align-items: flex-start; flex-direction: column; }
  .submenu { position: static; margin-top: 0.35rem; }
  .hero { min-height: auto; }
  .hero-title-lockup { grid-template-columns: clamp(72px, 22vw, 120px) minmax(0, auto); }
  h1 { font-size: clamp(4rem, 24vw, 7rem); }
  .lead { margin-left: 0; }
  .section-head { display: block; }
  .grid, .grid.compact, .media-grid, .people-grid { grid-template-columns: 1fr; }
  .youtube-grid { grid-template-columns: 1fr; }
  .card { min-height: auto; }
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
