# A proper launch screen

Status: **Not started (12 Dec 2026).** We want the app's launch to look deliberate, not like a placeholder icon. This runbook records what's there today, what "proper" means, and the order to do it in. Nothing has changed in the app yet.

Task: T-0642. Design rules for the app live in `docs/11_12_2026-APP-DESIGN.md`; fold the decisions below into it when the work lands.

## 1. What it is today

- **The splash screen** comes from `expo-splash-screen`, configured as a plugin in `apps/app/app.json`:
  - the image is `assets/images/splash-icon.png`: the app icon's big-bang tile, a white star on lilac with an ink border and an offset ink shadow, 512 × 512, drawn at 120pt wide;
  - the background is the page colour: `#F2F3EF` light, `#121416` dark;
  - dark mode uses the same image.
- **How long it stays:** `apps/app/src/app/_layout.tsx` calls `SplashScreen.preventAutoHideAsync()` at start-up and `hideAsync()` once the Chivo fonts load (or fail). Then, on a first launch, the welcome cards show, otherwise Play.
- **Native, not over the air.** The splash image and colours are baked into the store build. Changing them needs a new build, and the store version (`1.0.1` today) goes up with it, which is also the runtime version OTA updates target.

## 2. What's wrong with it

1. **It's just the icon.** There's no name or wordmark, so it reads as a placeholder, not a brand moment.
2. **Dark mode loses the tile's shadow.** The ink offset shadow (`#111417`) sits on the dark background (`#121416`) and all but disappears. The ink border goes the same way, so the tile looks flat and slightly off-centre.
3. **The handoff jumps.** The splash hides as soon as fonts load, but Play then shows its own loading state while `/api/home` arrives. The player sees splash, then a half-empty Play, then the full Play.
4. **No asset made for the job.** The splash reuses a 512px export of the icon, so it gets no spacing tuned for a splash. Android 12+ draws the splash as a circle-masked icon and may crop the tile's corners and shadow.
5. **No check on what an OTA does at launch.** `expo-updates` can hold the splash while it checks for an update. How long it waits, and what the player sees meanwhile, hasn't been decided.

## 3. What "proper" means

- A splash made for the job, in the app's look: the big-bang tile plus the "Made Of" wordmark in Chivo ExtraBold, or the tile alone if the wordmark crowds a small screen. Separate light and dark artwork, with the dark tile's border and shadow in a colour that shows on `#121416`.
- A seamless handoff: the first frame the app draws matches the splash exactly, same position and size. It holds until Play's first data is in, or a short cap (about 1.5 s) runs out, whichever comes first, then eases out. Reduced motion gets a plain cross-fade.
- No blank or half-built frame between the splash and Play or the welcome cards.
- Android: a proper Android 12+ splash icon (a foreground layer that survives the circle mask), and the same handoff.

## 4. Phases

### Phase 1. The handoff (OTA, no store build)

1. Add a launch view drawn by the app, laid out to match the native splash exactly (same centred 120pt tile on the page colour). `_layout.tsx` hides the native splash under it as soon as fonts load, so the swap can't be seen.
2. Keep the launch view up until Play's `/api/home` answers (or errors) or about 1.5 s passes, then fade it out, about 200 ms ease-out. On a first launch, hand off to the welcome cards instead.
3. Decide the update check at launch (`expo-updates` `checkAutomatically` and `fallbackToCacheTimeout`): today's default, or check in the background and apply on the next launch. Don't hold the launch view for an update.
4. Exit criteria: on a cold start, light and dark, there's no visible jump from splash to app, and no half-empty Play frame.

### Phase 2. The artwork (needs a store build)

1. Owner supplies or approves the artwork: the tile, with or without the wordmark, plus light and dark variants. Export at 1024 px for iOS, and the Android 12 splash icon to Google's size and safe zone.
2. Point `app.json`'s `expo-splash-screen` plugin at the new images (`image`, `dark.image`, and the Android settings if they need their own icon).
3. Update Phase 1's launch view to draw the same artwork, so the handoff still matches.
4. Ship in the next store build (raise the store version), with an OTA for the matching launch view on that new runtime.
5. Exit criteria: the splash looks right on a small iPhone, a large one and an Android 12+ phone, in light and dark; the handoff from Phase 1 still matches.

### Phase 3. Optional flourish (OTA)

- A short animation as the launch view leaves: say, the star's points expanding, about 400 ms, skipped under reduced motion. Only if it doesn't delay Play.

## 5. Open decisions (owner)

1. Tile alone, or tile plus the "Made Of" wordmark?
2. The dark variant: lighten the ink border and shadow, or draw the tile without a shadow on dark?
3. Should the launch view wait for Play's data at all, or only cover the font load?
4. Update check at launch: keep Expo's default, or never block launch and apply updates on the next launch?
5. Which store build carries Phase 2? Bundle it with the next native change rather than cutting a build just for the splash.
