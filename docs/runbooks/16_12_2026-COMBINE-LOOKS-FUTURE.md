# Combine looks: seasonal, earned and bought

Status: deferred (16 Dec 2026, T-0803). Planned, not started. Nothing here is built yet. The open questions in section 8 need the owner before phases C and D start.

## 1. What exists today

Combine has 16 tile looks, picked from the game menu's Look sheet (T-0797, T-0799, T-0800, T-0801), each with its own effects (T-0798). The design is in `docs/11_12_2026-APP-DESIGN.md` under "Look" and "Look effects".

- **Looks are data.** They live in `packages/core/src/combine/looks.ts` (`LOOKS`, `lookFor`, `tierStyle`, `lookFx`). Each look sets colours, an optional pattern, mark, gradient, gloss, studs, tilt and effects.
- **The test guards every look.** `looks.test.ts` checks name contrast, that the tiers stay apart, and that a tier mark is visible. Any new look must pass it, seasonal ones included.
- **The pick is device-only.** It's stored in the `tileLook` device setting (`apps/app/src/lib/settings.ts`). The server knows nothing about looks.
- **All looks are free and always available.** There are no unlocks, no dates and no purchases.
- **App only.** The web's game is frozen (T-0727) and draws Classic.

## 2. Principles

1. **Cosmetic only.** A look never changes scoring, dealing or anything the engine reads. Looks need no `ENGINE_VERSION` or `ENGINE_REVISION` bump, ever. If a look idea needs the engine, it isn't a look.
2. **The server owns who has what** (hard rule: entitlements are enforced on the server). Which looks a player may use is decided and stored on the server. The app only shows what the server allows. Picking a locked look on a modified app must still draw Classic, because the server's list is what the app checks.
3. **Free looks stay free.** The 16 looks of December 2026 stay available to everyone. Earned and bought looks are added on top; existing looks are never taken away.
4. **Ask before money.** Pricing, paid looks and any change to what is public need the owner's yes first (CLAUDE.md).
5. **Store rules for digital goods.** In the iOS and Android apps, a look bought for money must be sold through Apple's and Google's in-app purchase. A Stripe checkout for looks inside the app would break store rules.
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
3. **After the window.** Choose one rule (open question 1):
   - **Keep:** anyone who picked it during the window keeps it.
   - **Return:** it goes away until next year, and a player using it falls back to Classic at the next launch.
4. **Sheet.** Seasonal looks sit first in the Look sheet with a small "Until 6 Jan" tag. This reuses the New tag style (`components/new-tag.tsx`).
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
5. **Which looks.** Whether existing looks move behind unlocks is open question 2. Principle 3 says no; new looks are the ones to earn.

Exit criteria:
- Unlocks are computed and stored on the server, with unit tests per rule kind and a contract test.
- The backfill has run on prod after a read-only rehearsal (prod is the playtest environment, so rehearse there read-only first).
- A modified app can't use a look the server hasn't granted.

## 6. Phase D: bought looks

Only after the owner decides pricing (open questions 3 and 4). Nothing in this phase starts without that yes.

1. **Store products.** One non-consumable product per look or per pack, in App Store Connect and Google Play. This needs a store build: in-app purchase is a native module (for example `expo-iap` or RevenueCat). Adding a paid service such as RevenueCat needs the owner's yes.
2. **Server verification.** The app sends the store receipt to `POST /api/combine/looks/purchase`. The server verifies it with Apple or Google, then writes `look_unlocks` with `source='purchase'`. Restores go through the same route. The client never decides it owns a look.
3. **Web.** Never sells looks. If a family plan or Plus ever includes looks, it grants them through the same `look_unlocks` table (`source='grant'`), checked server-side like every entitlement.
4. **Previews.** A bought look can be tried on the board before buying (the Look sheet's "Try" plays it on a demo board, never in a real run). This reuses the tutorial's demo tile.
5. **Refunds.** A refunded purchase removes the unlock, via store server notifications. The player falls back to Classic.

Exit criteria:
- A sandbox purchase, restore and refund each work end to end on iOS and Android.
- Receipts are verified server-side.
- The owner has signed off on prices and the store listings.

## 7. Files this will touch

- `packages/core/src/combine/looks.ts`, `looks.test.ts`: `season`, `earn` and `product` fields and their checks.
- `packages/contract`: look endpoints' schemas.
- `src/db/schema.ts` and a migration: `combine_look`, `look_unlocks`.
- `apps/server` routes: `/api/combine/look`, `/api/combine/looks/purchase`, the unlock step in `/finish`.
- `apps/app/src/screens/combine/look-sheet.tsx`, `look.ts`: owned, locked and seasonal states.
- `apps/app/src/lib/settings.ts`: `tileLook` becomes a cache.
- `docs/11_12_2026-APP-DESIGN.md`: each phase's decisions, in the same change.

## 8. Open questions (for the owner)

1. Seasonal looks: keep them after the window, or return them until next year?
2. Should any of today's 16 looks become earned, or only new ones?
3. Paid looks at all? If yes: single looks, packs, or included in a plan?
4. Prices, and whether RevenueCat (paid service) or a direct store integration.
5. Which seasons first, and who designs them (agents propose, the owner approves)?
