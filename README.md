# ACIDS website

The website of the ACIDS collective, generated from the Markdown files in `content/`.

- **Public site:** https://acids-ircam.github.io/acids-site/, published from the `main` branch.
- **Editing:** run the site on your computer, where it has an **Edit** button.

Both come from the same files and the same code. The previous version of the site is kept in the `legacy` branch.

## Edit the site

**The first time**

1. Install [Node.js](https://nodejs.org) (version 22 or later) and [git](https://git-scm.com). Nothing else is needed.
2. Get a copy of the site:

   ```sh
   git clone https://github.com/acids-ircam/acids-site.git
   cd acids-site
   ```

**Each time**

1. Get the latest version, then start the site:

   ```sh
   git pull
   npm run dev
   ```

2. Open http://localhost:4173 and click **Edit**, at the bottom left.
3. Click an entry to change it, or "+ New entry" to add one. **Save** (Cmd + S) writes it to your computer only. Tick *draft* to keep an entry off the public site; its text can still be read in this public repository.
4. Stop the site with Ctrl + C and publish your changes:

   ```sh
   git add content assets/entries
   git commit -m "Say what you changed"
   git pull --no-rebase
   git push
   ```

The public site updates a few minutes later. You can follow it in the [Actions tab](https://github.com/acids-ircam/acids-site/actions).

- **You can't push?** You need write access to the repository: ask an admin, or fork it and open a pull request.
- **git reports a conflict?** Someone changed the same lines. Open the file it names, keep the right version, remove the `<<<<`, `====` and `>>>>` lines, then `git add` it, commit and push.
- **The publication failed?** The previous version stays online. The Actions tab says which link or file is the problem.

To see the site exactly as it will be published, without the editor, run `npm run preview`.

## Content files

The editor covers the entries. The home text and the settings are changed directly in `content/site.md`.

- Home text, social links, menu position (`menu: side` or `menu: top`) and whether the background scrolls with the text (`background_scroll`), separation lines (`line: black`, `single`, `double` or `drawn`) and the speed of the background change (`fade_ms`) and how much lighter the background squares are (`lighten_percent`), and the font of the artist names (`artist_font: text` or `mono`): `content/site.md`
- Which sections are shown, and in which order: `sections` in `content/site.md` (news is hidden for now)
- Research: `content/research/*.md`, one file per paper, with `category: thesis`, `paper` or `conference`; the authors go in `composer`, and the list shows `place` (where it was published) when there is no `summary`
- Resources: `content/resources/*.md`, with `category: education` or `media`; the socials are the `links` in `content/site.md`
- News: `content/news/*.md`
- Works: `content/works/*.md`
- Technologies: `content/tech/*.md`
- Team members: `content/team/*.md`

Each section page lists its entries on the left: title, `composer` with the `date`, and one-sentence `summary` (just names for the team). Technologies also show their `type` as a `[tag]`. Clicking an entry opens it on the right.

Each content file uses frontmatter for structured fields such as `composer`, `date`, `location`, `place`, `files`, `media`, `type` and `technologies`.

Example work page:

```md
---
title: Project title
composer: Artist name
date: 2026-01-01
place: Venue / city
type: collaboration
technologies: [RAVE, AFTER]
files:
  - https://youtu.be/video-id
featured: true
---

Main text of the page, written in Markdown.
```

To add a new page, duplicate an existing Markdown file in the right `content/` folder, edit the frontmatter and body. YouTube, Vimeo and `.mp4` addresses in `files` or `media` are embedded automatically.

## RAVE

The RAVE tab runs RAVE models in the browser. Its source is in `rave/`: `app.html` (the page), `style.css`, `src/` (the audio engine and the drawings). It is the only part that needs extra packages, and only if you want to use it on your computer:

1. Run `npm run rave` once, and again after changing anything in `rave/src/`.
2. Put the models in `rave/models/<id>/`, or make `rave/models` a link to the folder that has them. They are about 30 MB each and are never committed.
3. Run `npm run dev` and open RAVE.

`rave/models.json` lists the models of the public site, in order: `id` is the name shown, `folder` the one in `rave/models/`. The preview also lists the other folders it finds. To change the public models:

1. Edit `id` and `folder` in `rave/models.json`, then run `npm run pack`. It writes one scrambled file per model to `rave/packs/` and fills in `file` and `size`.
2. Put these files online, on a host that allows requests from other sites. They are on Hugging Face, at the address given by `rave_models` in `content/site.md`: `hf upload <account>/<repository> rave/packs .`
3. Publish the site.

The scrambling only makes the files useless to someone who comes across them. It is not a real lock: the key is in the page's code. Without `rave_models`, the public site has no RAVE tab.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | The site with the editor, at http://localhost:4173. It rebuilds when a file in `content/` changes; reload the page to see it. After changing a file in `scripts/`, stop it and start it again. |
| `npm run preview` | The site as published, at http://localhost:4174/acids-site/ |
| `npm run rave` | Installs and bundles the RAVE app |
| `npm run pack` | Prepares the RAVE models to put online |
| `npm run build` | Writes the public site to `dist/` |
| `npm run check` | Looks for broken links, missing files, drafts and editor code in `dist/` |

## Publishing

`.github/workflows/publish.yml` builds, checks and publishes the site on every push to `main`. An admin has to turn it on once: Settings > Pages > Source: **GitHub Actions**. The address of the site (`/acids-site/`, or a custom domain) is picked up automatically.

## Editor

The preview has an **Edit** button, which is never part of the published site. With it on, entries open as a form, "+ New entry" adds one, drafts are listed and the display options are shown. Saving (Cmd + S) writes the Markdown file in `content/`, so changes still have to be committed. **Delete** removes that file, after asking; a file that was committed can be brought back with git.

- `images` are shown full width after the text; `logo` (technologies) in the top right corner. They are shrunk and stored in `assets/entries/`, as are `.mp4` videos added there (50 MB at most, not shrunk). Removing one from an entry leaves its file there.
- `draft: true` keeps an entry off the published site.
- The order of technologies is `tech_order` in `content/site.md`. Team members are sorted by last name.
