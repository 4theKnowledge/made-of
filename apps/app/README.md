# Made Of app (Expo)

The universal Expo app for iOS, Android and web (runbook: `docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`). This is the early shell (T-0523), with four tabs:

- **Play:** the web home's composition with today's Link, live from the API.
- **Explore:** search, then an item's neighbourhood, with the recipe switcher.
- **Leaderboard** and **Account:** placeholders until the games and mobile sign-in arrive.

It's its own npm package for now, like `e2e/`. Phase 2 turns the repo into workspaces and moves the API contracts into a shared package.

## Run it

The Next app has to be running first (`just up` or `just dev`), because this app reads its `/api`.

```bash
cd apps/app
npm install
npx expo start          # press w for web, or scan the QR code with Expo Go
```

- **Phone (Expo Go):** install Expo Go, be on the same Wi-Fi as the PC, and scan the QR code. The app calls the API on the Metro host at port 3000 (e.g. `http://192.168.0.40:3000`). WSL needs `networkingMode=mirrored`, and Windows Firewall has to allow ports 8081 and 3000 on private networks.
- **If LAN doesn't work:** run `npx expo start --tunnel`, and set `EXPO_PUBLIC_API_URL` in `.env.local` to an address the phone can reach (see `.env.example`).
- **Web:** `npx expo start --web`. `/api/*` goes through a dev proxy (`src/app/api/[...path]+api.ts`) to the Next app, so there's no CORS.

## Checks

```bash
npm run typecheck
npx expo lint
```

## Layout

- `src/app/`: routes only (Expo Router). `(tabs)/` holds the tab screens, `item/[code].tsx` the item page, and `api/` the web dev proxy.
- `src/components/`: text, tiles, cards, the screen frame, and the tab bars (`app-tabs.tsx` native, `app-tabs.web.tsx` web header).
- `src/constants/theme.ts`: tokens copied from the web's `globals.css`. Keep them in step until the shared ui package exists.
- `src/lib/api.ts`: the read-only API client. Its types mirror `src/contract` at the repo root.
