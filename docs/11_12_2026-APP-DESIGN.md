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
5. **Combine moves show at once; the server deals and keeps the record** (C94, T-0647; was D14, then C93). The app predicts a move from the board's recipes and shows it on the drop: the fuse, arcs, pop and ship never wait on the network. Only what the server alone decides arrives with its answer: the dealt tray, a new mission, game over, a level-up's helpers, and what a "?" in the picker turns into. A move the app can't predict waits as before, with the shimmer on the dropped tile. Names of things the player hasn't found still never show (the app holds some in its kit, so that's the UI's job). Architecture: `docs/runbooks/12_12_2026-COMBINE-PREDICTION.md`.

## 2. Surfaces

| Need | Use | Not |
| --- | --- | --- |
| Choices, pickers, details, lists of options, settings | **Bottom sheet** | A centred dialog or popover (D21) |
| Confirming something destructive or final | **Native alert** (system `Alert`) with the web's wording | A custom confirm sheet |
| A short list of actions or modes | **Native menu** (`@expo/ui` `MenuView`, SF Symbols on iOS) (C33) | A custom dropdown |
| Feedback during play (toasts, floats, the first-find card, ✓/✕) | **On the board**, as the web draws it (D21) | A sheet or alert |
| A connection problem, a rescued run, a failed action or refresh, a load error in something that still has content | **Alert toast** under the header, over the content (C62, C70): `toast.error(msg)` | An inline banner or error line that pushes the layout down |
| A screen with nothing to show (its load failed) | **Its own state in place**: `LoadState`'s line and Try again, or the 404 (C72) | A toast over an empty screen |
| An admin's site banner | **Site banner** pinned at the top of the app, under the status bar (C71) | A toast, or a card inside each screen |
| A commitment gate (a daily's start) | **Start card** in place of the whole game area, as Link's (C27, C60) | A swipeable sheet, or a cover that leaves the list strip showing |
| Long reading (About, Privacy, Terms) | The web page in the **in-app browser** (C21) | A re-implementation |

**Sheets** (C46, D21):

- Grabber always visible. **No Close button**: swipe down or tap the dimmed background dismisses.
- Dismissing behaves exactly like cancel (a picker cancels the move; nothing is left half done).
- Each sheet answers VoiceOver's escape gesture (`onAccessibilityEscape`) and is `accessibilityViewIsModal`.
- A sheet whose content ends with a single "Done" that only closes it doesn't need the button either; keep "Done" only where the web's flow has it and it confirms something.
- Open at medium height when the content is short; allow large when there's a list or search. On small phones (under 760pt tall), a sheet whose content won't fit opens full height and scrolls (C47).
- **A sheet that fits its content never runs off the screen** (T-0626): `Sheet` without snap points puts its content in a scroll view capped at the window less the safe areas and the sheet's top chrome, scrolling only when the content is taller, so its end is always reachable (Helpers at large text, Pull with the coach card). Don't nest a second fixed-height scroller in one; a list that needs its own scroller (search, pinned tools) uses snap points and a `flex: 1` list.
- Never squash the board: only the tutorial gets in-layout space; other prompts, such as "New to Combine?", are sheets.
- **Sheets keep their grabber visible.** A picker that needs an answer comes back if it's swiped away.
- **Choice tiles in a sheet are all the same size**: equal columns, one fixed height, and text clamped so nothing changes a tile's size.
- **Every sheet follows these rules,** the evidence and details sheets included: no Close, VoiceOver-modal, and the escape gesture closes it.

## 3. Navigation

- **Tabs everywhere** (D19): Play, Explore, Leaderboard, Account. Every page sits in a tab's stack; games open in Play's stack with the tab bar visible.
- **The tab bar is ours, not the system's** (T-0639): a full-width strip on the page colour with a 1.5pt ink rule on top, our own 24-unit line icons (Combine's two tiles and a plus for Play, a magnifier, a podium, a person), Chivo labels (bold ink on the current tab, medium muted otherwise), and the current tab's icon on an ink pill, as the web header's nav. No glass, no SF Symbols. Tapping the current tab goes back to its first page; switching tabs plays the `pick` haptic. Android hides it while the keyboard is up.
- **Explore is the Directory** (D22): every live item A to Z, one search field, pinned letter headers, a letter rail (C41). Exploring happens by moving between item pages.
- **Now-playing bar** (D19): on top of the tab bar on every page except that game's own screen (the tab bar reports its height; no system accessory since T-0639). Tap resumes; swipe down minimises to a chip.
- **Content stops above the tab bar** (T-0639, replacing T-0570's scroll-under): the bar is opaque, so pages inside the tabs have no bottom safe area of their own and pad only for the now-playing bar. Use the `Screen` frame; don't add your own bottom padding.
- **Tapping a tile opens its item page** everywhere (lists, bowtie, chain). Evidence and other secondary actions get their own clearly separate control (C44). No arrow buttons.
- **Pull to refresh on every screen** (T-0558), games included: it reloads the server's view and never resets a game.

## 4. Game screens

**Header** (D20, settled):

- Left: back. Centre: the mode as a native drop-down title. Right: a compact game-switch chip (glyph only) when the other game is in progress, then Combine's ⋮ More or Link's ? help, as native menus.
- **Combine's title menu** (C42, C61): Mode (Endless, Daily, with a check on the current one; Fast is retired), a Theme submenu (fixed on the daily; unseen themes show "• New"), and the tutorial. Picking switches at once; the run you leave stays active. Run actions (Restart, Share, End run) live in ⋮ More.
- **Combine's header subtitle** (D24, *trial*): "1,240 · Lv 3 · ▪▪▪" — score in bold mono, level, lives (the web's life glyph). Best isn't in the header; it's in ⋮ More → "Your scores" and the result sheet. Daily: "turns · N of M found". The score counts up and pulses on change; a lost life shakes and fades (skipped under Reduce Motion).
- **Link's header** (C35): "Daily Link #N ⌄" / "Free play ⌄", then the chip and ?.

