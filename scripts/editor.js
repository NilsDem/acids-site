// Editor, only in the local preview (npm run dev). Shares update() and settings with site.js.
(() => {
  const LABELS = {
    title: "Title", composer: "Artist", date: "Date", place: "Place", location: "City", type: "Tag",
    category: "Listed under", role: "Role", summary: "One-liner", body: "Text", logo: "Logo",
    images: "Images", videos: "Videos", links: "Links", position: "Position in the list",
  };
  const HINTS = {
    summary: "Shown in the list. Left empty, the first sentence of the text is used.",
    body: "Leave an empty line between paragraphs. **bold**, *italic*, [link text](https://address)",
    type: "Shown next to the title, like [tool] or [hardware].",
    logo: "Shown in the top right corner of the page.",
    images: "Shown full width after the text, in this order.",
    videos: "A YouTube or Vimeo address (or embed code), or an .mp4 file up to 50 MB.",
    links: "Name, then address.",
  };
  // Papers use the same fields under other names.
  const RESEARCH_LABELS = { composer: "Authors", place: "Published in" };
  const RESEARCH_HINTS = { summary: "Shown in the list. Left empty, where it was published is shown." };
  const labelOf = (name) => (state.section === "research" && RESEARCH_LABELS[name]) || LABELS[name];
  const hintOf = (name) => (state.section === "research" && RESEARCH_HINTS[name]) || HINTS[name];

  const toggle = document.querySelector(".edit-toggle button");
  const unsaved = new Map(); // entries with changes, kept while you look at others
  let state = null; // the entry in the form
  let opening = 0;

  const detail = () => document.querySelector(".detail");
  const keyOf = ({ section, slug }) => `${section}/${slug || ""}`;

  // el("div", { class: "x", onclick }, child, "text")
  function el(name, props = {}, ...children) {
    const node = document.createElement(name);
    for (const [key, value] of Object.entries(props)) {
      if (key.startsWith("on") || key in node) node[key] = value;
      else node.setAttribute(key, value);
    }
    node.append(...children.flat().filter((child) => child !== null && child !== undefined));
    return node;
  }

  async function request(url, options) {
    const response = await fetch(url, options).catch(() => { throw new Error("The preview isn't running. Start it with npm run dev."); });
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
    return result;
  }

  /* ---------- Opening and closing ---------- */

  function close() {
    state = null;
    document.querySelector(".editor")?.remove();
    document.querySelector(".view-bar")?.remove();
    detail()?.classList.remove("editing");
  }

  // Called for every page shown: puts the form in place of the entry.
  async function open({ create = false } = {}) {
    const current = ++opening;
    close();
    document.querySelector(".new-entry")?.remove();
    const section = document.querySelector("main").dataset.section;
    if (settings.edit !== "on" || !section) {
      update();
      return;
    }
    document.querySelector(".list").prepend(el("button", { type: "button", className: "new-entry", onclick: () => open({ create: true }) }, "+ New entry"));
    const slug = create ? null : /\/([^/]+)\.html$/.exec(location.pathname)?.[1];
    if (!slug && !create) {
      update();
      return;
    }
    const query = new URLSearchParams({ section, slug: slug || "" });
    try {
      const next = unsaved.get(`${section}/${slug || ""}`) || await request(`/api/entry?${query}`);
      if (current !== opening) return;
      state = next;
      render();
      detail().scrollTop = 0;
      if (create) detail().querySelector("input").focus();
    } catch (error) {
      if (current === opening) alert(error.message);
    }
  }

  function changed() {
    state.dirty = true;
    state.edits = (state.edits || 0) + 1;
    unsaved.set(keyOf(state), state);
    say("Not saved yet");
  }

  function say(message, problem = false) {
    const output = document.querySelector(".editor-bar output");
    if (!output) return;
    output.replaceChildren(message);
    output.className = problem ? "problem" : "";
  }

  /* ---------- Form ---------- */

  function render() {
    const old = document.querySelector(".editor");
    const focus = document.activeElement?.dataset?.id;
    const range = focus && [document.activeElement.selectionStart, document.activeElement.selectionEnd];
    const form = el("form", { className: "editor", noValidate: true, onsubmit: (event) => { event.preventDefault(); save(); } },
      el("div", { className: "editor-bar" },
        el("button", { type: "submit", className: "primary", title: "Cmd + S" }, "Save"),
        el("button", { type: "button", onclick: () => save({ view: true }) }, "Save and view"),
        state.slug ? null : el("button", { type: "button", onclick: discard }, "Cancel"),
        el("output", { ariaLive: "polite" }, state.dirty ? "Not saved yet" : state.slug ? "" : "New entry"),
        state.slug ? el("button", { type: "button", className: "delete", onclick: () => remove() }, "Delete") : null),
      fields());
    if (old) old.replaceWith(form);
    else detail().insertBefore(form, detail().querySelector("article"));
    detail().classList.add("editing");
    update();
    const target = focus && form.querySelector(`[data-id="${focus}"]`);
    if (target) {
      target.focus({ preventScroll: true });
      if (range[0] !== null && range[0] !== undefined) target.setSelectionRange(...range);
    }
  }

  function fields() {
    const shown = [];
    for (const name of state.fields) {
      if (name === "location" && state.fields.includes("place")) continue;
      if (name === "place") shown.push(el("div", { className: "pair" }, field("place"), field("location")));
      else shown.push(field(name));
    }
    return shown;
  }

  function field(name) {
    const { values } = state;
    if (name === "draft") {
      return el("fieldset", {}, el("label", { className: "check" },
        el("input", { type: "checkbox", checked: values.draft, onchange: (event) => { values.draft = event.target.checked; changed(); } }),
        "Draft: only visible here, not on the site"));
    }
    if (name === "date") return dates();
    if (name === "category") return choice(name, state.groups, values.category, (value) => value);
    if (name === "position") return choice(name, Array.from({ length: state.count }, (_, index) => [index + 1, index + 1]), values.position, Number);
    if (name === "videos") {
      const set = rows(name, "Add a video link", "", (value, change) => [input("https://youtu.be/…", value, change)]);
      set.lastElementChild.before(" ", videoFile());
      return set;
    }
    if (name === "links") {
      return rows(name, "Add a link", { label: "", url: "" }, (link) => [
        input("Name", link.label, (value) => { link.label = value; }, "label"),
        input("https://…", link.url, (value) => { link.url = value; }),
      ]);
    }
    if (name === "images" || name === "logo") return pictures(name);
    const long = name === "body" || name === "summary";
    const id = `edit-${name}`;
    return el("fieldset", {}, el("label", { htmlFor: id }, labelOf(name)),
      el(long ? "textarea" : "input", { id, "data-id": name, value: values[name], oninput: (event) => { values[name] = event.target.value; changed(); } }),
      hint(name));
  }

  const hint = (name) => (hintOf(name) ? el("small", {}, hintOf(name)) : null);

  function input(placeholder, value, set, className = "") {
    return el("input", { placeholder, value, className, ariaLabel: placeholder, oninput: (event) => { set(event.target.value); changed(); } });
  }

  // A video from this computer: stored right away, then listed by its path.
  function videoFile() {
    const target = state;
    const pick = el("input", { type: "file", accept: "video/mp4", hidden: true, onchange: async () => {
      const [file] = pick.files;
      if (!file) return;
      try {
        if (file.type !== "video/mp4") throw new Error(`${file.name} is not an .mp4 video.`);
        if (file.size > 50e6) throw new Error(`${file.name} is over 50 MB. Shrink it first, or put it on YouTube or Vimeo.`);
        say(`Adding ${file.name}…`);
        const query = new URLSearchParams({ section: target.section, name: file.name });
        const { path } = await request(`/api/video?${query}`, { method: "POST", headers: { "content-type": "video/mp4" }, body: file });
        if (state !== target) return;
        target.values.videos.push(path);
        changed();
        render();
      } catch (error) {
        if (state === target) say(error.message, true);
      }
    } });
    return el("span", {}, el("button", { type: "button", onclick: () => pick.click() }, "+ Add a video file"), pick);
  }

  function choice(name, options, value, convert) {
    const id = `edit-${name}`;
    const select = el("select", { id, onchange: (event) => { state.values[name] = convert(event.target.value); changed(); } },
      options.map(([key, label]) => el("option", { value: key }, String(label))));
    select.value = value;
    return el("fieldset", {}, el("label", { htmlFor: id }, LABELS[name]), select);
  }

  function dates() {
    const parts = state.values.date.split(" to ");
    const part = (index, label) => {
      const id = `edit-date-${index}`;
      return el("fieldset", {}, el("label", { htmlFor: id }, label),
        el("input", { id, placeholder: "2026-03-25", value: parts[index] || "", oninput: (event) => {
          parts[index] = event.target.value.trim();
          state.values.date = parts[1] ? `${parts[0]} to ${parts[1]}` : parts[0];
          changed();
        } }),
        index ? null : el("small", {}, "A year, a month (2026-03) or a day."));
    };
    return el("div", { className: "pair" }, part(0, "Date"), part(1, "Until (optional)"));
  }

  function rows(name, add, blank, inputs) {
    const items = state.values[name];
    const redraw = () => { changed(); render(); };
    return el("fieldset", { "data-rows": name }, el("legend", {}, LABELS[name]),
      items.map((item, index) => el("div", { className: "row" },
        inputs(item, (value) => { items[index] = value; }),
        moveButton(items, index, redraw),
        el("button", { type: "button", title: "Remove", ariaLabel: "Remove", onclick: () => { items.splice(index, 1); redraw(); } }, "×"))),
      el("button", { type: "button", onclick: () => {
        items.push(typeof blank === "object" ? { ...blank } : blank);
        redraw();
        const added = [...document.querySelectorAll(`[data-rows="${name}"] .row`)].at(-1);
        added.querySelector("input").focus();
      } }, `+ ${add}`),
      hint(name));
  }

  function moveButton(items, index, redraw) {
    if (!index) return null;
    return el("button", { type: "button", title: "Move up", ariaLabel: "Move up", onclick: () => {
      items.splice(index - 1, 0, ...items.splice(index, 1));
      redraw();
    } }, "↑");
  }

  /* ---------- Images: shrunk here, sent when saving ---------- */

  function pictures(name) {
    const single = name === "logo";
    const target = state;
    const items = single ? [state.values.logo].filter(Boolean) : state.values.images;
    const redraw = () => {
      if (single) target.values.logo = items.at(-1) || null;
      changed();
      render();
    };
    const add = async (files) => {
      for (const file of files) {
        try {
          say(`Preparing ${file.name}…`);
          const item = await prepare(file, single);
          if (state !== target) return;
          items.push(item);
          redraw();
        } catch (error) {
          say(error.message, true);
          return;
        }
      }
    };
    const zone = el("label", { className: "drop" }, items.length && single ? "Drop another logo, or click to choose" : `Drop ${single ? "a logo" : "images"} here, or click to choose`,
      el("input", { type: "file", accept: "image/*", multiple: !single, onchange: (event) => add([...event.target.files]) }));
    zone.ondragover = (event) => { event.preventDefault(); zone.classList.add("over"); };
    zone.ondragleave = () => zone.classList.remove("over");
    zone.ondrop = (event) => { event.preventDefault(); zone.classList.remove("over"); add([...event.dataTransfer.files].slice(0, single ? 1 : undefined)); };
    return el("fieldset", {}, el("legend", {}, LABELS[name]),
      el("div", { className: "pictures" }, items.map((item, index) => el("figure", { style: "margin: 0" },
        el("img", { src: item.path || item.data, alt: "" }),
        el("div", {}, moveButton(items, index, redraw),
          el("button", { type: "button", onclick: () => { items.splice(index, 1); redraw(); } }, "Remove"))))),
      zone, hint(name));
  }

  const readAsData = (blob) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

  async function prepare(file, logo) {
    if (["image/svg+xml", "image/gif"].includes(file.type)) {
      if (file.size > 5e6) throw new Error(`${file.name} is over 5 MB. Try a smaller one.`);
      return { name: file.name, data: await readAsData(file) };
    }
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error(`${file.name} can't be read. Export it as JPEG or PNG first.`); });
    const scale = Math.min(1, (logo ? 600 : 1920) / Math.max(bitmap.width, bitmap.height));
    const canvas = el("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
    const context = canvas.getContext("2d");
    if (!logo) {
      context.fillStyle = "#fff"; // JPEG has no transparency
      context.fillRect(0, 0, canvas.width, canvas.height);
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, logo ? "image/png" : "image/jpeg", 0.86); });
    return { name: file.name, data: await readAsData(blob) };
  }

  // A file dropped beside the zone must not replace the page.
  for (const type of ["dragover", "drop"]) addEventListener(type, (event) => { if (state) event.preventDefault(); });

  /* ---------- Saving ---------- */

  function discard() {
    unsaved.delete(keyOf(state));
    open();
  }

  async function save({ view = false, force = false } = {}) {
    const saving = state;
    if (!saving || saving.saving) return;
    const key = keyOf(saving);
    const isNew = !saving.slug;
    const edits = saving.edits;
    saving.saving = true;
    say("Saving…");
    try {
      const { section, slug, base, values } = saving;
      const result = await request("/api/entry", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ section, slug, base, force, values }),
      });
      unsaved.delete(key);
      if (saving.edits === edits) {
        Object.assign(saving, result, { dirty: false });
      } else { // something was typed meanwhile: keep it, still to be saved
        Object.assign(saving, { slug: result.slug, base: result.base, count: result.count });
        unsaved.set(keyOf(saving), saving);
      }
      if (state !== saving) return;
      const path = `/${section}/${result.slug}.html`;
      if (isNew) history.pushState(null, "", path);
      await refresh(path);
      if (state !== saving) return;
      render();
      if (!saving.dirty) say("Saved");
      if (view && !saving.dirty) showPage();
    } catch (error) {
      if (state !== saving) return;
      say(error.message, true);
      if (error.status === 409) {
        document.querySelector(".editor-bar output").append(" ",
          el("button", { type: "button", onclick: discard }, "Load that version"), " ",
          el("button", { type: "button", onclick: () => save({ view, force: true }) }, "Keep mine"));
      }
    } finally {
      saving.saving = false;
    }
  }

  // Deletes the file of the entry in the form, then shows the section without it.
  async function remove({ force = false } = {}) {
    const removing = state;
    if (!removing || removing.saving) return;
    const { section, slug, base, values } = removing;
    if (!force && !confirm(`Delete "${values.title}"? This removes its file from content/${section}/.`)) return;
    removing.saving = true;
    say("Deleting…");
    try {
      await request("/api/entry", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ section, slug, base, force }),
      });
      unsaved.delete(keyOf(removing));
      if (state !== removing) { // another entry was opened meanwhile: only take this one off the list
        document.querySelector(`.entry[href="/${section}/${slug}.html"]`)?.closest("li").remove();
        return;
      }
      close();
      history.replaceState(null, "", `/${section}/`);
      await refresh(`/${section}/`);
    } catch (error) {
      if (state !== removing) return;
      say(error.message, true);
      if (error.status === 409) {
        document.querySelector(".editor-bar output").append(" ",
          el("button", { type: "button", onclick: discard }, "Load that version"), " ",
          el("button", { type: "button", onclick: () => remove({ force: true }) }, "Delete anyway"));
      }
    } finally {
      removing.saving = false;
    }
  }

  // Brings in the rebuilt list and entry without touching the form.
  async function refresh(path) {
    const response = await fetch(path);
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const main = document.querySelector("main");
    const list = main.querySelector(".list");
    const button = list.querySelector(".new-entry");
    update(() => {
      document.title = page.title;
      main.dataset.selected = page.querySelector("main").dataset.selected;
      list.replaceChildren(...[button].filter(Boolean), ...page.querySelector(".list").children);
      main.querySelector(".detail article")?.remove();
      main.querySelector(".detail").append(...page.querySelectorAll(".detail article"));
    });
  }

  // The page as visitors see it, with a way back to the form.
  function showPage() {
    close();
    detail().insertBefore(el("div", { className: "view-bar" }, el("button", { type: "button", onclick: () => open() }, "Edit this entry")), detail().querySelector("article"));
    detail().scrollTop = 0;
    update();
  }

  /* ---------- Start ---------- */

  toggle.addEventListener("click", () => {
    settings.edit = settings.edit === "on" ? "off" : "on";
    localStorage.setItem("edit", settings.edit);
    open();
  });
  document.addEventListener("page", () => open());
  addEventListener("keydown", (event) => {
    if (!state || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "s") return;
    event.preventDefault();
    save();
  });
  addEventListener("beforeunload", (event) => { if (unsaved.size) event.preventDefault(); });
  open();
})();
