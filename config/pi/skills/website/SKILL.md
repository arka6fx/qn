---
name: website
description: Build a website, landing page, portfolio, dashboard or small web app from a short brief, run it locally and check it in the headless browser. Use when the user asks to make, design, redesign or fix a website or web page.
---

# Building a website

Work in the folder the user is in, or a new folder they name. Never overwrite existing files without reading them first.

## 1. Pick the smallest stack that does the job

| Ask | Use |
| --- | --- |
| One page, a landing page, a portfolio | Plain `index.html`, `styles.css`, `app.js`. No build step |
| Several pages with shared layout | Plain HTML with one shared CSS file, or Astro if the user wants a framework |
| An app with state, forms, routes | Vite + React + TypeScript (`npm create vite@latest <name> -- --template react-ts`) |
| The folder already has a framework | Use what is there. Read `package.json` first |

Do not add a framework, a CSS library or a dependency the page does not need. Ask one question only if the brief leaves the purpose of the site unclear; otherwise decide and say what you chose.

## 2. Write it in small files

Write one file per tool call and keep each under about 200 lines: a long file in one call is slow and easy to get wrong. Order: the HTML structure, then the CSS, then the JavaScript.

Every page needs:

- `<!doctype html>`, `<html lang>`, a `<title>`, a meta description and `<meta name="viewport" content="width=device-width, initial-scale=1">`
- Semantic elements (`header`, `nav`, `main`, `section`, `footer`), one `h1`, headings in order
- `alt` text on images, labels on form fields, visible focus styles, buttons for actions and links for navigation
- Text contrast of at least 4.5:1, body text of 16px or more

Design rules that keep it from looking generic:

- Set colours, spacing and type sizes once as CSS variables in `:root`; use a spacing scale (4, 8, 12, 16, 24, 32, 48, 64, 96)
- One typeface family, two or three weights; line length of 60 to 75 characters for body text
- One accent colour, used for actions only. Neutrals carry everything else
- Layout with CSS grid and flexbox, mobile first, with `clamp()` for fluid type and spacing
- Real words: write the copy for this site. No lorem ipsum, no "Welcome to our website"
- Motion is short (150 to 250 ms), on `transform` and `opacity` only, and off under `prefers-reduced-motion`
- Support dark mode with `prefers-color-scheme` when it costs only a second set of variables

Images: use the user's files if they gave any. Otherwise use CSS gradients, inline SVG or solid blocks. Do not hotlink images from other sites and do not invent file names that do not exist.

## 3. Run it and check it

Start a server in the background and note its process id so you can stop it:

```bash
python3 -m http.server 4173 --bind 127.0.0.1 >/tmp/qn-site.log 2>&1 & echo $!   # plain HTML
npm run dev -- --host 127.0.0.1 --port 4173 >/tmp/qn-site.log 2>&1 & echo $!      # Vite
```

Then check the page with the `browser` tools (search for them if they are not loaded): open `http://127.0.0.1:4173`, read the accessibility snapshot, and resize to 390 wide and 1280 wide. With the `devtools` tools, read the console and the network list. Fix every console error, failed request, missing heading and unlabelled control you find, then check again.

A local model reads text only: it cannot see a screenshot. Judge the page from the snapshot, the console and the CSS, save a screenshot for the user, and say that the look itself is for them to confirm.

Stop the server you started (`kill <pid>`) before you finish, unless the user asked to keep it running.

## 4. Report

Say which files you made, how to open the site (the exact command), what you checked and what you did not. If the user wants it online, ask where before deploying anything: deploying is theirs to approve.
