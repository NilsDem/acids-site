// npm run check: looks for broken links, missing files, drafts and editor code in dist/.
// GitHub runs it before publishing; if it fails, the site already online stays as it is.

import { readFile, readdir } from "node:fs/promises";
import { dirname, join, posix, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const base = (process.argv.find((arg) => arg.startsWith("--base=")) || "").slice(7).replace(/\/$/, "");
const list = async (dir) => (await readdir(join(root, dir), { recursive: true })).map((name) => name.split(sep).join("/"));

const files = new Set(await list("dist")); // names are compared exactly, capitals included
const pages = [...files].filter((name) => name.endsWith(".html"));
const problems = new Set();

function checkAddress(address, from) {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(address)) return; // another site, an email, or the same page
  const path = decodeURIComponent(address.replaceAll("&amp;", "&").split(/[?#]/)[0]);
  if (path.startsWith("/") && !path.startsWith(`${base}/`)) return problems.add(`${from}: ${address} is outside ${base}/`);
  let file = path.startsWith("/") ? path.slice(base.length + 1) : posix.join(posix.dirname(from), path);
  if (!file || file === "." || file.endsWith("/")) file = posix.join(file, "index.html");
  if (!files.has(file)) problems.add(`${from}: ${address} does not exist`);
}

if (!files.has("index.html")) problems.add("index.html is missing");
for (const page of pages) {
  const html = await readFile(join(root, "dist", page), "utf8");
  for (const [, address] of html.matchAll(/\s(?:href|src)="([^"]*)"/g)) checkAddress(address, page);
  if (/editor\.(js|css)|edit-toggle|menu-switch/.test(html)) problems.add(`${page}: contains the editor`);
}
for (const [, address] of (await readFile(join(root, "dist/styles.css"), "utf8")).matchAll(/url\("([^"]+)"\)/g)) checkAddress(address, "styles.css");
for (const [, address] of (await readFile(join(root, "dist/site.js"), "utf8")).matchAll(/new URL\("([^"]+)"/g)) checkAddress(address, "site.js");
for (const name of ["editor.js", "editor.css"]) if (files.has(name)) problems.add(`${name} should not be published`);

for (const name of await list("content")) {
  if (!name.endsWith(".md")) continue;
  const [, head = ""] = /^---\r?\n(.*?)\r?\n---/s.exec(await readFile(join(root, "content", name), "utf8")) || [];
  if (/^draft:\s*true\s*$/m.test(head) && files.has(name.replace(/\.md$/, ".html"))) problems.add(`${name} is a draft but was published`);
}

if (problems.size) {
  console.error(`${problems.size} problem(s):\n- ${[...problems].join("\n- ")}`);
  process.exit(1);
}
console.log(`${pages.length} pages checked, no problem found.`);
