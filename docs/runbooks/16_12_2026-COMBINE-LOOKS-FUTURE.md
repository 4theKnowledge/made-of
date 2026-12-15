# Combine looks: seasonal, earned and bought

Status: deferred (16 Dec 2026, T-0803; owner decisions added T-0805). Planned, not started. Nothing here is built yet. Section 8 lists what is decided and what is still open; phase C needs the list of earned looks and phase D needs a pricing choice.

## 1. What exists today

Combine has 17 tile looks, picked from the game menu's Look sheet (T-0797, T-0799, T-0800, T-0801, T-0804, T-0806), each with its own effects (T-0798); four of them join touching tiles on the board (T-0808). The design is in `docs/11_12_2026-APP-DESIGN.md` under "Look" and "Look effects".

- **Looks are data.** They live in `packages/core/src/combine/looks.ts` (`LOOKS`, `lookFor`, `tierStyle`, `lookFx`). Each look sets colours, an optional pattern, mark, gradient, gloss, studs, tilt, effects and how it joins its neighbours.
- **The test guards every look.** `looks.test.ts` checks name contrast, that the tiers stay apart, and that a tier mark is visible. Any new look must pass it, seasonal ones included.
- **The pick is device-only.** It's stored in the `tileLook` device setting (`apps/app/src/lib/settings.ts`). The server knows nothing about looks.
- **All looks are free and always available.** There are no unlocks, no dates and no purchases.
- **App only.** The web's game is frozen (T-0727) and draws Classic.

## 2. Principles

1. **Cosmetic only.** A look never changes scoring, dealing or anything the engine reads. Looks need no `ENGINE_VERSION` or `ENGINE_REVISION` bump, ever. If a look idea needs the engine, it isn't a look.
2. **The server owns who has what** (hard rule: entitlements are enforced on the server). Which looks a player may use is decided and stored on the server. The app only shows what the server allows. Picking a locked look on a modified app must still draw Classic, because the server's list is what the app checks.
3. **Some of today's looks will most likely be earned** (owner, 16 Dec 2026; which ones is open). Classic and a few others stay free for everyone. A look a player already uses when it becomes earned is granted to them (`source='grant'`), so nobody loses the look they play in.
4. **Ask before money.** Pricing, paid looks and any change to what is public need the owner's yes first (CLAUDE.md).
5. **Store rules for digital goods.** In the iOS and Android apps, anything bought for money that unlocks content must go through Apple's and Google's in-app purchase, so every pricing option in section 6 assumes store purchase in the app.
6. **Every look passes the readability test.** Seasonal and paid looks get no exception from `looks.test.ts`.
7. **No child data.** If looks ever reach child profiles, unlocks are stored without anything about the child beyond what the profile already holds.

## 3. Phase A: the pick follows the account

Prerequisite for B, C and D: once looks can be earned or bought, the pick and what you own must survive a reinstall and a second device.

1. Add a per-user `combine_look` (text, nullable) to the user's settings on the server, or a small `user_settings` row if none fits. Migration via `npm run db:generate`.
2. `GET`/`PUT /api/combine/look`: returns `{ look, owned: LookId[] }`; `PUT` accepts only a look in `owned`. Zod schemas in `packages/contract`.
3. The app reads it on sign-in and on pull-to-refresh, writes on pick, and keeps the device setting as an offline cache. When the two disagree, the server wins.
4. `owned` is the free list for now. Phases B to D add to it.

Exit criteria: the pick survives a reinstall; a contract test covers `PUT` refusing a look not in `owned`.

## 4. Phase B: seasonal looks

Looks that appear for a window each year, such as Snow (December), Spooky (late October) or Blossom (spring).

1. **Catalogue.** Seasonal looks are data in `looks.ts` like the others, plus a `season` field: `{ from: "MM-DD", to: "MM-DD" }`. A window may wrap the year end.
2. **The server decides the season.** `owned` includes a seasonal look only inside its window, using server time. It never uses device time, so a player can't unlock one by changing their phone's clock.
3. **After the window it goes away until next year** (owner, 16 Dec 2026). A player using it falls back to the look they had before, or Classic, at the next launch, and it comes back for everyone in next year's window.
4. **Sheet.** Seasonal looks sit first in the Look sheet with a small "Until 6 Jan" tag; outside the window they are not shown at all. This reuses the New tag style (`components/new-tag.tsx`).
5. **Effects.** Seasonal looks can carry their own `fx` (snowfall burst, falling-leaf crumble). New burst kinds go in `board.tsx` `Burst` alongside confetti, sparkle and pixels. Use Reanimated on views only, so they ship as an update.
6. **Admin preview.** `/admin/share`'s pattern: a page showing each look's tiles so a seasonal look can be checked before its window opens.

Exit criteria:
- One seasonal look ships and appears only inside its window, with a test on the window logic (wrapping year end included).
- The look passes `looks.test.ts`.