**Combine board:**

- No outer frame around the board; cells keep their own outlines (T-0557, 11 Dec 2026).
- **Under the board, in order** (C65, revising D23; web the same): the board, then **History, Recipes, Helpers** as three equal buttons, then the **hold tray**, then the dealt tray. The hold tray sits right above the dealt tray so the two drag sources are together. There's no history strip above the board.
- **History, Recipes, Helpers buttons:** the mission buttons' height (40pt, 1.5 border, radius 5), each an icon, a text label and a pill count: "History N" (things had this run), "Recipes N", "Helpers N". The Helpers button turns Cancel while a helper is armed.
- **Hold tray** (C66): the old history strip's bordered box (1.5 border in the line colour, radius 4, 40pt tall). Every space shows as a full-size 34pt slot, dashed while empty (T-0656; was a slot per held tile and a "6/16" count, T-0654); tapping an empty one with a tray tile selected holds it. When the slots don't fit, the hold pages (T-0655): a page is as many whole slots as fit, with the next page's first peeking in at the edge; a swipe turns one page and snaps, with a light tick (`FEEL.page`); a newly held tile brings its page into view. While a tray or board tile is dragged over the hold, the hold turns to the page of the first free space, where a drop lands, and that space lights up (accent ring and tint, as the board's hovered square; T-0666). A thin 2pt scroll bar sits centred in the gap under the tray (40% of its width; the thumb is the visible share and follows the scroll), drawn outside the layout so nothing moves; no count or icon. In a paging hold a tile's drag starts only on vertical movement, so a sideways swipe pages. A lifted hold tile is drawn on a layer over the game area (the scroller clips its content) while the tile in the row hides until it lands or springs home. No hold sheet.
- **A board tile's card can act on it** (T-0628): long-pressing a tile on the board opens its item card with a row of the actions that apply to that tile right now, each with its uses left: Promote (only if it can be promoted, free, the primary button), Shore (only if it is crumbling and not already shored), Stash (only with a free hold slot), Move (picks the tile up, then tap where it goes) and Clear. Each closes the card and plays exactly the move the armed helper would. No row when the card opens from the collection, History or a recipe chip, after the run ends, or in the tutorial. The actions sit on one row that never wraps (T-0661): equal-width 40pt buttons, the label in bold with its count beside it in mono, muted; Promote is the filled one.
- **History is just looking** (C67): the History sheet (search, A–Z / Newest / Level, manifest tiles) opens item cards; it has no pull controls, and the item card has no Pull button. Its Level sort lists the highest level first, where the run is now (like the missions log, newest first), with "Earlier" last (T-0676). A long History or Pull opens at full height; its heading carries no explanation paragraph (Pull's kicker reads "Pull · N left"), and a sheet with fixed heights is capped at what the screen shows, so its list scrolls to the last row (T-0681).
- **Pull is a helper** (C67): in the Helpers sheet with its charge count, off when there are no pulls, the hold is full or nothing in history can be pulled (finished things never come back; a tool already in play isn't copied). Choosing it opens History in **pick mode**: kicker "Pull", heading "Pick something to pull into your hold", "Uses a pull and a turn. N pulls left; making new things earns more."; tiles that can't be pulled are locked; a tap pulls that item and closes the sheet.
- **Stash, never Pluck** (C68): players see "Stash" for the lift-a-tile-into-hold helper everywhere (labels, VoiceOver, tips, toasts, the tutorial). The engine's names (`pluck-hold`, `state.pluck`) stay.
- **Recipes sheet:** only what's new to find: recipes makeable now whose result isn't made yet, as a 2-up grid of "A + B → ?" chips under "New to find · N", with search past 12. No by-ingredient index and no already-made recipes; they were noise (T-0597, 11 Dec 2026).
- **Mission row** (D24): full-width mission text with the progress bar to the next level; no level number or lives in it.
- **Text in fixed-size boxes stops growing** (T-0627): the mission pills (40pt), the daily's bar (30pt) and the tile badges (×N, ✓) cap Dynamic Type with `maxFontSizeMultiplier` 1.2, so two lines always fit. Everywhere else text scales fully; a row of texts gives each `flexShrink: 1` and `minWidth: 0` or wraps, so nothing runs past its card.
- **Tutorial coach card** (C75, T-0600): a fixed height that never changes between steps. One header row ("8/11", back, step dots, an icon-only Lessons button, the step's Next / Next lesson / Start playing button, ×), then the tip at full width, at least two lines tall at the phone's text size (capped at 130%). It is never shrunk to fit (T-0636: iOS ignored the 85% floor and could make tips tiny); a tip that needs a third line at a large text size grows the card. Tips are 88 characters or fewer; a test enforces it, on the web too since the copy is shared. The lesson title lives in the Lessons list and the VoiceOver label. Restart a lesson from the Lessons list.
- **No chapter strip in the tutorial** (C77, T-0602): the progress strip is hidden for the whole tutorial except the Missions lesson, which teaches it (the web's rule since T-0464). The board takes the height.
- **The Journey sheet is compact** (T-0636): dense sheet padding, "This run · Level N" on one row with the lives, 56pt mission tiles, facts in two lines, tight cards and nav rows, so three missions and both nav rows fit without scrolling on a standard phone. Content-fit sheets cap their content 72pt below the safe area and scroll past that, so nothing is ever clipped.
- **The daily strip shows the list** (T-0643): in a daily run the strip above the board (40pt, as the endless missions row) holds today's core items as 32pt pictogram tiles without names; found ones dim with a ✓, and a tap opens the item's card. The ★ bonus tiles follow after a thin divider (★ badge until found) while core and bonus all fit the strip (T-0644); then the end chip shows the core count ("1/2 ›"). When they don't fit, the bonus drops out of the strip and the chip shows it instead ("★ 1/3 ›"). The chip opens the full list. Scrolls sideways only if a long core list overflows.
- **Streaks ride on the daily rows** (T-0641): Play's Daily Link and Daily Combine lines end with " · N-day streak" from 2 days on (completed days only: Link solved, Combine core list complete), signed in only. No streak cards on Play.
- **Play offers the Combine tutorial once** (T-0637): a "How to play Combine" row (lightbulb glyph) under Games, only while the tutorial is unseen on this device and account. It opens Combine straight into the tutorial (`tutorial=1`). Finishing, exiting or turning down the in-game nudge marks it seen and the row goes; the title menu stays the way back. No permanent help rows on Play.
- **The coach card in sheets** (C76, T-0601): a sheet shows the tutorial coach card only when the running step is about that sheet (`COACH` in sheets.tsx: Helpers for helper steps and Pull, History for pick and card steps, More for the Collection step, Recipes for its chip step, the choice sheet always, Collection always). A menu the player opens on their own stays a plain menu.
- **Journey sheet, endless** (C89, T-0610): the web's MissionJourney at the web's measured sizes (checked side by side at 390). "This run" (15pt regular), Level N (16 bold) with lives (mono 11, uppercase), "N more missions to Level N+1." (13, muted). Mission cards 6pt apart: 1.5pt ink border (red when 5 or fewer turns are left), radius 4, padding 8×10; name 14 bold with the reward in mono 10.5 uppercase; a 6pt turns-left bar with have/need. A make mission shows its item as a 72pt manifest tile (name inside), with the kind in mono and the fact in **three lines at most** beside it. The kind and fact are a plain column indented by the tile (the tile sits absolutely in the indent, centred), never a flex row or a width measured with `onLayout`: both left the fact running off the card on iOS (T-0616, T-0627). The name/reward and turns-left rows wrap rather than overflow: at large text sizes the reward drops under the name. Kind and ship examples are **one row of 72pt manifest tiles (names inside) that scrolls sideways**, so a card is never more than one tile row tall (T-0616; the app departs from the web's wrapping chips here to keep the sheet short). Then two bordered rows, Missions this run and Discoveries this run, opening pages inside the sheet; "‹ This run" goes back. Collection stays at the bottom in place of the web's Done.
- **Journey sheet missions** (C73, C74): each mission card carries the web's note ("Any cosmic counts, even one you've made before.", the finished-things and new-things notes) and, for kind and ship missions, "Ones you know:" with up to five examples in one sideways-scrolling row of manifest tiles; tapping one opens its detail card. The server picks the examples from what the player already knows (this run's finds, newest first, then the collection) and sends them as `affordances.missionExamples`; the app never filters a kind itself. Copy and rules live in `packages/core/src/combine/mission-examples.ts`, which the web reads too.
- No tip line outside the tutorial (C32, C6).
- **Alert toasts** (C62, T-0582): a game screen's alerts (couldn't reach the server, a run banked by an update, a load error) float just under the header, inside the safe area, over the content, and never move the layout. Tap or swipe up to dismiss. They hide after about 6 s (8 s for a rescued-run notice), except one that asks for a pull to retry, which stays until dismissed or the pull; a load error carries a Try again button. VoiceOver hears each (live region plus an announcement). Code: `AlertToast` in `screens/combine/toasts.tsx`.
- **The board sizes to the space left** (C63): the board area has no minimum height and clips rather than overflows, so anything taller above it (the coach card, a long mission) shrinks the board, never pushes the button row, hold tray or tray off the frame. Below 120pt the board isn't drawn.
- **Pickers** (C40, revised by T-0680): bottom sheets; unknown options ("?") come first in a random order, then the known ones A–Z (`displayOrder` in `choice-keys.ts`), fixed for as long as the picker is open. The order is display only: the server deals, and a pick goes back by its live index. They open in the same frame as the move that opened them, and their cards are quarters of the sheet's own row (a 25% cell padded by half the gap, the card square inside; T-0668), so exactly four fit whatever the sheet's inset, never measured, so nothing jumps or flashes while the sheet opens (T-0648, T-0662). **In any sheet, size from the screen, not a measurement**: a layout pass while a native sheet opens can report a width wider than the screen. Where a sheet does measure (recipe chips, the daily list's tiles, the sound tiles), a width wider than the screen is ignored. **The cards keep the order they opened in** (T-0664): the picker opens from the phone's prediction and the server's answer can reorder the hidden options, so later lists are laid out in the first order, and a pick names its option (output or ?, ingredients, occurrence), mapped to the server's order once it has answered; a card never moves under a finger or picks a different item. **Every option gets its own card**, "?" ones included: a promote's 36 "?" cards show the size of the prize. A picker taller than the screen opens full height and scrolls (T-0648).
- **Menu info rows are enabled and open something** (score → Your scores, level → Journey, lives → How to play, things made → History). iOS greys disabled rows, so use one only when no action fits. On Android the section title is a muted row.
- **A dragged tile is at least board size and shows its name above it** (T-0650). Lifted, a tile grows to 1.12× a board cell at least (a hold tile, 34pt at most, grows to match; tray tiles are already bigger), and a dark name tag rides 8pt above it, clear of the finger (160pt wide at most; a long name wraps at spaces onto up to three centred lines, growing upward, T-0652), outside the tile's scale so it reads the same at any size. The tray, the hold and Move's drag on the board all do this. The tag also says where the tile would land (T-0651): green with ✓ over a good drop, red with ✕ over a refused one, with a small pop as it changes; no badge on the tile.
- **Where a tile lands stands out from where it could land** (T-0660). Candidates (drop targets, helper targets, hints) get a thin 1.5pt accent outline: dashed over an empty square, solid just outside a tile; never a thick ring, never a glow. The square under a dragged tile (any drag: tray, hold or Move) is tinted with the accent, ringed 3pt, glows and grows 6%, and its candidate outline hides. Move shows a half-faded copy of the dragged tile in the empty square it's over; tray and hold drags already preview the result in each square. Move's candidates are the tiles until a source is picked, then (and during a drag) the empty squares and the tiles it combines with (T-0665; the affordances' `onOk["board:i"]`, sent while a Move is left); a Move onto a tile combines if a recipe fits (T-0663), and a Move drag's name tag shows ✓/✕ as tray drags do. Crossing onto a new square, or onto the hold, gives a light tick (`FEEL.over`).
- **Drags never move the page.** Scrolling and pull-to-refresh pause while a finger is on a tile, a helper is armed or a tile is selected. Move by drag starts at once and lands on the cell under the finger.
- **Rank rows** (Link and Combine) follow the web's `.cbrankrow`: 1.5 ink border, 28pt mono rank, 12pt muted label up to two lines, chevron when tappable. Word states ("Sign in", "Saved") are 18pt.
- **Game result buttons sit side by side.** A long label takes the wider share of the row at the medium size rather than being cut off.
- **Link's title menu** holds "Today's puzzle", "Free play" and, in free play, "Pick a new pair".

**Daily intros** (C60, T-0582), Link's and Combine's, before the player commits:

- One pattern for both games (Link's start card): the start card takes the whole game area (the board stays hidden until Start), centred body, then the main action in the bottom area as a large primary button with text buttons under it ("How to play", and Combine's "Tutorial" and "Not ready"). Combine's daily intro shows today's core tiles and the ★ bonus row under the scoring line, not tappable until Start (T-0640).
- Body, in order: a kicker with the day's number and short date ("Daily Combine #46 · Fri 11 Dec", the same number as that day's Link, `packages/core/src/combine/daily-number.ts`); the goal as a 30pt heavy headline ("Find the 8 core items"); one muted 15pt line on how it's scored; then, signed in, three boxed stat cells (the web's `.cb3`: day streak, best streak, yesterday).
- **Counts only.** A daily intro never shows, names or hints at the day's targets (Combine's core and bonus items); they appear on the board after Start.
- Once today is done, the same card shows the result ("You've played today's daily", the result line and cells) with Play endless as the main action and Share under it, instead of Start. Play endless (here and on the result sheet), and the Combine screen opened with no theme, go to the endless theme last played on the device (T-0659), so the run in progress resumes; Everything only when there is none.
- Copy comes from `packages/core/src/combine/daily-intro.ts`, which the web's start sheet reads too, so the two say the same thing.

## 5. Tiles

- Tier colours and ink borders from `src/constants/theme.ts` (copied from the web's `globals.css`); pictograms from the API (`src/lib/pictograms.ts`).
- **Unknown things show only "?"** (no "Something new" caption, no name); VoiceOver reads "Unknown item". Never send or show the name of something undiscovered.
- **Selected or picked-up tile:** the accent glow (below) and a slight lift; Reduce Motion holds the glow still. Stops the moment the tile is placed or released.
- **Focus, selection and drop targets glow; borders never thicken** (T-0649). A thicker border shifts what's inside and around it. Use `Glow` (`apps/app/src/components/glow.tsx`): a halo drawn outside the view as box shadows, which take no space. It blooms in (about 180 ms, a small overshoot), then breathes (opacity 0.55↔1, about 1.1 s each way); Reduce Motion holds it still at full strength. A state a drag drives (the hold tray under a dragged tile) fades it with `level` instead of breathing. The tutorial's focus uses it too: the spotlight round a zone (`Spot`) and the guided board cell and tray tile. A border may change colour with state, never width.
- Adornments (discovery, mastery, first-find) follow the web's.
- **Crumbling tiles look it** (T-0614), as the web's `.cbc.crumbling`: the tier fill 85% of the way to grey, the whole tile at 0.6 opacity, and faint diagonal ink hatching (8% ink, every 7pt), with the red countdown badge. A shored tile, or one already crumbling away, drops the look.
- Not-found pictograms draw as ink outlines so they read in dark mode (C28).
- Minimum touch target 44pt; chips in Combine are 36pt where the web's are 30px (C27).

## 6. Lists and grids

- **List rows** match the Directory's: 56pt minimum, 36pt tile, 12pt gap, 15/19 body name, hairline between rows (C41, C44).
- **Grids are centred** with equal side insets, sized from the measured width.
- **One search field** per list, filtering locally when the list is already loaded (C41).
- Sort items by tier, then name, unless the web orders them differently.
- Long groups fold after 5 with "+ N more" (only when that hides more than two), except where a scrolling column is the design (the bowtie, C39).
- Long lists are virtualised (`SectionList`/`FlatList`).
- **Item grids use the manifest tile** (`ManifestTile` in `screens/combine/manifest.tsx`, the web's `.cbmanifest`): the name sits inside the tile under the pictogram, in four equal columns sized from the measured width, with a ×N badge at the top right. History adds the web's search (shown above 16 items) beside A–Z / Newest. The daily list (result sheet, journey sheet, daily intro) is short, so it centres its rows and takes three columns when it has three items or fewer; a tile that wide (96pt or more) scales its pictogram, name and padding with its width (T-0670). History keeps four dense columns. The endless end-of-run sheet uses them too (T-0677): Most made as three centred tiles with their ×N, and the newest eight discoveries in two rows of four with "and N more" under them. Its stats are what was reached (Level or Chapter), then missions done or things made, then new discoveries, and a new best is an accent badge under the score.
- **A search field's Go key opens the best match:** exact name, then prefix, then substring.

### Admin screens (Phase 4b, D16)

- **Entry:** an "Admin" row on Account, in its own group, shown only to admin accounts. It opens a hub list: Review queue, Feedback, Banners, Combine daily, Items, Share and email previews, Audit log. Admin pages sit in the Account stack (no nested stack, so one header) with a blank title, like run history.
- **Calls:** every admin request goes through `apps/app/src/lib/admin.ts` (`adminGet`, `adminWrite`). Nothing admin is cached on the device.
- **Admin asks for Face ID** (passcode fallback): before a write, once per 4.5 minutes, and before any admin screen loads once 15 minutes have passed since the last check (the short admin session). A build without the module refuses writes with "Admin changes need the latest app build."; reads still work.
- **Forms with text fields open in a page sheet** (grabber, no Close button, its own toast host) so the keyboard behaves; detail views without fields use the bottom sheet.
- **Dates are typed** as `YYYY-MM-DD HH:MM` in the phone's time zone (no date-picker dependency); a bad date shows an error by the field.
- **Errors are toasts** in the web admin's words ("Update failed: <code>"); local failures (Face ID cancelled, old build) show their plain message.
- **Publishing an item toasts "<Name> is live." with Undo.**
- **The phone stays the quick tool:** links, recipes, pictograms, item delete, Combine daily setup, day pins and hand-picked lists are edited on the website; each screen says so and opens the page there.

## 7. Feedback: motion, haptics, sound

- **Motion** follows the web's timings (C31): fuse 300 ms, pop 420 ms with the web's overshoot, ship 380 ms, chain arcs, floats. Every animation runs on the UI thread (Reanimated) and has a Reduce Motion fallback. **Dragged tiles don't bounce** (T-0657): picking one up swells it with a 150 ms ease-out, and a tile going home glides on a critically damped spring (damping 33, stiffness 260), no overshoot.
- **Haptics** come from one map, `apps/app/src/lib/haptics.ts` (`FEEL`): add an event there rather than calling the haptics API directly. Light ticks for scrubbing and drag verdicts; stronger for discoveries and losses.
- **No app-wide sound or haptics switches** (C49): they're game settings (Combine's ⋮ More), and the phone's silent switch and system haptics setting cover the rest.
- **Settings sheets** show each choice as tiles that apply at once (no Done button), and there's no volume control: loudness is the phone's buttons. The active music tile shows a playing indicator, held still under Reduce Motion (C47).
- **Sound** (C16, C30, T-0575): the web's synth rendered offline to compressed samples by `scripts/render-combine-sfx.mjs` (requires ffmpeg); the same packs, palettes and music tracks as the web; the Sound switch mutes everything; music fades out (0.4 s) and pauses in the background and off the game screen, and fades back in (1.2 s) on return; sound follows the silent switch and mixes with the player's own music (C47); no microphone or background-audio permission.
- **Alerts are toasts, never inline.** Errors and notices ("Couldn't reach the server", rescues, warnings, a failed save) float under the header and never shift the layout. They auto-hide unless they need an action, can be dismissed with a swipe or tap, and VoiceOver announces them.
- **One toast host for the app** (C70). Raise a toast with `toast.error(msg)` or `toast.show(msg)` from `lib/toast.ts`; pass `action` for a Try again, or `sticky` for one that asks for a pull. Never draw your own error line. One toast shows at a time. A screen with its own frame renders `ToastAnchor` so toasts clear its header (`Screen` already does). A native sheet covers the root host, so a sheet that raises toasts mounts `<ToastHost inSheet />` and dismisses its toast when it closes. Combine still uses its own controller with the same look (C62) until it moves onto the host.
- **What stays inline** (C72): a screen with nothing to show keeps its `LoadState` (or 404) in place; a form field's error sits by the field inside its sheet; a control whose label is the retry (Link's rank row "Couldn't save the result. Try again") stays a control.
- **The site banner** (C71) is a static strip at the very top of the app, drawn once by the root layout under the status bar, on every screen except Combine's (as the web). Screens sit below it. Only a dismissible banner has ×, and dismissal is remembered per banner on the device. Screens don't draw it; their pull-to-refresh calls `refreshBanner()`.

- **Big moments get their own sound and haptic, one per turn** (T-0674). The rarer the moment, the bigger it feels: a find (`discover`), a first-ever find (`unlock`, with a heavier follow-up thump), a daily list item (`tick`, a two-note check that climbs a step with each item found), a bonus (`star`, a high glint and a light-light-medium sparkle), a mission (`mission`, root-fifth-octave), a chapter (`age`), and the daily's core list complete (`complete`, a run up to a held D chord and a roll of haptics). When a turn holds several, only the biggest plays (complete > chapter > mission > list item > bonus > first find > find), with the first find's flash. The sounds live in the website's synth (`src/combine/audio/sfx.ts`, built on D so they sit in either palette) and are rendered for the app; haptic patterns are `then` steps in `lib/haptics.ts`. The sound sheet only lets players hear how the packs differ (a tap on a pack plays it); the moments are heard in play. Game over adds a soft warning haptic.

## 8. Words, colour and type

- **Copy matches the web word for word** unless a decision says otherwise (C8, C9). Don't hard-code numbers in copy: read them from the constant that controls them (ways of working).
- Sentence case. No exclamation marks except where the web has them.
- Colours, spacing (`Spacing`), borders (`Border`) and fonts (Chivo, Chivo Mono) come from `src/constants/theme.ts`. Don't introduce new colours; if one's missing, add it to the tokens in step with the web.
- Dark mode is first-class: segmented controls use a grey thumb (C20).
- Dates show in the device's time zone (C25).
- **A heading never repeats its eyebrow.** Account's eyebrow stays "ACCOUNT" and its heading is a greeting: "Hi there!" for guests, "Hi, <first name>" when signed in.
- **A missing item shows the web's 404:** the eyebrow, the heading, familiar items and the modes.

- **Brand: icon, splash and tagline** (T-0671). The tagline is "Discover what the universe is made of." everywhere it appears: the Play screen, the web header, the emails, link previews and `llms.txt`. The icon is the Lineage mark: three tiles (coral, amber, lavender) cascading back to a white starburst, with ink borders and the tiles' offset shadow, on the cream ground (#F2F3EF; Android's adaptive background matches it). The splash is a single image of the mark, "Made Of" and the tagline (`splash-icon.png`, and `splash-icon-dark.png` with light type), 260pt wide on the app's own backgrounds. The native splash can only centre one image on a colour, so the words are part of the image. The source SVG and the four directions that were considered are on the design canvas "Made Of: app icon and splash". The splash stays up until fonts are loaded and Play has its data (`lib/home-prefetch.ts`), never longer than 1.5s, so Play opens whole instead of popping its starters and badges in (T-0673).

- **Mission titles come from one shared function** (`missionTitle` in `packages/core/src/combine/mission-examples.ts`, T-0679), so the web and the app say the same thing, short enough for the mission button: "Make salt", "Make 2 elements" / "Make an element", "Make 2 living things", "Make 2 kinds of energy", "Make 2 finished things", "Make a chain", and "Discover 3 things" for things not yet made this game (the game's own word for that moment). Players don't see the word "run" in mission copy; it says "game".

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
