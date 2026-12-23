# ACIDS website

Static website generated from Markdown content.

## Edit content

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

To add a new page, duplicate an existing Markdown file in the right `content/` folder, edit the frontmatter and body, then run `npm run build`. YouTube, Vimeo and `.mp4` addresses in `files` or `media` are embedded automatically.

## Build

```sh
npm run build
```

The generated website is written to `dist/`.

## Local preview

```sh
npm run dev
```

Then open `http://localhost:4173`. It rebuilds when a file in `content/` changes; reload the page to see it. After changing a file in `scripts/`, stop it and start it again.

## Editor

The preview has an **Edit** button, which is never part of the published site. With it on, entries open as a form, "+ New entry" adds one, drafts are listed and the display options are shown. Saving (Cmd + S) writes the Markdown file in `content/`, so changes still have to be committed. **Delete** removes that file, after asking; a file that was committed can be brought back with git.

- `images` are shown full width after the text; `logo` (technologies) in the top right corner. They are shrunk and stored in `assets/entries/`, as are `.mp4` videos added there (50 MB at most, not shrunk). Removing one from an entry leaves its file there.
- `draft: true` keeps an entry off the published site.
- The order of technologies is `tech_order` in `content/site.md`. Team members are sorted by last name.
