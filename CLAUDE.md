# Inkwell

iPad notes app (OneNote replacement). Plain HTML/CSS/JS home-screen web app, no build step.
README.txt has the full setup, file list and release steps.

## Rules
- `main` is live: GitHub Pages redeploys https://slowoff.github.io/inkwell/ about a minute after a push.
- Raise `VERSION` in `sw.js` whenever app files change, or iPads keep the old cached version
  (fix 1.40 -> 1.40.1, feature -> 1.41, big update -> 2.0). Add the release to the changelog list in `app/09-settings.js`.
- `app/*.js` are plain scripts loaded in number order that share one global scope. `core/` is pure code, loaded first.
- Old notes must keep working: convert old data when it loads.
- Database changes go in a new file in `supabase/migrations/`. The Supabase project holds real notes: never test against it.

## Tests
- `tests/run.sh` runs everything (unit, ESLint, browser tests); `tests/run.sh merge welcome` runs only those files.
- They use fake Supabase and Google servers.
- Needs `pip install playwright pillow python-docx reportlab` and
  `npm install --no-save --no-package-lock eslint@9.13.0 globals@15.11.0 acorn@8.14.0 acorn-walk@8.3.4`.
- GitHub pins Playwright 1.56.0. In a Claude cloud session, install the Python version that matches the preinstalled browser:
  `pip install playwright==$(cd /tmp && node -p "require('playwright/package.json').version")`.
