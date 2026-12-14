# KB MCP tool gaps (found in use)

Status: all closed, 14 Dec 2026 (found in T-0769; built in T-0768, T-0771,
T-0772, T-0773, T-0774). Add new gaps below as they come up.

These gaps showed up while filing about 360 new items and fixes on prod
through the `made-of-kb-prod` MCP (T-0754, T-0757, T-0758, T-0761). Each
entry says what happened, the workaround we used, and the fix to build.
The pre-launch gaps G1 to G8 are in the playbook
(`docs/12_12_2026-KB-MCP-PLAYBOOK.md`, section 9); this list is what came
after. The filing rules, with the tools that closed these gaps, are in
`docs/runbooks/14_12_2026-KB-CONTENT-RULES.md`, section 9.

When a gap is fixed, mark it **(done, T-xxxx)**, say what was built, and
drop the workaround from the content rules.

## Proposals and batches

### U1. A second `recipe.add` for one item in one batch always goes stale **(done, T-0768)**

- **Seen:** batch `c925bf66` (sink, hairbrush, ruby, sapphire, tie). All
  five second recipes went stale at impact time, and `kb_proposal_revise`
  answered "nothing to change".
- **Why:** `recipe.add` records the item's recipe signatures as
  `expected`. Apply checks them unchanged (`src/lib/kb-proposals/engine.ts`,
  `sameValues(current, p.expected)`). By then the first `recipe.add` has
  added a recipe, so the second one never matches.
- **Workaround:** one `recipe.add` per item per batch. We withdrew the
  second recipes, to refile once the first batch is approved.
- **Fix:** T-0768. Filing already sees the batch's earlier proposals
  (`contextBefore`), but `recipe.add` reads its `expected` recipes from the
  database and ignores them. Adding a recipe never conflicts with other
  recipes, so make `recipe.add` stale only when its own part signature
  already exists (`src/lib/kb-ops/play-ops.ts`).
- **Built:** `recipe.add` goes stale only when its own recipe already
  exists (an op's `matches`, `src/lib/kb-ops/play-ops.ts`), so proposals
  filed before the fix apply too.

### U2. Slug refs reach only items added earlier in the same batch **(done, T-0773)**

- **Seen:** items held back because a part waits in another open batch:
  - steel wire, spring, whisk, tongs, corkscrew and stapler (tungsten carbide)
  - nuclear power station (uranium)
  - car battery and stained glass window (lead)
  - titanium for jet engine and submarine
  - dam for hydroelectric power station
- **Workaround:** hold the item until its part is approved, or use a live
  stand-in (jet engine = nickel + chromium).
- **Fix:** let a proposal reference an item from another open batch, and
  record the dependency. Approval then refuses, or approves the
  dependency's batch first, when that batch isn't approved yet. The review
  page should show the dependency.
- **Built:** a batch's `dependsOn` (`kb_batch_new`, `kb_batch_edit`) names
  the batches whose new items and sources it may use. Approval refuses
  (409 `depends_on_open`) until they have nothing left to decide; the
  impact report applies them first; `/admin/kb` shows them. No cycles.

### U3. A batch's summary can't be edited, and an empty batch can't be closed **(done, T-0771)**

- **Seen:** agents created placeholder batches meaning to fill in the
  summary later, leaving two empty batches behind (`4317e4bf`, `7b6edf25`).
  Batch 1's summary still says toffee apple uses fire, which it doesn't.
- **Workaround:** write the summary last and file the batch once (content
  rules section 9). Empty batches are ignored.
- **Fix:** let the batch's author edit its summary while it has open
  proposals, and add a close or withdraw for a batch with no open
  proposals.
- **Built:** `kb_batch_edit` (title, summary, `dependsOn`) and
  `kb_batch_close` (withdraws what is still to decide; takes no more).

### U4. A batch holds at most 200 open proposals **(done, T-0771)**

- **Seen:** batch 1 hit `batch_full` (409) at 200. One agent withdrew its
  32 proposals and refiled the full set in a new batch (`4d59ba68`).
- **Why:** `MAX_OPEN_PER_BATCH = 200` (`src/lib/kb-proposals/engine.ts`).
  A new item costs about 4 proposals (source, item, recipe, publish), plus
  one membership call per group.
- **Workaround:** plan about 40 items a batch.
- **Fix:** `kb_batch_new` could take an expected size and warn early, or the
  tools could report proposals left in the batch on every call. The cap
  itself is fine: it keeps reviews readable.
- **Built:** every filing answers with `room`; `kb_batch_new` refuses a
  `plannedProposals` over 200 before making the batch.

### U5. A stale proposal can't be refreshed **(done, T-0768)**

- **Seen:** with U1. `kb_proposal_revise` with nothing changed answered
  "nothing to change". That message comes from the MCP itself
  (`apps/kb-mcp/src/propose-tools.ts`), which refuses a revise that changes
  no field before asking the server. The server's revise would re-capture
  `expected` and reopen the proposal, but no tool can ask it to.
- **Fix:** a revise with no changes refreshes the proposal (re-captures
  what it replaces and reopens it). Stale reasons name the earlier
  proposal in the batch that changed the same target.
- **Built:** an empty `kb_proposal_revise` refreshes; a stale reason names
  the proposal (and batch) that changed the same target.

## Checking before filing

### U6. No search of open proposals by item name **(done, T-0771)**

- **Seen:** each agent paged through `kb_proposals_list` across batches to
  check that a new item wasn't already proposed elsewhere. Some only
  checked the first page.
- **Fix:** let `kb_item_search` include open `item.add` proposals (marked as
  proposed, with their batch), or add a search on proposals by name.
- **Built:** `kb_item_search` with `q` also lists matching open `item.add`
  proposals, with their batch (`proposed`).

### U7. No membership check for a list of items **(done, T-0771)**

- **Seen:** agents searched each part one at a time to confirm it is a live
  Everything member. Some skipped the check and left it to impact.
- **Fix:** a batch lookup, "these slugs: live? in theme X?", in one call.
- **Built:** `kb_items_lookup` (`GET /api/admin/kb/items/lookup`): up to
  100 slugs or ids, each with status, membership of `theme` and the
  proposal that would add it.

### U8. Shared recipes across open batches are not flagged **(done, T-0772)**

- **Seen:** microphone (batch 9) and generator (batch 7) were filed with the
  same recipe, magnet + copper wire. Each batch's impact report looks only
  at itself, so nothing flagged it. (Shared recipes are allowed: the player
  picks. But the reviewer should see it.)
- **Fix:** the impact report, or `kb_audit duplicates`, should also check
  against open proposals in other batches.
- **Built:** the report's `shared` lists added recipes with the same
  ingredients as another item's recipe, live or proposed in another open
  batch (a note for the cross-batch ones).

## Impact reports

### U9. A change in ages can't be traced to a proposal **(done, T-0772)**

- **Seen:** batch 1's impact shows Everything going from 17 ages to 16. The
  batches filed after it keep 17, and the cause was not found.
- **Fix:** the report should say which proposals move the age count
  (re-measure with each proposal left out, or name the items whose band
  changed).
- **Built:** each theme's `ageMoves` lists the items whose age band moved,
  biggest first; a change in the age count adds a note naming them.

### U10. Impact output is large **(done, T-0771)**

- **Seen:** `kb_batch_impact` lists every proposal's outcome. A 180-proposal
  batch returns about 180 lines of `applied` before the report, which eats
  agent context.
- **Fix:** by default, list only proposals that don't apply (stale or
  failed), with counts for the rest. Add a flag for the full list.