## 5. Phase C: earned looks

Looks unlocked by playing well. This fits Combine as a high-score game first: unlocks reward play, they don't replace the score.

1. **Unlock rules as data.** `looks.ts` gets an `earn` field, for example `{ kind: "chapter", at: 5 }`, `{ kind: "challenges", count: 10 }`, `{ kind: "daily-streak", days: 7 }` or `{ kind: "score", at: 5000 }`. The rules are evaluated on the server from records it already keeps:
   - chapters from cumulative discoveries
   - finished runs in `progress` (`kind='combine'`)
   - challenge results
   - daily results (`result.daily`)
2. **Stored unlocks.** A `look_unlocks` table: `user_id`, `look`, `unlocked_at`, `source` (`earn` | `season` | `purchase` | `grant`). It is written when a run finishes (the `/finish` route) and backfilled once from existing records, so current players get what they have already earned.
3. **The moment.** When a finished run unlocks a look, the result sheet shows "New look: Neon" with its sample tiles and a "Try it" button. It must not hide the score, which comes first.
4. **Locked looks in the sheet.** Shown with a lock and what earns them ("Reach chapter 5"). Tapping one shows the rule, not the look.
5. **Which looks.** Some of today's looks most likely move behind unlocks, alongside new ones (principle 3). The list is open question 1; a sensible split keeps the calm everyday looks free (Classic, Soft, Bold, Retro, Botanical) and makes the showier ones earned (Neon, Holo, Stained glass, Terminal, Pixel and so on).

Exit criteria:
- Unlocks are computed and stored on the server, with unit tests per rule kind and a contract test.
- The backfill has run on prod after a read-only rehearsal (prod is the playtest environment, so rehearse there read-only first).
- A modified app can't use a look the server hasn't granted.

## 6. Phase D: paying for looks (pricing options)

Undecided (owner, 16 Dec 2026). How payment is built is planned separately once a pricing option is chosen; it is not part of this runbook. Every option assumes looks stay cosmetic, the earned path stays open, and prices sit on the stores' standard tiers.

| Option | What the player gets | Typical price range in casual puzzle games | For | Against |
| --- | --- | --- | --- | --- |
| **1. No paid looks** | Looks are earned or free; nothing to buy | Nil | Simplest; no store work; the game stays about the score | No revenue from looks |
| **2. Earn or buy** | Every earned look can also be unlocked straight away for a small price | About 1 to 2 (USD or local equivalent) per look | Fair: patient players earn it, keen ones skip the wait; nobody is locked out for good | Many small products to manage; per-look prices can feel nickel-and-dime |
| **3. Look packs** | Themed packs of three or four looks (e.g. "Arcade": Pixel, Terminal, Neon) | About 2 to 4 per pack | Fewer products; packs give a theme to sell; new packs over time | Players who want one look must buy several |
| **4. All looks, once** | One purchase unlocks every look, now and future ones | About 5 to 8, once | One clear offer; no store of tiny items; good value feels generous | Future looks earn nothing more; one price must suit everyone |
| **5. Part of a supporter plan** | Looks (and seasonal looks on day one) come with a paid plan alongside other perks | Whatever the plan costs | Builds on the existing `subscriptions` and entitlement checks; looks become a perk, not a shop | Only works once a plan exists with enough other value |
| **6. Supporter tip** | Pay-what-you-like tiers that each grant a "thank you" look | About 1, 3 or 5 | Warm, low-pressure; good for a small community | Small amounts; hard to plan around |

Options combine: for example 2 or 4 for one-off buyers plus 5 for plan members. A reasonable starting point is option 1 now (ship earned looks first) and then one of 4 or 5, which give one clear offer instead of a shop of small items. Earned looks stay earnable in every option.

## 7. Files this will touch

- `packages/core/src/combine/looks.ts`, `looks.test.ts`: `season` and `earn` fields and their checks.
- `packages/contract`: look endpoints' schemas.
- `src/db/schema.ts` and a migration: `combine_look`, `look_unlocks`.
- `apps/server` routes: `/api/combine/look`, the unlock step in `/finish`.
- `apps/app/src/screens/combine/look-sheet.tsx`, `look.ts`: owned, locked and seasonal states.
- `apps/app/src/lib/settings.ts`: `tileLook` becomes a cache.
- `docs/11_12_2026-APP-DESIGN.md`: each phase's decisions, in the same change.

## 8. Decisions and open questions

Decided (owner, 16 Dec 2026):

- A seasonal look goes away after its window and comes back next year.
- Some of today's looks will most likely be earned.

Open:

1. Which of today's looks become earned (section 5 suggests a split), and the rule for each.
2. Whether looks are paid at all, and which pricing option in section 6.
3. Which season comes first, and who designs it (agents propose, the owner approves).
