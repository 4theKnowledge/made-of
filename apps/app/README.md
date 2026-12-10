# Made Of app (Expo)

The universal Expo app for iOS, Android and web (runbook: `docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`). This is the early shell (T-0523), with four tabs:

- **Play:** the web home's composition with today's Link, live from the API.
- **Explore:** every item A to Z (the web's Directory) with one search field that filters it and a letter index; then an item's neighbourhood, with the recipe switcher.
- **Leaderboard** and **Account:** placeholders until the games and mobile sign-in arrive.

It's its own npm package for now, like `e2e/`. Phase 2 turns the repo into workspaces and moves the API contracts into a shared package.

## Run it

The Next app has to be running first (`just up` or `just dev`), because this app reads its `/api`.

```bash
cd apps/app
npm install
npx expo start          # press w for web, or scan the QR code with Expo Go
```

- **Phone (Expo Go):** run `npm run start:tunnel` (`expo start --tunnel`) and scan the QR code: with the Expo Go app on Android, or the Camera on iPhone. The phone reaches everything through Metro, and the API goes through Metro's `/api` dev proxy, so no firewall changes are needed. This machine needs it because Windows treats the Wi-Fi as Public, and the WSL (Hyper-V) firewall blocks inbound by default, so a LAN QR code times out.
- **LAN instead (faster reloads):** allow inbound TCP 8081 into WSL from an admin PowerShell, then use plain `npx expo start`:
  `New-NetFirewallHyperVRule -Name ExpoMetro -DisplayName "Expo Metro (WSL)" -Direction Inbound -VMCreatorId '{40E0AC32-46A5-438A-A0B2-2B479E8F2E90}' -Protocol TCP -LocalPorts 8081 -Action Allow`
  A Public network profile may still block it; on your home Wi-Fi, setting the network to Private fixes that.
- **Combine:** the board needs `DEV_LOGIN_KEY` in `apps/app/.env.local` (the same value as the root `.env.local`) until the per-move endpoint is ungated; the dev proxy adds it for that route only, so it never reaches the bundle. Restart Metro after adding it.
- **Web:** `npx expo start --web`. `/api/*` goes through a dev proxy (`src/app/api/[...path]+api.ts`) to the Next app, so there's no CORS.

## Checks

```bash
npm run typecheck
npx expo lint
```

## Design

The app's design rules (sheets, menus, headers, tiles, lists, motion, checks) are in `docs/11_12_2026-APP-DESIGN.md`. Read it before building a screen.

## Layout

- `src/app/`: routes only (Expo Router). `(tabs)/` holds the tab screens, `item/[code].tsx` the item page, and `api/` the web dev proxy.
- `src/components/`: text, tiles, cards, the screen frame, and the tab bars (`app-tabs.tsx` native, `app-tabs.web.tsx` web header).
- `src/constants/theme.ts`: tokens copied from the web's `globals.css`. Keep them in step until the shared ui package exists.
- `src/lib/api.ts`: the read-only API client. Routes: each tab has its own stack under `src/app/(tabs)/(play|explore|leaderboard|account)/` with a shared `item/[code]` route; Link and Combine live in Play's stack (D19). `src/lib/now-playing.ts` + `components/now-playing-bar.tsx` drive the bar; `src/lib/cookies.ts` (`apiFetch`) keeps cookies on native. Its types come from `@made-of/contract` (`packages/contract`, a `file:` dependency; `metro.config.js` watches `packages/` and resolves its deps from this folder), and in development each response is checked against its schema with a console warning on mismatch.
- `src/lib/pictograms.ts`: item tiles draw the web's 32x32 pictograms with `react-native-svg`. They come from the API (`/api/pictograms/item/<name>`, then `/api/pictograms/kind/<code>`) and are cached in memory, not bundled, because admins edit them in the DB. The markup goes through a small allowlist parser that mirrors the web's sanitiser.

**Every screen has pull to refresh** (T-0558), games included: it reloads the server's view and never resets a game.
