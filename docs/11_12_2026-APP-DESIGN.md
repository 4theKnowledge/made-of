# Made Of app: design spec

**Status:** live (started 11 Dec 2026, T-0576). This is the current rule set for the native app (`apps/app`, iOS and Android). Read it before building or changing an app screen, and update it in the same change as any new design decision.

How this relates to other docs:

- **Rules live here.** Each rule names the decision that set it (D = your call, C = Claude's call, both in the React Native port runbook, `docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`, sections 2 and 16). The runbook keeps the dated history, including choices later changed; this doc keeps only what's true now.
- **Trials** are marked *trial*: built to try on the phone, kept or dropped after you've played with them.
- **Web conventions** (copy, share previews, admin previews, Combine engine rules) stay in `docs/10_12_2026-WAYS-OF-WORKING.md`; they apply to the app too.
- **Code layout** is in `apps/app/README.md`.

---

## 1. Principles

1. **Composition parity with the website** (D12). Every screen keeps the web's content, grouping and order. Pixel alignment isn't a goal.
2. **Combine is as close to identical to the web as possible** (D12, C7): same copy, look, motion, feedback, sounds and flow. Deviate only where a phone needs it, or where a native surface is clearly better while the general UI/UX holds.
3. **Native surfaces over web ones** (D21). The app should feel like an iPhone or Android app, not a website in a frame.
4. **Phones only** (D18). No tablet, desktop, mouse, hover or keyboard work (D17). The Expo web build is a test harness, never a product.
5. **The server is the authority** (D14). The app never holds recipes, seeds, the RNG, daily answers or names of things the player hasn't found. Design around a round trip: affordances the server sends make the board feel immediate.

## 2. Surfaces

| Need | Use | Not |
| --- | --- | --- |
| Choices, pickers, details, lists of options, settings | **Bottom sheet** | A centred dialog or popover (D21) |
| Confirming something destructive or final | **Native alert** (system `Alert`) with the web's wording | A custom confirm sheet |
| A short list of actions or modes | **Native menu** (`@expo/ui` `MenuView`, SF Symbols on iOS) (C33) | A custom dropdown |
| Feedback during play (toasts, floats, the first-find card, ✓/✕) | **On the board**, as the web draws it (D21) | A sheet or alert |
| A connection problem, a rescued run, a load error | **Alert toast** at the top of the game area, over the content (C62) | An inline banner that pushes the layout down |
| A commitment gate (a daily's start) | **Start card** in place of the whole game area, as Link's (C27, C60) | A swipeable sheet, or a cover that leaves the list strip showing |
| Long reading (About, Privacy, Terms) | The web page in the **in-app browser** (C21) | A re-implementation |

**Sheets** (C46, D21):

- Grabber always visible. **No Close button**: swipe down or tap the dimmed background dismisses.
- Dismissing behaves exactly like cancel (a picker cancels the move; nothing is left half done).
- Each sheet answers VoiceOver's escape gesture (`onAccessibilityEscape`) and is `accessibilityViewIsModal`.
- A sheet whose content ends with a single "Done" that only closes it doesn't need the button either; keep "Done" only where the web's flow has it and it confirms something.
- Open at medium height when the content is short; allow large when there's a list or search. On small phones (under 760pt tall), a sheet whose content won't fit opens full height and scrolls (C47).
- Never squash the board: only the tutorial gets in-layout space; other prompts, such as "New to Combine?", are sheets.
- **Sheets keep their grabber visible.** A picker that needs an answer comes back if it's swiped away.
- **Choice tiles in a sheet are all the same size**: equal columns, one fixed height, and text clamped so nothing changes a tile's size.
- **Every sheet follows these rules,** the evidence and details sheets included: no Close, VoiceOver-modal, and the escape gesture closes it.

## 3. Navigation

- **Tabs everywhere** (D19): Play, Explore, Leaderboard, Account. Every page sits in a tab's stack; games open in Play's stack with the tab bar visible.
- **Explore is the Directory** (D22): every live item A to Z, one search field, pinned letter headers, a letter rail (C41). Exploring happens by moving between item pages.
- **Now-playing bar** (D19): above the tab bar on every page except that game's own screen; iOS 26 uses the tab bar's bottom accessory. Tap resumes; swipe down minimises to a chip.
- **Pages scroll under the tab bar and the now-playing bar on iOS** (T-0570): the strip around them is see-through; content is inset by the measured tab bar height. Android's bottom navigation stays opaque. Use the `Screen` frame; don't add your own bottom padding.
- **Tapping a tile opens its item page** everywhere (lists, bowtie, chain). Evidence and other secondary actions get their own clearly separate control (C44). No arrow buttons.
- **Pull to refresh on every screen** (T-0558), games included: it reloads the server's view and never resets a game.

## 4. Game screens

**Header** (D20, settled):

- Left: back. Centre: the mode as a native drop-down title. Right: a compact game-switch chip (glyph only) when the other game is in progress, then Combine's ⋮ More or Link's ? help, as native menus.
- **Combine's title menu** (C42, C61): Mode (Endless, Daily, with a check on the current one; Fast is retired), a Theme submenu (fixed on the daily; unseen themes show "• New"), and the tutorial. Picking switches at once; the run you leave stays active. Run actions (Restart, Share, End run) live in ⋮ More.
- **Combine's header subtitle** (D24, *trial*): "1,240 · Lv 3 · ▪▪▪" — score in bold mono, level, lives (the web's life glyph). Best isn't in the header; it's in ⋮ More → "Your scores" and the result sheet. Daily: "turns · N of M found". The score counts up and pulses on change; a lost life shakes and fades (skipped under Reduce Motion).
- **Link's header** (C35): "Daily Link #N ⌄" / "Free play ⌄", then the chip and ?.

**Combine board:**

- No outer frame around the board; cells keep their own outlines (T-0557, 11 Dec 2026). The history tray keeps its border but no type label ("N pull" is gone).
- **Hold, Recipes, Helpers** (D23, *trial*): three equal buttons, the mission buttons' height (40pt, 1.5 border, radius 5), each with an icon and a text label ("Hold 3/5", "Recipes", "Helpers"). Drag a tile onto Hold to hold it (the button lights up as a drop target; ✕ when full). Tap Hold for a sheet of held tiles; tap one to pick it up, then drag or tap a cell to place it.
- **Recipes sheet:** "Recipes · N", search over 12 recipes, grouped by ingredient (one-line sticky headers: tile, name, "goes into N"), recipes as a dense grid of partner → result chips; "New to find now" first. Shows what the web's recipe strip shows: recipes makeable now.
- **Mission row** (D24): full-width mission text with the progress bar to the next level; no level number or lives in it.
- No tip line outside the tutorial (C32, C6).
- **Alert toasts** (C62, T-0582): a game screen's alerts (couldn't reach the server, a run banked by an update, a load error) float just under the header, inside the safe area, over the content, and never move the layout. Tap or swipe up to dismiss. They hide after about 6 s (8 s for a rescued-run notice), except one that asks for a pull to retry, which stays until dismissed or the pull; a load error carries a Try again button. VoiceOver hears each (live region plus an announcement). Code: `AlertToast` in `screens/combine/toasts.tsx`.
- **The board sizes to the space left** (C63): the board area has no minimum height and clips rather than overflows, so anything taller above it (the coach card, a long mission) shrinks the board, never pushes the hold row or tray off the frame. Below 120pt the board isn't drawn.
- **Pickers** (C40): bottom sheets; option order comes from the engine (not alphabetical).
- **Menu info rows are enabled and open something** (score → Your scores, level → Journey, lives → How to play, things made → History). iOS greys disabled rows, so use one only when no action fits. On Android the section title is a muted row.
- **Drags never move the page.** Scrolling and pull-to-refresh pause while a finger is on a tile, a helper is armed or a tile is selected. Move by drag starts at once and lands on the cell under the finger.
- **Rank rows** (Link and Combine) follow the web's `.cbrankrow`: 1.5 ink border, 28pt mono rank, 12pt muted label up to two lines, chevron when tappable. Word states ("Sign in", "Saved") are 18pt.
- **Game result buttons sit side by side.** A long label takes the wider share of the row at the medium size rather than being cut off.
- **Link's title menu** holds "Today's puzzle", "Free play" and, in free play, "Pick a new pair".

