# Yatra — Heritage Route Digital Guide

A mobile-friendly Jaipur heritage guide backed by an Express API and SQLite. Visitors can create accounts, browse routes and landmark stories, save places across sessions, and record story, audio, and camera interactions. Administrators can manage routes and landmark content, upload images, and review engagement analytics.

## Run locally

Requirements: Node.js 22.5 or later.

```powershell
npm ci
$env:ADMIN_EMAIL = "guide@example.com"
$env:ADMIN_PASSWORD = "Use-a-unique-password-of-12-characters-or-more"
$env:SESSION_SECRET = node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
npm start
```

Open `http://localhost:3000`. New accounts are visitors. The first configured administrator is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD` at startup; later starts do not replace that account's password. Set a different email if the configured address already belongs to a visitor.

For the VS Code **Go Live** preview, keep `npm start` running on port `3000`, then open the workspace-root `index.html` with Live Server (usually port `5500`). The development server accepts credentialed requests only from localhost origins for this preview. The full-stack app remains available directly at `http://localhost:3000`.

Data is stored in `data/heritage.sqlite`; uploaded images go to `data/uploads/`. Override these paths with `DATABASE_PATH` and `UPLOAD_DIR`. Do not expose or commit production secrets or the data directory.

## Deploy

The included [render.yaml](./render.yaml) configures a Node web service, health check, persistent disk, generated session secret, and administrator credentials supplied during setup. Review the plan and disk cost in the hosting dashboard before deploying. For another host, provide `NODE_ENV=production`, a strong `SESSION_SECRET`, `ADMIN_EMAIL`, and an `ADMIN_PASSWORD` of at least 12 characters. Mount persistent storage for both the SQLite database and uploaded images.

Run one app instance when using the local SQLite database. Horizontal scaling requires a shared database and shared session storage. Back up the SQLite file and uploaded images together.

## Structure

- `public/index.html`, `public/app.js` — responsive guide interface and client-side API integration.
- `server.js` — HTTP API, sessions, authentication, authorization, validation, uploads, and analytics.
- `src/database.js` — SQLite schema and initial Jaipur route/story data.
- `src/session-store.js` — persistent Express sessions stored in SQLite.
- `tests/server.test.js` — API, authorization, validation, and account-flow tests.

## Security and operations

- Passwords use bcrypt hashing and are limited to 72 UTF-8 bytes; visitor registration cannot assign administrator privileges.
- Admin credentials are provisioned through environment variables, not a public registration option.
- Sessions use HTTP-only, same-site cookies; state-changing API requests require a session CSRF token.
- Registration and sign-in are rate limited. Uploaded images are size-limited, signature-checked JPEG, PNG, or WebP files.
- The default CSP permits the existing Google Fonts and Unsplash assets. Self-host these assets before removing those external origins from the policy.
- Configure backups, retention, privacy notices, consent, and institution-approved historic content before public production use.

## Current product boundaries

The Jaipur map is an illustrative route map, not turn-by-turn navigation. Camera stories display narrative overlays on a live camera background; they are not world-tracked 3D AR. Narration uses browser speech synthesis. The included deployment file is setup configuration, not a live deployment.

## Verify

```powershell
npm test
npm run check
npm audit
```