- **Built:** `kb_batch_impact` returns counts and only the proposals that
  wouldn't apply; `full` gives every outcome.

### U11. No combined impact for several open batches **(done, T-0772)**

- **Seen:** ten item batches were open at once, each measured on its own
  against live content. What approving them all together does (ages,
  promotes, partner frequencies, total re-measure) isn't shown anywhere.
- **Fix:** `kb_batch_impact` takes several batch ids and measures them
  applied in order.
- **Built:** `kb_batch_impact` with `batchIds` (`GET /api/admin/kb/impact`)
  measures up to 20 batches applied together in order.

## Evidence and balance

### U12. Evidence can't be filed in the same batch as its recipe **(done, T-0774)**

- **Seen:** every new item takes two rounds: its batch adds the recipe,
  and evidence waits for the link id that only exists once it is applied
  (content rules section 2).
- **Fix:** let `evidence.add` name its link by item, recipe part and
  type instead of a link id, so it can follow the `recipe.add` or
  `link.add` in the same batch and resolve at apply.
- **Built:** `evidence.part` (`kb_propose_evidence` with `part`): the link
  named by item, type, part and optionally the recipe's label, resolved at
  approval.

### U13. Nothing warns about universal keys **(done, T-0772)**

- **Seen:** the content rules cap fire at a few dozen uses and ask agents
  to vary partners (sun for raisins, salt and vanilla in one day), but
  nothing checks it. The promotions audit already counts partners.
- **Fix:** the impact report warns when a batch makes an item a part of
  many more recipes (fire, water, sun, steel and the like), with the
  before and after counts.
- **Built:** the report's `partners` lists the parts used in more recipes
  than before; a `universal_key` warning fires once an item goes into 3%
  of a theme's recipes (at least 25).

## Limits to plan around (not bugs)

- **Rate limit:** 120 calls a minute per token, shared by every agent using
  it, and within that 6 `kb_batch_impact` calls a minute
  (`src/api/rate-limit.ts`, `adminToken` and `adminTokenImpact`). Four
  agents at once ran without 429s; five worked with retries. Agents
  re-running impact in a loop hit the 6 first.
- **Re-measure:** approving a play-affecting batch doesn't re-measure the
  daily's difficulty. The next schedule build does (nightly, or Regenerate
  on `/admin/combine/daily`).
- **Sources:** britannica.com refuses fetches (403); several recipe sites do
  too (bbcgoodfood, seriouseats, simplyrecipes, allrecipes). The Wikipedia
  API sometimes returns 429; the page itself still fetches.
