# Parliamo

Italian A2 tutor with a Persian interface. Installable web app (PWA) for phone and computer.

- `index.html`, `style.css`, `js/`: the app
- `bridge.js`: sign-in, saving and AI through Supabase
- `sw.js`, `manifest.webmanifest`: installing and offline use

Hosted with GitHub Pages (branch `main`, folder `/`). The key in `bridge.js` is the publishable one; data is protected by row level security. The Anthropic key lives only in the Supabase secret `ANTHROPIC_API_KEY`. Never put it in this repository.