**Daily intros** (C60, T-0582), Link's and Combine's, before the player commits:

- One pattern for both games (Link's start card): the start card takes the whole game area (Combine's list strip and board stay hidden until Start), centred body, then the main action in the bottom area as a large primary button with text buttons under it ("How to play", and Combine's "Not ready").
- Body, in order: a kicker with the day's number and short date ("Daily Combine #46 · Fri 11 Dec", the same number as that day's Link, `packages/core/src/combine/daily-number.ts`); the goal as a 30pt heavy headline ("Find the 8 core items"); one muted 15pt line on how it's scored; then, signed in, three boxed stat cells (the web's `.cb3`: day streak, best streak, yesterday).
- **Counts only.** A daily intro never shows, names or hints at the day's targets (Combine's core and bonus items); they appear on the board after Start.
- Once today is done, the same card shows the result ("You've played today's daily", the result line and cells) with Play endless as the main action and Share under it, instead of Start.
- Copy comes from `packages/core/src/combine/daily-intro.ts`, which the web's start sheet reads too, so the two say the same thing.

## 5. Tiles

- Tier colours and ink borders from `src/constants/theme.ts` (copied from the web's `globals.css`); pictograms from the API (`src/lib/pictograms.ts`).
- **Unknown things show only "?"** (no "Something new" caption, no name); VoiceOver reads "Unknown item". Never send or show the name of something undiscovered.
- **Selected or picked-up tile:** a calm pulsing accent ring (opacity 0.4↔1, about 900 ms) and a slight lift; Reduce Motion gets a static thick ring. Stops the moment the tile is placed or released.
- Adornments (discovery, mastery, first-find) follow the web's.
- Not-found pictograms draw as ink outlines so they read in dark mode (C28).
- Minimum touch target 44pt; chips in Combine are 36pt where the web's are 30px (C27).

## 6. Lists and grids

- **List rows** match the Directory's: 56pt minimum, 36pt tile, 12pt gap, 15/19 body name, hairline between rows (C41, C44).
- **Grids are centred** with equal side insets, sized from the measured width.
- **One search field** per list, filtering locally when the list is already loaded (C41).
- Sort items by tier, then name, unless the web orders them differently.
- Long groups fold after 5 with "+ N more" (only when that hides more than two), except where a scrolling column is the design (the bowtie, C39).
- Long lists are virtualised (`SectionList`/`FlatList`).
- **Item grids use the manifest tile** (`ManifestTile` in `screens/combine/manifest.tsx`, the web's `.cbmanifest`): the name sits inside the tile under the pictogram, in four equal columns sized from the measured width, with a ×N badge at the top right. History adds the web's search (shown above 16 items) beside A–Z / Newest.
- **A search field's Go key opens the best match:** exact name, then prefix, then substring.

## 7. Feedback: motion, haptics, sound

- **Motion** follows the web's timings (C31): fuse 300 ms, pop 420 ms with the web's overshoot, ship 380 ms, chain arcs, floats. Every animation runs on the UI thread (Reanimated) and has a Reduce Motion fallback.
- **Haptics** come from one map, `apps/app/src/lib/haptics.ts` (`FEEL`): add an event there rather than calling the haptics API directly. Light ticks for scrubbing and drag verdicts; stronger for discoveries and losses.
- **No app-wide sound or haptics switches** (C49): they're game settings (Combine's ⋮ More), and the phone's silent switch and system haptics setting cover the rest.
- **Settings sheets** show each choice as tiles that apply at once (no Done button), and there's no volume control: loudness is the phone's buttons. The active music tile shows a playing indicator, held still under Reduce Motion (C47).
- **Sound** (C16, C30, T-0575): the web's synth rendered offline to compressed samples by `scripts/render-combine-sfx.mjs` (requires ffmpeg); the same packs, palettes and music tracks as the web; the Sound switch mutes everything; music fades out (0.4 s) and pauses in the background and off the game screen, and fades back in (1.2 s) on return; sound follows the silent switch and mixes with the player's own music (C47); no microphone or background-audio permission.
- **Alerts are toasts, never inline.** Errors and notices ("Couldn't reach the server", rescues, warnings) float under the header and never shift the layout. They auto-hide unless they need an action, can be dismissed with a swipe or tap, and VoiceOver announces them.

## 8. Words, colour and type

- **Copy matches the web word for word** unless a decision says otherwise (C8, C9). Don't hard-code numbers in copy: read them from the constant that controls them (ways of working).
- Sentence case. No exclamation marks except where the web has them.
- Colours, spacing (`Spacing`), borders (`Border`) and fonts (Chivo, Chivo Mono) come from `src/constants/theme.ts`. Don't introduce new colours; if one's missing, add it to the tokens in step with the web.
- Dark mode is first-class: segmented controls use a grey thumb (C20).
- Dates show in the device's time zone (C25).
- **A heading never repeats its eyebrow.** Account's eyebrow stays "ACCOUNT" and its heading is a greeting: "Hi there!" for guests, "Hi, <first name>" when signed in.
- **A missing item shows the web's 404:** the eyebrow, the heading, familiar items and the modes.

## 9. Accessibility

- Everything tappable has an accessible label; tiles read their name (or "Unknown item").
- Screen-reader play works by tap-to-select, tap-to-combine, with announced results (D17).
- Reduce Motion is honoured everywhere (section 7).
- Text uses the system keyboard; no keyboard shortcuts (D17).
- **List rows read the name and the tier name** ("Iron ore, Natural"), and chain steps read "Step N of M: name, date".

## 10. Checking a change

- Typecheck (`npx tsc --noEmit -p .`) and `npx expo lint` in `apps/app`; an iOS export for anything that touches assets or native modules.
- Look at **390 and 375 wide, light and dark**, in the web harness (agents) — and say what can only be checked on a phone: gestures, haptics, sound, native menus and sheets, the tab bar and its accessory.
- Compare with the website at the same width for anything with a web counterpart.
- Note new decisions in the runbook's section 16 and fold the rule in here in the same change.
