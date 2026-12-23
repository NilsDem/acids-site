// Runs in the browser. Every page also works as a plain link without this script;
// it only adds the background squares and swaps pages in place.

/* ---------- Background: squares cut out of one image, with a different arrangement for each section ---------- */

// The image is four grids stitched together. For each: where its columns and rows start.
const GRIDS = [
  [[0, 300, 599, 899, 1199, 1499, 1798, 2098, 2398, 2697, 2997], [0, 300, 600, 900, 1200, 1499]],
  [[24, 322, 621, 920, 1218, 1517, 1815, 2114, 2412, 2711, 3010], [1501, 1800, 2099, 2397, 2696, 2994]],
  [[12, 313, 614, 915, 1216, 1517, 1818, 2119, 2420, 2721, 3012], [2997, 3304, 3612, 3919, 4226, 4534]],
  [[15, 315, 616, 917, 1218, 1519, 1820, 2121, 2422, 2723, 3012], [4534, 4834, 5135, 5436, 5737, 6024]],
];
const TILES = GRIDS.flatMap(([xs, ys]) => ys.slice(1).flatMap((bottom, row) => xs.slice(1).map((right, col) => (
  [xs[col], ys[row], right - xs[col], bottom - ys[row]]
))));
const SQUARE = 165; // approximate size in px; adjusted so a whole number fits in the list

const settings = document.documentElement.dataset;
const phone = matchMedia("(max-width: 860px)");
const image = new Image();
const squares = document.createElement("div");
squares.className = "squares";
squares.setAttribute("aria-hidden", "true");
let layout = {};

const resizes = new ResizeObserver(() => {
  const before = JSON.stringify(layout);
  measure();
  if (JSON.stringify(layout) !== before) for (const canvas of squares.children) draw(canvas);
});

// Puts the squares behind the current page's content.
function mount() {
  const host = document.querySelector(".detail, .home");
  if (squares.parentNode !== host) host.prepend(squares);
  resizes.disconnect();
  resizes.observe(host);
  const article = host.querySelector("article");
  if (article) resizes.observe(article);
  measure();
}

function measure() {
  const host = squares.parentNode;
  const menu = document.querySelector(".menu");
  const area = document.documentElement.clientWidth - (phone.matches || settings.menu === "top" ? 0 : menu.offsetWidth);
  const list = Math.max(300, area * 5 / 13); // same as --list-width in the styles
  const cell = phone.matches ? area / 3 : list / Math.max(2, Math.round(list / SQUARE));
  const view = phone.matches ? innerHeight - (settings.scroll === "on" ? menu.offsetHeight : 0) : host.clientHeight;
  const height = settings.scroll === "on" ? Math.max(view, host.querySelector("article")?.offsetHeight || 0) : view;
  layout = { width: area, height, cell, ratio: Math.min(devicePixelRatio, 2) };
  squares.style.setProperty("--height", `${height}px`);
}

function draw(canvas) {
  const { width, height, cell, ratio } = layout;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high"; // resizing the canvas resets it
  canvas.columns = Math.ceil(width / cell);
  canvas.rows = Math.ceil(height / cell + 0.5);
  for (let index = 0; index < canvas.columns * canvas.rows; index += 1) drawTile(canvas, index, tileAt(canvas, index));
}

// The tile in a position: the section's arrangement, unless it has morphed since.
function tileAt(canvas, index) {
  return canvas.morphed.get(index) ?? canvas.order[index % TILES.length];
}

function drawTile(canvas, index, tile, opacity = 1, blend = "source-over") {
  const { cell, ratio } = layout;
  const edge = (position) => Math.round(position * cell * ratio);
  const column = index % canvas.columns;
  const row = Math.floor(index / canvas.columns);
  const x = edge(column);
  const y = edge(row - 0.5);
  const [sx, sy, width, height] = TILES[tile];
  const context = canvas.getContext("2d");
  context.globalAlpha = opacity;
  context.globalCompositeOperation = blend;
  if (blend === "source-over") {
    context.drawImage(image, sx, sy, width, height, x, y, edge(column + 1) - x, edge(row + 0.5) - y);
  } else { // darken the pattern only, not the grid lines around it
    context.drawImage(image, sx + 6, sy + 6, width - 12, height - 12, x + 3 * ratio, y + 3 * ratio, edge(column + 1) - x - 6 * ratio, edge(row + 0.5) - y - 6 * ratio);
  }
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
}

