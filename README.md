# ACIDS website

Static website generated from Markdown content.

## Edit content

- Home text, social links, menu position (`menu: side` or `menu: top`) and whether the background scrolls with the text (`background_scroll`), separation lines (`line: black`, `single`, `double` or `drawn`) and the speed of the background change (`fade_ms`) and how much lighter the background squares are (`lighten_percent`), and the font of the artist names (`artist_font: text` or `mono`): `content/site.md`
- Which sections are shown, and in which order: `sections` in `content/site.md` (news and team are hidden for now)
- Research: `content/research/*.md`, with `category: paper` or `conference`
- Resources: `content/resources/*.md`, with `category: education` or `media`; the socials are the `links` in `content/site.md`
- News: `content/news/*.md`
- Works: `content/works/*.md`
- Technologies: `content/tech/*.md`
- Team members: `content/team/*.md`

Each section page lists its entries on the left: title, `composer` with the `date`, and one-sentence `summary` (or `role` for the team). Technologies also show their `type` as a `[tag]`. Clicking an entry opens it on the right.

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

To add a new page, duplicate an existing Markdown file in the right `content/` folder, edit the frontmatter and body, then run `npm run build`. YouTube links in `files` on works pages are embedded automatically; `media` can be a YouTube URL or an `.mp4`.

## Build

```sh
npm run build
```

The generated website is written to `dist/`.

## Local preview

```sh
cd dist
python3 -m http.server 4173
```

Then open `http://localhost:4173`.
