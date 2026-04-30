# ACIDS website

Static website generated from Markdown content.

## Edit content

- Global intro and links: `content/site.md`
- News: `content/news/*.md`
- Works: `content/works/*.md`
- Technologies: `content/tech/*.md`
- Media entries: `content/media/*.md`
- Team members: `content/team/*.md`
- Academic research: `content/academic-research.md`
- Teaching / conferences: `content/teaching-confs.md`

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

## Backoffice option

The simplest backoffice would be Decap CMS, formerly Netlify CMS. It would add an `/admin` page that edits these same Markdown files and commits changes to the repository, so the current content structure can stay as-is.

For Netlify, the lightweight setup would be:

- `static/admin/index.html` to load Decap CMS
- `static/admin/config.yml` to map News, Works, Tech, Medias and Team to the Markdown folders
- Netlify Identity + Git Gateway, or GitHub OAuth, for login

For now, Markdown remains the most direct workflow. Decap CMS is a good next step once the content model stabilizes.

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
