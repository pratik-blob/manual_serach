# FixManual (product)

Web-first appliance → chat product. Catalog lives in SQLite via Node’s built-in `node:sqlite` (Postgres schema also provided for deploy). Answers only from linked manual pages.

## Quick start

```bash
cd product
npm run install:api
npm run db:init
npm run seed        # ~100 products + Mitsubishi OB245 pages
npm run seed:1000   # scale metadata to 1000+ products
npm start           # http://0.0.0.0:8787
```

Copy `api/.env.example` to `api/.env` and set `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) for Gemini answers. Without a key, answers use retrieval shaping only. `.env` is gitignored.

## Deploy on Render

1. Push this `product/` folder to GitHub.
2. In [Render](https://dashboard.render.com): **New → Blueprint** and select the repo (uses `render.yaml`), or **New → Web Service** and point at the repo.
3. Settings if not using the Blueprint:
   - **Root Directory:** leave as repo root (this folder)
   - **Build Command:** `npm run install:api && npm run seed && npm run seed:1000`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
4. Add env var `GEMINI_API_KEY` (and optional `GEMINI_MODEL`).
5. Optional: attach a persistent disk at `/var/data` and set `FIXMANUAL_DATA_DIR=/var/data` so chats/uploads survive restarts.

Eval:

```bash
cd product/api
npm run eval
```

Desktop wrap (after API deps installed):

```bash
cd product/desktop
npm install
npm start
```

## Layout

- `api/` — Express API, pipeline, SQLite DB
- `web/` — simple search → add → chat → history UI
- `ingest/` — seed scripts
- `eval/` — regression questions
- `desktop/` — Electron shell around the local web app

## Rules

- Index text + official source URL; do not ship manufacturer PDFs to clients
- User uploads stay private (`user_upload`)
- Pro-only topics blocked without steps
- Unknown / unrelated → `not_found`