// Main page only: random squares slowly turn into other ones, darkening on the
// way so that the movement shows. "morph_ms" is how long one square takes.
const MORPH_SHARE = 0.25; // part of the squares changing at any time
let blank = []; // nearly empty tiles
let inked = []; // tiles with a visible pattern

function sortTiles() {
  const context = new OffscreenCanvas(24, 24).getContext("2d", { willReadFrequently: true });
  TILES.forEach(([x, y, width, height], index) => {
    context.drawImage(image, x + 8, y + 8, width - 16, height - 16, 0, 0, 24, 24); // without the grid lines
    const pixels = context.getImageData(0, 0, 24, 24).data;
    let ink = 0;
    for (let i = 0; i < pixels.length; i += 4) ink += 255 - pixels[i];
    (ink / 576 < 2 ? blank : inked).push(index);
  });
}

function morph(canvas) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const pick = (list) => list[Math.floor(Math.random() * list.length)];
  const active = new Map();
  let nextStart = 0;
  const frame = (now) => {
    if (canvas !== squares.lastElementChild) return; // left the main page
    if (now >= nextStart) {
      const index = Math.floor(Math.random() * canvas.columns * canvas.rows);
      const from = tileAt(canvas, index);
      // Empty squares fill in and most filled ones empty out, so the page keeps its balance.
      const to = pick(blank.includes(from) || Math.random() < 0.6 ? inked : blank);
      if (!active.has(index) && to !== from) active.set(index, { from, to, start: now, duration: Number(settings.morph) });
      const interval = Number(settings.morph) / (canvas.columns * canvas.rows * MORPH_SHARE);
      nextStart = now + interval * (0.5 + Math.random());
    }
    for (const [index, { from, to, start, duration }] of active) {
      const time = Math.min(1, (now - start) / duration);
      drawTile(canvas, index, from);
      const mix = time * time * (3 - 2 * time);
      const dark = Math.sin(Math.PI * time);
      drawTile(canvas, index, to, mix);
      for (let pass = 0; pass < 2 && time < 1; pass += 1) {
        drawTile(canvas, index, from, dark * (1 - mix), "multiply");
        drawTile(canvas, index, to, dark * mix, "multiply");
      }
      if (time === 1) {
        canvas.morphed.set(index, to);
        active.delete(index);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

function drawnLine(name, parts) {
  const vertical = parts[0][3] > parts[0][2];
  const canvas = document.createElement("canvas");
  canvas.width = vertical ? 2 : parts[0][2];
  canvas.height = vertical ? parts.reduce((sum, part) => sum + part[3], 0) : 2;
  const context = canvas.getContext("2d");
  // Drawn twice, so a line this thin reads about as dark as the plain grey one.
  for (const blend of ["source-over", "multiply"]) {
    context.globalCompositeOperation = blend;
    let y = 0;
    for (const [sx, sy, width, height] of parts) {
      context.drawImage(image, sx, sy, width, height, 0, y, width, height);
      y += height;
    }
  }
  document.documentElement.style.setProperty(`--drawn-${name}`, `url(${canvas.toDataURL()})`);
}

// Each section always gets the same arrangement: its name seeds the shuffle.
function arrangement(section) {
  let seed = 2166136261;
  for (const letter of section) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
  const random = () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const order = TILES.map((_tile, index) => index);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

// Applies a change to the page. In a new section the squares fade to its
// arrangement; within a section they stay the same.
function update(change = () => {}) {
  const old = [...squares.children];
  const before = old.map((canvas) => canvas.getBoundingClientRect());
  change();
  mount();
  if (!image.naturalWidth) return;
  const section = document.querySelector("main").dataset.section || "home";
  const latest = old.at(-1);
  if (latest?.section === section) {
    draw(latest); // the page may have a new height
    return;
  }
  // The page may have scrolled or moved: keep the old squares where they were on screen.
  old.forEach((canvas, index) => {
    canvas.style.transform = "none";
    const now = canvas.getBoundingClientRect();
    canvas.style.transform = `translate(${before[index].x - now.x}px, ${before[index].y - now.y}px)`;
  });
  const next = document.createElement("canvas");
  next.section = section;
  next.order = arrangement(section);
  next.morphed = new Map();
  draw(next);
  squares.append(next);
  if (section === "home") morph(next);
  const fade = next.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Number(settings.fade), easing: "ease-in-out" });
  fade.onfinish = () => old.forEach((canvas) => canvas.remove());
}

mount();
image.onload = () => {
  sortTiles();
  // Strips of the image's own grid lines, for the "drawn" separation lines.
  drawnLine("v1", [[1517, 1501, 2, 1493], [1517, 2997, 2, 1537]]);
  drawnLine("v2", [[1216, 2997, 2, 1537], [1218, 1501, 2, 1493]]);
  drawnLine("h1", [[12, 3919, 3000, 2]]);
  drawnLine("h2", [[24, 2099, 2986, 2]]);
  update();
};
image.src = "/assets/images/background-bright.png";

/* ---------- Pages: swapped in place, so the squares can fade and the list keeps its scroll ---------- */

let request = 0;
let listScroll = 0;

const samePath = (link) => link.pathname === location.pathname;

function swap(page) {
  const oldMain = document.querySelector("main");
  const newMain = document.adoptNode(page.querySelector("main"));
  document.title = page.title;

  if (oldMain.dataset.section && oldMain.dataset.section === newMain.dataset.section) {
    if (oldMain.dataset.selected === "false") listScroll = scrollY;
    const detail = oldMain.querySelector(".detail");
    detail.querySelector("article")?.remove();
    detail.append(...newMain.querySelector(".detail").children);
    detail.scrollTop = 0;
    oldMain.dataset.selected = newMain.dataset.selected;
    for (const link of oldMain.querySelectorAll(".entry")) {
      if (samePath(link)) link.setAttribute("aria-current", "true");
      else link.removeAttribute("aria-current");
    }
    scrollTo(0, newMain.dataset.selected === "true" ? 0 : listScroll);
  } else {
    // Move the squares first: they carry the arrangement we fade from.
    (newMain.querySelector(".detail") || newMain).prepend(squares);
    oldMain.replaceWith(newMain);
    listScroll = 0;
    scrollTo(0, 0);
    for (const link of document.querySelectorAll(".menu nav a")) {
      if (link.pathname === `/${newMain.dataset.section}/`) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    newMain.querySelector(".entry[aria-current]")?.scrollIntoView({ block: "nearest" });
  }
}

async function show(url) {
  const current = ++request;
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(response.status);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    if (current !== request) return;
    update(() => swap(page));
    document.querySelector(".detail h1")?.focus({ preventScroll: true });
  } catch (error) {
    console.error(error);
    if (current === request) location.reload();
  }
}

history.scrollRestoration = "manual";
document.addEventListener("click", (event) => {
  const link = event.target.closest(".menu a, .entry, .back");
  if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  if (samePath(link)) return;
  history.pushState(null, "", link.href);
  show(link.href);
});
addEventListener("popstate", () => show(location.href));
document.querySelector(".entry[aria-current]")?.scrollIntoView({ block: "nearest" });

/* ---------- Local preview only: switches for the menu, lines, scrolling and speeds ---------- */

const buttons = document.querySelectorAll("[data-set]");
function markButtons() {
  for (const button of buttons) {
    button.setAttribute("aria-pressed", String(settings[button.dataset.set] === button.dataset.value));
  }
}
for (const button of buttons) {
  button.addEventListener("click", () => {
    const { set, value } = button.dataset;
    const next = set === "scroll" && settings.scroll === "on" ? "off" : value;
    update(() => { settings[set] = next; });
    localStorage.setItem(set, next);
    markButtons();
  });
}
markButtons();

for (const slider of document.querySelectorAll("[data-slider]")) {
  const key = slider.dataset.slider;
  const label = slider.parentElement.querySelector("output");
  const showValue = () => { label.textContent = key === "morph" ? `${settings[key] / 1000} s` : `${settings[key]} ms`; };
  slider.value = settings[key];
  slider.addEventListener("input", () => {
    settings[key] = slider.value;
    localStorage.setItem(key, slider.value);
    showValue();
  });
  showValue();
}
