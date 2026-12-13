# ThumbFeed

ThumbFeed is a web app that helps YouTube thumbnail designers collect, tag, and organize thumbnail ideas.

Designers save thumbnail examples into one gallery. They search and filter the gallery by niche, visual style, and colour. They put the best examples into boards (moodboards) and export a board as JSON. The site owner (admin) adds and curates the thumbnails. The app also connects to Pinterest and gives AI tools a safe way to read and edit the gallery.

The old name of the project was "ThumbVault". Some internal storage keys still use that name.

## What problems it solves

- Inspiration is spread over YouTube, Pinterest, and local folders. ThumbFeed puts it in one searchable place.
- A designer cannot remember why a thumbnail works. ThumbFeed stores notes, detected text, colours, emotion, and tags next to each image.
- Teams lose saved references. Boards keep groups of thumbnails and export to a file.

## Main features

| Area | What it does |
| --- | --- |
| Gallery | Masonry wall of thumbnails, 2 to 6 columns, search, niche/style/colour filters, sort by latest, popular, or random, infinite scroll |
| Detail view | Big image, zoom, colour codes, download as JPG or PNG, link to the source video or pin |
| Boards | Create boards, add thumbnails, export a board to JSON |
| Admin add | Upload files, paste URLs, pull from a YouTube channel or video, pull from Pinterest, optional Cloudflare R2 upload |
| Admin edit | Change title, creator, views, or image; delete one item or a whole category |
| Appearance | Glass style, blur, opacity, glow, wallpaper, custom background, performance mode |
| Pinterest | Connect a Pinterest account, choose boards, sync pins (read only), view them in a Pinterest workspace |
| MCP server | AI agents connect with OAuth 2.1 or an API key and use 28 tools to read and edit the gallery |
| Chrome extension | Grab the HD thumbnail of the YouTube video in the current tab |

For support pages, the app has About, Privacy, Terms, an extension guide, and a Pinterest guide.

## How it works (short version)

The browser loads a Next.js app. The app asks its own API routes for gallery data. Each API route checks the user's Firebase login token, checks the rate limit, validates the request, then reads or writes JSON files in the `data/` folder. If Cloudflare R2 is connected, the same data is copied to the bucket, and uploaded images are stored there too. Images are served through `/api/media/...`, which checks the key against an allowlist.

## Technology, in simple words

- Next.js 15 and React 18 build the screens and the API. TypeScript keeps the data shapes correct.
- Tailwind CSS and CSS variables control the look.
- Firebase handles Google sign-in. The server checks each token again, so the browser cannot fake an admin.
- JSON files on the server hold the app data. This keeps setup simple and needs no database server.
- Cloudflare R2 is file storage for images and a backup copy of the JSON data.
- Pinterest API v5 brings in pins. YouTube data comes from public YouTube pages, not an official API key.
- MCP (Model Context Protocol) lets AI tools such as Claude or ChatGPT use the gallery as a tool.

## Run it locally

You need Node.js 20 or newer. Check the exact engine in `package.json`.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

Other commands:

```bash
npm run build   # production build
npm start       # start the standalone build through server.js
npm run lint    # Next.js lint
npm run docs:check   # check documentation links and file references
```

A Firebase config is already in `firebase-applet-config.json`. For admin actions you must sign in with an email that is on the admin allowlist in the code. See [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).

## Configure it

Most settings are in the app UI: the gear icon opens Appearance, Account, Pinterest, and MCP tabs. The server settings live in `data/` JSON files and in environment variables.

Environment variables cover Cloudflare R2, MCP signing, and Pinterest credentials. Never commit real values. The names and safe examples are in [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md).

## Deploy it

The project builds a Next.js standalone server and starts it with `node server.js` on port 3000. `.dockerignore` and `.gcloudignore` exist, so a container or Google Cloud run is likely. The exact host is not recorded in the repo, so deployment is marked `Unverified`. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

Two things matter on any host: the `data/` folder must be writable and persistent, and the R2 credentials must be set for image uploads.

## Documentation

- [PROJECT_BRAIN.md](PROJECT_BRAIN.md) is for AI agents and new developers. It points to the right document for each task.
- [AGENTS.md](AGENTS.md) holds the rules for AI agents.
- [docs/](docs/) holds the full documentation set. Start with [docs/APP_OVERVIEW.md](docs/APP_OVERVIEW.md) or [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

If you are an AI agent: read `AGENTS.md` and `PROJECT_BRAIN.md` first, then only the files for your task.
