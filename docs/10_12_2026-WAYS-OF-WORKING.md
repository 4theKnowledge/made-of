# Ways of working

Conventions for changing the app. They exist so that whatever a player can
see or receive can also be checked by an admin before it goes out. CLAUDE.md
points here. For the pm task workflow (tasks, comments, changelog), see
`pm/ways_of_working.md` instead.

Add a rule here when a review or bug shows that something was missed.

## The rule: anything a player sees outside the app gets an admin preview

Players see some output somewhere other than the page they were on:
- a link preview in a chat app;
- an email;
- an image in an email;
- text copied to the clipboard.

These are easy to break without noticing, because nobody on the team sees
them during normal use. So when you add or change one, also add or update
its preview in admin. Do it in the same task.

| Surface | Admin page | Where to register it |
| --- | --- | --- |
| Share text or link (a Share or Copy button) | `/admin/share` | A section in `src/app/admin/share/page.tsx`. For Combine result shapes, a preset in `src/app/admin/share/presets.ts`. |
| Link preview (`og:*` metadata, `opengraph-image`, an OG route) | `/admin/share` | A section that builds the preview with the page's own `generateMetadata` / `metadata`, plus its image URL |
| Email | `/admin/email` | `TEST_EMAIL_KINDS`, `TEST_EMAIL_LABELS` and `renderTestEmail` in `src/lib/email/test-emails.ts` |
| Image used in emails (e.g. `/combine/daily-card/[day].png`) | `/admin/share` (Daily card image section) | A section with the image URL |
| Site banner | `/admin/banners` | Already admin-managed |
| Combine theme or daily list | `/admin/combine/themes`, `/admin/combine/daily` | Already admin-managed |
| Pictograms | `/admin/pictograms` | Coverage audit; upload page |

If a new surface fits none of these pages, add a page and link it from the
right group in `src/app/admin/page.tsx`. Don't leave it with no preview at all.

## Sharing

- **Build previews with the real code.** `/admin/share` imports the real pages'
  `generateMetadata` / `metadata` and the real share-text builders
  (`cardSharePayload`, `linkShareText`). Don't copy their output into the
  admin page: a copy drifts from the real thing.
- **Keep share text in a pure function.** If a component builds its share text
  inline, move it into a plain function, as `src/components/link/share-text.ts`
  does. Then the admin page and tests can call it.
- **Combine result cards** use one query format, in `src/combine/share-card.ts`.
  The Share button, the public `/combine/s` page and the `/combine/og` image
  all read it. When a card gains a new shape, add a preset for it.
- **Old link formats.** We're in beta: when the card format changes, drop the
  old keys rather than keep them working (T-0484 removed chapter-era links).
  Revisit this at launch.
- **Share pages and their images are public, even in stealth mode.** Draw
  them from the query string plus public live data only, such as live items
  from `getLiveSnapshot()`. Never use a session or draft content.

## OG and email images (next/og, satori)

- Satori renders a subset of HTML and CSS. It has no
  `dangerouslySetInnerHTML`, so draw pictograms as
  `<img src={pictogramDataUri(svg, size)}>` from `src/pictograms/static-svg.ts`.
  Item pages' OG images returned a 500 until T-0484 fixed this.
- Every element with more than one child needs `display: "flex"`.
- After changing an image, open it at `/admin/share`. A broken image shows up
  there as a blank preview, where it would otherwise fail silently in chat apps.

## Emails

- New email: render it through a function that the sender and the test page
  share. Then add a test kind in `src/lib/email/test-emails.ts`. A test copy
  must never be able to unsubscribe anyone or sign anyone in, and it must not
  write to `notification_sends`.

## Combine changes

- Bump `ENGINE_VERSION` on any change to scoring or state (see CLAUDE.md).
- For endless balance changes, run the career sim before and after, and put
  the numbers in the task:
  `npx tsx src/combine/__tests__/novelty-sim.ts everything 3 25 300`. It plays
  whole careers, with the collection carrying over between runs. It reports
  score, score by turn 100, helpers held and how runs end, grouped by how much
  of the collection the player already has.
