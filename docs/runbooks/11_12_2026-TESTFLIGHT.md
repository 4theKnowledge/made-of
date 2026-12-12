# The first TestFlight beta (iOS)

**Status (2026-12-11):** prepared, nothing run. Waiting for Apple to approve the Apple Developer account. Section 2 lists what must land before a build is worth sending to testers; sections 4 to 6 are drafts that need your approval. Written for T-0587. You run every step that touches a credential (prefix it with `!` in Claude Code); no secrets, keys or personal addresses appear here.
**Goal:** a production iOS build of `apps/app` in TestFlight, with an internal group (you), then an external group with a public link once Beta App Review passes, and EAS Update working on the `production` channel so engine bumps reach testers over the air.

Background: React Native port runbook (`docs/runbooks/10_12_2026-REACT-NATIVE-PORT.md`) §6 (Phase 4, "internal builds start here"), §6 Phase 4b (staff tools), §10c (release), §11 (hardening), §16 (port log). App rules: `docs/11_12_2026-APP-DESIGN.md`. EAS commands were checked against the Expo docs on 11 Dec 2026 ([submit to iOS](https://docs.expo.dev/submit/ios/), [TestFlight](https://docs.expo.dev/submit/testflight/), [EAS Update get started](https://docs.expo.dev/eas-update/getting-started/), [environment variables](https://docs.expo.dev/eas/environment-variables/manage/), [billing FAQ](https://docs.expo.dev/billing/faq/), [expo.dev/pricing](https://expo.dev/pricing)).

---

## What's in the repo for this

| Piece | Where | What it does |
| --- | --- | --- |
| App config | `apps/app/app.json` | Name "Made Of", bundle id `app.madeof`, iPhone only (`supportsTablet: false`), `usesNonExemptEncryption: false`, EAS project id and owner, `runtimeVersion.policy: appVersion`, `updates.url` (EAS Update). No push, no associated domains, microphone off in the `expo-audio` plugin. |
| Build profiles | `apps/app/eas.json` | `preview` (internal distribution, channel `preview`) and `production` (store distribution, channel `production`, `autoIncrement`). Both set `EXPO_PUBLIC_API_URL=https://madeof.app`. `appVersionSource: remote`, so EAS owns the build number and `app.json`'s `version` (1.0.0) stays the marketing version. `submit.production` is empty, so the first submit is interactive. |
| Version gate | `apps/app/src/lib/version-gate.ts`, `apps/app/src/components/version-gate.tsx` | Asks `GET /api/version` at launch and on resume (at most every 30 s). Below `minAppVersion`: a blocking "Update Made Of" screen. A different `engineVersion`: pulls an EAS Update and reloads. |
| Server side of the gate | `src/api/version.ts`, `src/lib/app-version.ts` (`MIN_APP_VERSION = "1.0.0"`), `src/combine/engine.ts` (`ENGINE_VERSION`) | `apps/app/src/lib/engine-version.ts` (`APP_ENGINE_VERSION`) must equal the server's; `src/combine/__tests__/app-engine-version.test.ts` keeps them equal. |

## Decisions

- **iOS first, production profile, straight to TestFlight.** The `preview` profile (ad hoc, needs device UDIDs) isn't needed: TestFlight internal testing covers you, and the external public link covers playtesters.
- **No push entitlement yet.** The app has no `expo-notifications` and no `aps-environment`; push is Phase 8 (port runbook §10a). When `eas build` asks to set up push notifications, answer **No**.
- **Updates ship on the `production` channel**, published with `--environment production` (required from SDK 55; this app is on SDK 58).
- **The public App Store release waits for Combine** (port runbook §10c). This runbook only goes as far as TestFlight. The App Store listing and the privacy label are drafted here so they're ready, not submitted.

---

## 1. Steps for the first build

Every command runs from `apps/app`. Steps marked **(one-time)** are done once per Apple account or project; the rest repeat for every build.

### Step 0: before you start (one-time)

1. Apple has approved the Apple Developer membership, and you can sign in to [App Store Connect](https://appstoreconnect.apple.com/).
2. Section 2's blockers are cleared, at least B1 to B5. A build made before then installs, but most screens fail against production.
3. Commit the work the build should contain. EAS uploads the working tree (respecting `.gitignore`, so `apps/app/.env.local` and its `DEV_LOGIN_KEY` stay behind), but a build that matches a commit, and a server deploy of the same commit, is far easier to reason about.

### Step 1: EAS CLI and login (one-time per machine)

```bash
npm install --global eas-cli     # eas.json asks for >= 16.0.0
! eas login
eas whoami                       # should name the account that owns the project (app.json "owner")
```

### Step 2: the API URL for updates (one-time)

`eas.json` sets `EXPO_PUBLIC_API_URL` for **builds** only. `eas update` on SDK 55+ uses only the variables stored on Expo's servers for the environment you name, and ignores `eas.json` build `env` and local `.env` files. Without this, the first OTA update would ship a bundle with no API URL, and `apiBase()` (`apps/app/src/lib/api.ts`) falls back to `http://localhost:8081`: every tester's app would stop loading.

```bash
! eas env:set --name EXPO_PUBLIC_API_URL --value https://madeof.app --environment production --visibility plaintext
! eas env:set --name EXPO_PUBLIC_API_URL --value https://madeof.app --environment preview --visibility plaintext
eas env:list --environment production
```

It's a public URL, so plaintext is right (`EXPO_PUBLIC_*` values are in the bundle anyway).

### Step 3: the App Store Connect app record (one-time)

`eas submit` can create the record itself, but it then picks the name, SKU and language for you, and fails if the name is taken. Create it by hand instead:

1. App Store Connect → Apps → **+** → New App.
2. Platform **iOS**. Name **Made Of** (App Store names are unique; if it's taken, try "Made Of: what things are made of" and keep the subtitle in section 4 short). Primary language **English (U.K.)** or **English (U.S.)**, your call (the site spells "tyre" and "colour"). Bundle ID **app.madeof** (it appears in the list once Step 4 has registered it; if you do Step 3 first, register the identifier under Certificates, Identifiers & Profiles → Identifiers, with no capabilities ticked). SKU: any private string, for example `madeof-ios`. User access: Full.
3. Note the app's **Apple ID** (App Information → General Information). It is recorded in `eas.json` as `submit.production.ios.ascAppId` (6845802416, T-0672), so submits run without prompting, and `eas build --auto-submit` works.

### Step 4: build

```bash
! eas build --platform ios --profile production
```

The first run is interactive **(one-time parts)**:

- Sign in with your Apple ID when asked, and let EAS create and store the distribution certificate and provisioning profile (and register `app.madeof` if it isn't yet).
- Push notifications: **No** (see Decisions).
- `appVersionSource: remote`: EAS may ask to initialise the remote build number. Accept 1; `autoIncrement` raises it on every build after.

The build runs on Expo's free tier: low-priority queue, 45-minute timeout (section 7). Watch for the monorepo points in B9.

### Step 5: submit to TestFlight

```bash
! eas submit --platform ios --latest
```

The first run asks for your Apple ID and offers to create an App Store Connect API key for EAS; accept it **(one-time)**, so later submits (and an `--auto-submit` flag on `eas build`) don't need your password. Apple processes the build in about 5 to 15 minutes and emails you. Because `usesNonExemptEncryption` is `false`, the build won't stop at "Missing Compliance" (section 6).

From the second build on you can do both in one go: `! eas build --platform ios --profile production --auto-submit`.

### Step 6: TestFlight groups

In App Store Connect → your app → **TestFlight**:

1. **Internal group (one-time).** **+** next to Internal Testing → name it `Team` → add yourself (internal testers must be users on your App Store Connect team; up to 100). Internal builds need no Beta App Review and are available as soon as processing finishes. You get an email; open it on the iPhone, install TestFlight, install Made Of.
   - From the CLI, later: `! eas submit --platform ios --latest --groups "Team" --what-to-test "..."` (internal groups only).
2. **External group (one-time).** Apple only lets you create one after an internal group exists. **+** next to External Testing → name it `Playtesters`.
3. **Test information (one-time, per app).** TestFlight → Test Information: beta app description (use the promotional text plus the first paragraph of the description in section 4), a feedback email (yours or a shared inbox; not written here), privacy policy URL `https://madeof.app/privacy`, and, if section 3's sign-in route applies, **Sign-in Information** with the review account.
4. **Add the build** to `Playtesters` → What to Test (from section 3) → **Submit for Review**. Beta App Review is needed for the first build of each version (1.0.0); later builds of 1.0.0 usually go out without a new review.
5. **Public link** once approved: the group → Public Link → Enable. Optionally cap the number of testers and filter by device or iOS version. Copy the link (`https://testflight.apple.com/join/…`); you'll need it in B7.

Builds expire 90 days after upload; ship a new one before then.

### Step 7: publish an EAS Update

For JS and asset changes only (no new native module, no `app.json` native setting):

```bash
! eas update --channel production --environment production --message "What changed"
```

- `runtimeVersion.policy: appVersion` means an update reaches only builds whose `version` matches the one in `app.json` when you publish (1.0.0 now). Raising `version` needs a new build.
- A release build downloads updates in the background at launch and applies them on the next cold start (force-quit and reopen, up to twice, to test by hand). The version gate can apply one sooner, as below.
- Check what's live: `eas update:list --branch production`. Roll back by republishing the previous commit, or `eas update:rollback` (interactive).

### Step 8: how the version gate uses updates

On launch and on every resume (at most every 30 s) the app calls `GET /api/version` and gets `{ version, engineVersion, minAppVersion }` (`src/api/version.ts`, never cached).

1. **`appVersion()` below `minAppVersion`** (`src/lib/app-version.ts`, 1.0.0 now): a blocking "Update Made Of" screen. Raise `MIN_APP_VERSION` only when a change can't reach old builds over the air (a new native module, a breaking API shape). Its button opens `extra.storeUrl.ios` from `app.json`; that key isn't set yet, so today the screen has no button at all (B7).
2. **`engineVersion` differs from `APP_ENGINE_VERSION`** (15 on both sides now): the app calls `Updates.checkForUpdateAsync()`, fetches the update and reloads at once, so a tester picks up an engine change on their next launch or resume instead of their second cold start. It tries once per engine value per launch, so an update without the new engine can't loop.
3. Anything failing (no network, an old server) counts as "ok" and never blocks play. The update half is off in Expo Go, development builds and the web harness, and whenever `Updates.isEnabled` is false.

**The release rule for an engine bump** (CLAUDE.md): bump `ENGINE_VERSION` and `APP_ENGINE_VERSION` in the same commit, deploy the server, then publish the EAS Update straight away. The engine runs on the server (D14), so the order matters little for scoring; mid-run, the app banks the old run and starts a new one (C15).

---

## 2. Blockers before the first useful build

Each was checked against the code on 11 Dec 2026. "Useful" means a tester can open the app, play Link and Combine, and sign in.

| # | Blocker | What the code shows | What clears it |
| --- | --- | --- | --- |
| B1 | **Combine's thin routes are dev-gated** (T-0586, in progress) | `POST`/`GET /api/combine/runs/[id]/move` (`src/api/combine/runs/[id]/move.ts:66,98`), `/item` and `/book` (through `openThinRun`, `src/combine/thin-view-db.ts:50`) and `POST /api/combine/tutorial` (`src/api/combine/tutorial.ts:33`) answer 404 unless `devHooksAllowed` passes (`src/lib/dev-gate.ts`), which is never true in production or with `x-origin-lock` present. Run start and finish with `?view=thin` are not gated. So in production a Combine run starts and then no move lands. | T-0586: ungate them for real owners, keep `x-dev-seed` dev-only, add the per-move rate limit. |
| B2 | **Sign-in for the app** (T-0577, in progress) | Email codes (`emailOTP`), the `expo()` server plugin, `trustedOrigins: ["madeof://"]` and the anonymous plugin are in `src/lib/auth.ts`, and the app's sign-in sheet (`apps/app/src/components/sign-in-sheet.tsx`) and auth client exist, but **all of it is uncommitted**. Production would answer the app's `/api/auth/email-otp/*` calls with 404. Apple, Google and passkeys wait for credentials (and Sign in with Apple isn't required while email is the only option, App Review 4.8). | T-0577 lands and deploys. |
| B3 | **Production runs older server code** | Local `main` is 28 commits ahead of `origin/main` (d0fbb16), plus the uncommitted Phase 3 work. `origin/main` has no `/api/home`, no `/api/leaderboard`, and its `/api/version` has no `minAppVersion` (all used by the app, T-0578). | Commit, push and deploy the Phase 3 server work (web and `made-of-server`) before building. |
| B4 | **Stealth mode and invites** | `.env.example` and the Phase 2 runbooks show production runs `STEALTH_MODE=1` with `INVITES_REQUIRED=1`. Under stealth, every API path outside `STEALTH_PUBLIC_PREFIXES` (`src/lib/request-rules.ts`) needs a session cookie, or it 307s to `/sign-in` (`apps/server/src/gates.ts`). The app's Play, Explore, Link and Combine calls would all get the sign-in HTML: signed-out testers see "Couldn't load this." everywhere, and "guest play needs no account" isn't true. Internal testers with invite codes can sign in and play once B2 is live. | **Your decision** (it changes what's public): open the site (unset `STEALTH_MODE`) before the external beta, or keep stealth and give Beta App Review a review account (section 3). Also note: with `ANON_ACCOUNTS_ENABLED=1`, `/api/auth/sign-in/anonymous` is public under stealth and mints a session cookie, and the stealth gate only checks that a cookie exists, so anonymous accounts would quietly open the stealth gate to anyone. Decide stealth before turning anonymous accounts on. |
| B5 | **`expo-updates` and `expo-application` aren't dependencies** | `apps/app/src/lib/version-gate.ts` imports both, and they're in `apps/app/node_modules` (installed 11 Dec), but neither is in `apps/app/package.json` or `package-lock.json`. EAS runs a clean install from the lockfile, so the bundle step fails to resolve them, or, at best, the build has no updates module. | `cd apps/app && npx expo install expo-updates expo-application`, commit `package.json` and the lockfile. |
| B6 | **`EXPO_PUBLIC_API_URL` for updates** | Set for builds in `eas.json`. Not set for `eas update` (SDK 55+ reads only Expo-server variables, `--environment` required). A missing value makes `apiBase()` return `http://localhost:8081` in a release build. | Step 2 (one-time). Doesn't block the first build, does block the first update. |
| B7 | **The version gate's `storeUrl`** | `apps/app/src/components/version-gate.tsx` reads `extra.storeUrl.ios`; `app.json` has none, so a forced update shows the blocking screen with no button. Its copy says "Update it from the App Store", which is wrong for TestFlight testers. | Not blocking while `MIN_APP_VERSION` stays 1.0.0. Before you ever raise it during the beta: set `extra.storeUrl.ios` to the TestFlight public link (ships in a build or an EAS Update, since `extra` travels with the update manifest) and say "TestFlight" in the copy. Later, the App Store URL. |
| B8 | **Cloudflare can challenge app traffic** | The app calls `https://madeof.app/api/*` with React Native's fetch (no browser JS, can't solve a challenge). The services runbook turns on **Bot Fight Mode** (`docs/runbooks/29_10_2026-SERVICES.md` step 5), and Cloudflare already 403'd a non-browser client once (`docs/runbooks/09_12_2026-CRON_PRIVATE_NETWORK.md`). Cloudflare's docs: Bot Fight Mode "may challenge API or mobile app traffic", covers the whole domain, and **can't be skipped with WAF custom rules**. | Check in the Cloudflare dashboard (can't be seen from the repo). If Bot Fight Mode is on: turn it off, or move to Super Bot Fight Mode (Cloudflare Pro, about $20–25/mo, supports skip rules) and skip it for `/api/*`. Watch for 403s or HTML bodies in the first build. Attestation (port runbook §11) comes later. |
| B9 | **Monorepo install on EAS** | `apps/app` isn't one of the root workspaces (`packages/*`, `apps/server`) and has its own lockfile. It depends on `@made-of/contract` as `file:../../packages/contract`, and `metro.config.js` resolves modules only from `apps/app/node_modules`. Locally this works; on EAS it should, because EAS uploads the whole repo, but it hasn't been tried. | Verify in the first build log. If the install or bundle step can't find `@made-of/contract` or `zod`, the fix belongs in a code task (`.easignore`, or `apps/app` joins the workspaces). |

Checked and **not** blocking:

- **Origin lock.** Every app request goes to `https://madeof.app`, so it passes through Cloudflare, which adds `x-origin-lock` (`src/lib/request-rules.ts`). Only a direct hit on the Railway domain would 404, and the app never makes one.
- **CSRF check.** Native writes carry no `Origin`, so `isCrossOriginWrite` passes them; `/api/auth` writes send `expo-origin: madeof://`, which Better Auth's expo plugin accepts (`trustedOrigins: ["madeof://"]`, `apps/app/src/lib/cookies.ts`).
- **Cookies on native fetch.** The app keeps cookies itself (`apps/app/src/lib/cookies.ts`): the session in the Keychain via `@better-auth/expo`, the rest in device storage, sent as a hand-set `cookie` header with `credentials: 'omit'`. One thing to **check on the first build**: the app also sends `x-cookie` because Expo Go once dropped the hand-set header (C5), and only the Metro dev proxy reads `x-cookie`; the server reads `Cookie` alone. Release builds on iOS normally keep a hand-set `Cookie` when cookie handling is off (this is how `@better-auth/expo` works), but if a signed-in tester appears signed out, or a guest's Combine run 401s with "no identity", the server needs to read `x-cookie` too.
- **Push entitlement.** Not used, not needed (Decisions).
- **Dev sign in.** Wrapped in `__DEV__` (`apps/app/src/app/(tabs)/(account)/account.tsx:230`), so it isn't in release builds, and its route 404s in production anyway.
- **Account deletion.** In the app (`apps/app/src/screens/account/signed-in.tsx`), as App Review 5.1.1(v) requires.
- **Pricing link.** Account → Pricing opens `/pricing` in the in-app browser. The page sells nothing ("Pricing to come", "sign-ups open at launch"), so no in-app-purchase issue today. Revisit when Patron goes on sale (D4).

Worth knowing, not blocking:

- **Rate limits are per IP when signed out** (`visitorKey`, `src/api/rate-limit.ts:155`). Phones on mobile data often share an IP through carrier NAT, so a busy beta could trip limits sized for one browser per IP (new anonymous accounts, feedback, and the per-move limit T-0586 adds). Size T-0586's limit with this in mind.
- **The app icon** has no layered Icon Composer version for iOS 26 yet (port runbook §6); fine for TestFlight, needed before the store release.

---

## 3. Beta App Review notes

Paste into TestFlight → the build → Test Details → "What to Test", and Test Information → Review Notes. Pick the paragraph that matches your B4 decision.

> **What the app does.** Made Of shows what things are made of, traced back to the big bang, with sourced evidence for every link. It has two games and a reference: **Combine** (drag two touching tiles together to make a third; endless, fast and daily modes, with a collection) and **Link** (a daily puzzle: get from one thing to another by following what each is made of, in as few moves as you can), plus **Explore** (pick anything and see what it takes and what it leads to, with the sources behind each link).
>
> **If the site is open (stealth off):** No account is needed. Open the app, close the welcome cards, and tap Play: Combine and today's Link both work signed out. Signing in (Account tab, email and a 6-digit code) only keeps scores across devices and puts a chosen name on the leaderboards.
>
> **If the site stays invite-only (stealth on):** The app is in a closed beta and needs an account. Sign in from the Account tab with the review account below: enter the email, then the 6-digit code. [Needs a decision: an email code can't be read by the reviewer unless you give them a mailbox they can open, or the server accepts a fixed code for that one review address, which is a code change and needs your approval.]
>
> **Staff tools.** Some accounts belong to our editors. For those accounts only, the Account tab shows an Admin entry; it is not shown to any other account, and the server refuses admin requests from everyone else. The review account is a normal player account. [Today the app shows only a line pointing admins to the website; the admin screens arrive in Phase 4b.]
>
> **Data.** No ads, no tracking, no third-party analytics in the app. Accounts are for ages 13 and up. Account deletion: Account tab → Delete account.

What to Test (short): "Play a round of Combine and today's Link, open a few items from Explore, and tell us where anything feels slow, confusing or wrong (the flag on an item page sends a report)."

---

## 4. App Store listing

**DRAFT: needs your approval before submission.** Not needed for TestFlight itself, apart from the description reused as the beta description. Copy follows the site's voice (`src/app/page.tsx`, `src/components/home/ModeGrid.tsx`, `src/app/about/page.tsx`): plain, short sentences, real examples, no hype.

| Field | Draft | Limit |
| --- | --- | --- |
| Name | Made Of | 30 |
| Subtitle | What anything is made of (24) — or: Trace anything to the big bang (30) | 30 |
| Promotional text | Trace anything back to the big bang. A new Combine daily and a new Link puzzle every day, and every link shows the evidence behind it. (134) | 170 |
| Keywords | `combine,puzzle,daily,science,chemistry,elements,materials,evolution,big bang,learning,crafting` (94; don't repeat words from the name or subtitle) | 100 |
| Primary category | Games (subcategories: Puzzle, Educational) | |
| Secondary category | Education | |
| Support URL | `https://madeof.app/about` (its "Get in touch" section sends feedback) — see the open question below | |
| Privacy policy URL | `https://madeof.app/privacy` | |
| Marketing URL (optional) | `https://madeof.app` | |
| Copyright | 2026 (your name or company) | |

**Description:**

> Made Of turns learning how the world is built into a game. Trace anything, from the big bang to the internet.
>
> A shirt needs thread, thread needs cotton, cotton needs a plant, and the plant needs sunlight from a star. Made Of maps those connections, and lets you play with them.
>
> COMBINE
> Drag touching things together to make a third, and watch recipes chain. Rock and water make clay. Flour and water make dough. Endless, fast and daily modes, with a lifetime collection as you go and a leaderboard for every daily.
>
> LINK
> Get from one thing to another by following what each is made of. One new puzzle a day, with a par to beat.
>
> EXPLORE
> Pick anything and see what it takes and what it leads to. Follow a thread as far as you like, all the way back to the first atoms.
>
> HOW WE KNOW
> Every link carries evidence: what supports it, what argues against it, and the sources behind it. Each link gets a confidence level, so you can tell settled science from open questions. Where scientists genuinely disagree, the map shows each idea side by side. The evidence was researched with the help of AI, using real published sources, and hasn't yet been reviewed by experts, so tell us when something's off: every report lands in our inbox.
>
> Free to play. No ads.

(Check the two example recipes against the live data before submitting; they come from the home page's Combine visual, `rock`, `water`, `clay`, and the Explore visual, `flour`, `water`, `bread`. The AI line mirrors the About page; keep or cut it, but the listing shouldn't claim more than the About page does.)

**Age rating answers** (App Store Connect's questionnaire):

| Question | Answer |
| --- | --- |
| Violence (cartoon, realistic, graphic), sexual content, nudity, profanity, horror, alcohol/tobacco/drugs, mature themes, medical information, gambling (simulated or real), contests | None / No |
| Unrestricted web access | No. The in-app browser opens our own pages and the source links on evidence sheets; there's no free browsing. |
| User-generated content shared with other users | No. Public names are generated word pairs (`src/api/account/handle.ts`); feedback and reports go only to staff. |
| Messaging or chat | No |
| Advertising | No |
| Parental controls / age assurance | No / No |
| Expected rating | 4+ |
| Made for Kids | **No** (port runbook §10c: don't opt into the kids category; "no child data" stands) |

Open question: the rating describes content, so 4+ is the honest answer, but accounts are 13+ (16+ in the EU and UK, per the privacy page). Apple allows that; just confirm you're comfortable with a 4+ listing next to a 13+ sign-in.

---

## 5. App Privacy answers (the nutrition label)

**DRAFT: privacy answers need your approval** (CLAUDE.md: ask before changing privacy behaviour or what is public). These describe what **the app** collects today, through our server. They're needed before the App Store release, not for TestFlight. They change when anonymous accounts (`ANON_ACCOUNTS_ENABLED`), push tokens, attestation or purchases ship (D10).

**Does this app collect data?** Yes.

**Data used to track you: none.** No ads, no third-party SDKs in the app (no PostHog, Sentry, Facebook or ad SDKs in `apps/app/package.json`), no data shared with data brokers, no IDFA, no App Tracking Transparency prompt.

**Data linked to you** (tied to the account or the guest id):

| Apple category → type | What, exactly | Purpose | Where in the code |
| --- | --- | --- | --- |
| Contact Info → Email Address | Email, only if you sign in; sign-in codes and (opt-in) daily reminder emails go through Resend | App Functionality | `user.email` (`src/db/schema.ts:407`); codes sent from `src/lib/auth.ts` (`emailOTP`) and `src/lib/email/sign-in-code.ts`; reminders `src/lib/notifications/daily-reminder.ts` |
| Identifiers → User ID | The account id; for signed-out players, the random guest id in the signed `madeof_anon` cookie (or, once enabled, an anonymous account id) | App Functionality | `user.id` (`src/db/schema.ts:406`); `src/lib/anon-cookie.ts`; `combine_runs.owner_kind`/`owner_id` (`src/db/schema.ts:846`) |
| User Content → Gameplay Content | Combine runs, scores, discoveries and collection; Link daily results; the public leaderboard name (a generated word pair, never your real name) | App Functionality | `combine_runs`, `combine_discoveries`, `progress`, `link_runs` (`src/db/schema.ts:846, 788, 569, 376`); `user.handle` (`:417`) |
| User Content → Customer Support | Feedback and "Report it" notes you choose to send (free text; tied to your account when signed in) | App Functionality | `feedback` table (`src/db/schema.ts:1100`), `src/api/feedback.ts` |
| User Content → Other User Content | Thumbs up or down on Combine items and recipes, with an optional reason | App Functionality | `reactions` (`src/db/schema.ts:953`), `src/api/combine/reactions.ts` |
| Other Data → Other Data Types | For signed-in sessions: IP address and device user agent, kept with the session "to help you spot unauthorised sign-ins" (the privacy page's wording); your time zone (an IANA name such as "Australia/Perth") to time the daily reminder | App Functionality | `session.ip_address`, `session.user_agent` (`src/db/schema.ts:506-507`, filled from `CF-Connecting-IP`, `src/lib/auth-ip.ts:10`); `user.timezone` (`src/db/schema.ts:429`), sent by `apps/app/src/lib/session.ts:101` |

**Data not linked to you:** none to declare. Signed-out rate limiting keys on `CF-Connecting-IP` in memory only (`src/api/rate-limit.ts:155`, an in-memory token bucket) and is never stored.

**Not collected** (so not declared), and why:

- **Analytics / Usage Data / Product Interaction.** `track()` and the PostHog client (`src/lib/analytics/`) are web-only; the app has neither (port runbook §6 lists "PostHog" as not started). The only server-side PostHog capture is `notification_sent` (user id, kind, channel) when the reminder **email** goes out (`src/lib/notifications/daily-reminder.ts:295`), which records our send, not app use. When PostHog comes to the app, add Usage Data → Product Interaction, linked, purpose Analytics, not tracking.
- **Diagnostics.** No crash reporting in the app (no Sentry, no EAS Observe). TestFlight's own crash reports and screenshots go to Apple and you, and aren't declared by the developer.
- **Purchases / Financial Info.** No payments in the app. Stripe isn't called anywhere yet (only the `subscriptions` table exists, `src/db/schema.ts:1000`).
- **Location.** None. The time zone is a setting, not a location; the IP isn't used to locate anyone.
- **Contacts, photos, audio, health, browsing history, search history, sensitive info.** None. Explore's search filters a list on the device. The microphone is off (`app.json`, `expo-audio` plugin).
- **Data kept only on the device** (settings, sound and haptics switches, device best scores, the cookie jar) isn't "collected" in Apple's sense.

**Things to settle before you submit this label:**

1. **The privacy page doesn't match yet.** `src/app/privacy/page.tsx` says Railway hosts in the "US region" (the services run in Singapore, `docs/runbooks/11_12_2026-SERVER-DEPLOY.md`), says "email us" without an address, still talks about sign-in links (codes replace them, T-0577), and doesn't mention the app, the guest id, time zone, feedback or reactions. Apple compares the label with the policy. D10 already plans this update.
2. **IP and user agent.** Declaring them under Other Data is the cautious reading; some apps leave session IPs out because they aren't used for location or tracking. Your call.
3. **Anonymous accounts.** If `ANON_ACCOUNTS_ENABLED=1` ships, guest play data is stored under a server-side account from the first tile. The User ID and Gameplay Content rows already cover that; the privacy page needs a line.

---

## 6. Export compliance

`apps/app/app.json` sets `ios.config.usesNonExemptEncryption: false`, which writes `ITSAppUsesNonExemptEncryption = NO` into the Info.plist, so App Store Connect doesn't ask on each upload.

Why `false` is correct: the app uses only encryption that Apple's export rules exempt.

- HTTPS/TLS through the operating system's networking (React Native's fetch on `NSURLSession`).
- The iOS Keychain, through `expo-secure-store`, for the session token.
- Authentication only (Better Auth sessions and email codes).
- No custom or proprietary cryptography, no VPN or end-to-end encryption, and `expo-sqlite` is the plain build (no SQLCipher: the plugin is listed without `useSQLCipher` in `app.json`).

Revisit if any of that changes (an encrypted database, a crypto library for something beyond authentication). Attestation through `@expo/app-integrity` (port runbook §11) uses Apple's App Attest, an OS service, and stays exempt.

---

## 7. Costs

Checked 11 Dec 2026 on [expo.dev/pricing](https://expo.dev/pricing) and the [Expo billing docs](https://docs.expo.dev/billing/plans/). Nothing here has been bought or signed up for.

| Item | Cost | Notes |
| --- | --- | --- |
| Apple Developer Program | **$99 a year** | Already applied for. |
| EAS Build, Free plan | $0 | Up to **15 iOS and 15 Android builds a month**, low-priority queue, **45-minute timeout**, 1 macOS build at a time. When the month's builds are used up, building stops until the 1st of the next month (no overage charges on Free). |
| EAS Update, Free plan | $0 | **1,000 monthly active users** (a device that downloads at least one update in the month), 100 GiB bandwidth, no overage. |
| EAS Submit, TestFlight | $0 | Apple doesn't charge for TestFlight (up to 100 internal and 10,000 external testers). |
| Google Play Console | $25 once | Not needed for this runbook (iOS only). |

**Might need a paid EAS plan (Starter, $19 a month with $45 of build credit, high-priority queue, 2-hour timeout, 3,000 update MAUs):**

- **More than 15 iOS builds in a month.** Each TestFlight build is one. EAS Update avoids most rebuilds (JS-only changes), and a local build (`eas build --local`) needs a Mac, which this setup doesn't have. A busy first month of fixing native issues is the most likely way to hit it.
- **A build over 45 minutes,** or a long low-priority queue on launch days.
- **More than 1,000 testers getting updates in a month.** Past the cap, extra devices don't get updates, so they'd miss an engine-bump update; the server-side engine (D14) and the banked-run rescue (C15) keep their runs safe, but they'd run old JS.
- Possibly **Cloudflare Pro** (about $20–25 a month) if Bot Fight Mode has to be replaced to let app traffic through (B8). That's a Cloudflare cost, not Expo's, and needs your approval like any paid service.

---

## Rollback

- **A bad build:** TestFlight → the build → Expire Build. Testers keep the previous build if they have it; otherwise ship a fixed one.
- **A bad update:** `eas update:rollback`, or republish the last good commit with `eas update --channel production --environment production`.
- **Testers stuck behind the version gate:** lower `MIN_APP_VERSION` in `src/lib/app-version.ts` and deploy; the gate rechecks on resume.

## Checklist

- [ ] Step 0: Apple membership approved; B1 to B5 cleared; work committed
- [ ] B4 decided: stealth off for the external beta, or a review account that can get in (the full order for lifting stealth is in `docs/runbooks/12_12_2026-LIFT-STEALTH.md`)
- [ ] B8 checked in the Cloudflare dashboard (Bot Fight Mode)
- [ ] Step 1: `eas-cli` installed, `eas login`, `eas whoami` shows the project's owner
- [ ] Step 2: `EXPO_PUBLIC_API_URL` set on Expo for `production` and `preview`
- [ ] Step 3: App Store Connect record created (name, bundle id `app.madeof`, SKU)
- [ ] Step 4: first production build succeeds (push: No; B9 checked in the log)
- [ ] Step 5: submitted; build processed; no "Missing Compliance"
- [ ] Step 6: internal group `Team`, build installed on your iPhone; cookies checked (sign in survives a relaunch, a guest Combine run keeps its board)
- [ ] Step 6: test information filled; external group `Playtesters` submitted for Beta App Review; approved; public link on
- [ ] Step 7: a test update published to `production` and seen on the phone after two cold starts
- [ ] Section 4 listing approved (later, before the store release)
- [ ] Section 5 privacy answers approved, privacy page updated to match (later, before the store release)
