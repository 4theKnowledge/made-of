# KB content rules: items, recipes, sources and filing

Status: live. The rules for what goes into the Made Of knowledge base and how
to add it. Moved out of `docs/12_12_2026-KB-MCP-PLAYBOOK.md` section 8 on
14 Dec 2026 (T-0764) and updated with what the first production passes
taught (T-0747, T-0752, T-0754, T-0757, T-0758, T-0761). The playbook still
owns the MCP itself: tools, proposal classes, the impact report and the
approval flow.

Who reads this: anyone, human or agent, adding or changing items, recipes,
links, evidence, sources, pictograms or theme membership, whether through
the KB MCP (proposals at `/admin/kb`) or the admin screens.

---

## 1. What belongs in the KB

Made Of shows what anything is made of, traced back to the big bang, with
sourced evidence for every link. An item belongs if it has an honest
"made of" (or "evolved from", "comes from") story that a source can back.

**The test** (decided 14 Dec 2026): an item is a *material thing*, an
object, substance or living thing that lasts over time. You can point at
it and say "this is made of these things, and this step turned them into
it". Three kinds of thing fail the test:

| Not an item | Why | Examples |
| --- | --- | --- |
| Events and processes | Something that happens, not something that is | wind, tornado, rainbow, aurora, thunderstorm |
| Abstract energy and properties | A quantity or condition, not a stuff | heat, temperature, pressure |
| Features and sites | Defined by shape or place, not by what they are made of (a cave is a hole; a mountain is rock, which is already an item) | mountain, cave, river, island, beach |

Deliberate exceptions:

- **The cosmic origin chain.** Big bang, supernova and neutron star
  merger are events, but they are the roots everything traces back to.
  Add no new events beyond this chain.
- **Built places.** City, farm, factory and power plant are assemblies
  rather than single objects. They pass because people build them from
  parts. City is the borderline case.
- **Fire.** A flame is a process. It passes as one bounded, visible item
  under the limits below.
- **Hot spring pool.** A landscape that predates the rule. It is not a
  precedent.

When in doubt, apply the test before the examples below.

- **Yes:** materials, foods, objects, tools, machines, buildings, living
  things (through evolution or domestication), minerals and gems, elements,
  cosmic objects of the origin chain (star, sun, supernova, nebula, black
  hole, galaxy), and built places (house, farm,
  factory, power plant).
- **Natural landscapes, no** (decided 14 Dec 2026): mountain, beach,
  desert, cave, island, forest, river, volcano. They are features, not
  things made of something, and their recipes end up loose. Their
  materials (rock, sand, magma, granite, limestone) are fine. Hot spring
  pool predates this rule; leave it unless it is reviewed on its own.
- **Planets, moons and comets, no** (decided 14 Dec 2026): earth, moon,
  Mars, Saturn, comet, asteroid. They are places in the sky, not things
  anything is made into, and their recipes are lists of layers (earth =
  rock + iron + water). The origin chain stays: star, sun, supernova,
  nebula, black hole, galaxy, which are how the elements came to be.
- **Weather, no** (decided 14 Dec 2026): cloud, rain, snow, fog, hail,
  frost, and anything made from them (snowman, igloo). Water as a material
  is fine: water, ice, steam.
- **Things that happen, no:** wind, tornado, thunderstorm, rainbow, aurora,
  and similar events. Their recipes end up loose (rainbow = rain + sun) and
  can't carry evidence. Lightning is weather: leave it out.
  a source states.
- **Energy as an abstract, no.** There is no `heat` item and there won't be
  one: heat truthfully belongs in almost every recipe, so it would be a key
  that fits everything. The tool that supplies it (oven, furnace, kiln,
  frying pan, coffee roaster) carries it instead.
- **Fire, yes, as one item, used sparingly** (decided 14 Dec 2026). Fire is
  made from wood + oxygen. Use it only where an open flame is the actual
  step: campfire, torch, roasting, toffee apple, the first pottery and
  charcoal before kilns, glassblowing. Where a specific tool does the job
  (oven, furnace, kiln), use the tool. Keep fire's uses to a few dozen,
  each sourced, and check its count in the impact report's `partners`
  after every batch.
- **Aim for things people know and want to find.** Familiar end products
  (pizza, guitar, skateboard) keep Combine interesting; add an industrial
  intermediate only when it makes a real recipe possible for something
  players care about (patterned wafer, steel wire, ion-exchange resin).
- **Never duplicate.** Search names, plurals, synonyms and near-spellings
  before adding one: `kb_item_search` lists live items and, with `q`, the
  items open batches propose; `kb_items_lookup` checks a list of slugs at
  once. "marbles" exists, so the rock is not "marble" without a clear name.

## 2. Items

- **Name:** lowercase, the everyday name ("milling machine", not "gear
  hobbing machine"), singular unless the plural is the thing (marbles,
  chopsticks, raisins). Rename via `name`; never touch `slug`.
- **Tier:** F Primordial, N Natural, M Mixed, C Crafted, P Processed,
  S Synthetic. Match the tier of similar existing items rather than
  reasoning from the label alone (kitchen tools and machines are P, power
  plant is S, raw minerals are N).
- **Kind:** one of the twelve in `kb_kinds_list`, chosen by the tests in
  2.2, in order. Kind is game logic, not just a label: Combine's kind
  missions, ship missions and dealer read it, so changing a kind into or
  out of `object`, `food`, `tool`, `part` or `information` changes which
  items count for ship missions. A new kind needs a label, description and
  fallback pictogram, and is a game decision, not a content one.
- **Fact:** one or two plain, true sentences that describe the thing and
  thread through what it is made of. See 2.1.
- **firstAppeared:** only when a source gives it. Formats in use: `1830`,
  `~1650`, `~-350` (BC), `~-6000`, `15ka`. Leave it empty rather than guess.
- **Status:** new items are `draft`. Publishing, Everything membership and
  the first recipe go in the same batch as the item, so an approved item
  is playable at once. Ids are UUIDv5 from the slug (the API does this).
- **Every item needs a recipe that reaches big bang.** Nothing has to use
  it (an end product is fine), but an item with no recipe is an orphan and
  the impact report blocks it.
- **Evidence goes in the same batch; the pictogram comes after approval.**
  `kb_propose_evidence` with `part` names the link by its item, type and
  part, so it can follow the recipe that adds it (U12). A draft item can't
  take a pictogram: note it as a follow-up.

### 2.1 Facts (decided 15 Dec 2026, T-0789)

A fact is what a player reads when they discover the item: in Combine's
discovery toast, on the item card and page, and in its link preview. It
does two jobs at once: it says what the thing is or how it works, and it
walks through what it is made of, so the player sees the recipe in it.
The loudspeaker is the model:

> A coil of wire pushes against a magnet to shake a paper cone, and the
> shaking air is the sound.

Its parts are magnet, copper wire, paper and plastic. The fact never lists
them; it uses them.

**The style**

- **One or two plain sentences**, about 220 characters at most. No lists,
  no semicolon chains of parts.
- **Name the parts in everyday words**, close enough that a player makes
  the link to the tile without being handed its name: "a coil of wire" for
  copper wire, "a paper cone" for paper, "a ladder of two steel rails" for
  steel. Not "copper wire, paper and plastic".
- **When the tile name already is the everyday word, use it**: milk, salt,
  clay, cement, water, olive oil, shears. Elements are always named
  (hydrogen, iron).
- **Many parts: name the telling three or four**, the ones that make the
  thing what it is, not all of them. A smartphone: "a screen under glass,
  chips on a circuit board, a battery and a camera lens".
- **Keep a good hook** from the old fact (a date, a number, a surprise) and
  add the materials to it rather than dropping it.
- **Raw items with no recipe say where they come from**, from their
  comes-from (`s`) or evolved-from (`e`) links: iron is thrown out when
  stars explode, salt is what's left when seawater dries.
- **A recipe that is just the plant or animal** (rice from rice plant):
  say so plainly ("the grain picked from a rice plant") and add nothing
  from memory to dress it up.
- **When a link note says the tile simplifies** (a battery's copper wire is
  really foil), the fact describes the real thing. The fact must be true;
  the hint can be looser.
- **Leave a fact that already does this.** If the old fact describes the
  thing and already names its parts (water: two hydrogen atoms and one
  oxygen), don't rewrite it for the sake of it; re-filing the same text
  only re-stamps it.

**What it may say**

Only what the item's recipe parts, their link notes, the old fact or a
cited source support. No claims from memory, no invented dates, and
firstAppeared is not a hook unless a note or source backs it. Small
plain-English glosses ("ground" coffee, a chair "with a back") are a
judgment call for the reviewer; when in doubt leave them out. Never use a
canary link.

**Examples from the pilot**

| Item | Fact |
|---|---|
| lorry | A diesel engine on a ladder of two steel rails, rolling on road wheels. Karl Benz built the first lorry with an internal combustion engine in 1895. |
| brick | A block of clay baked hard in a kiln. The first bricks were just mud dried in the sun; firing them came thousands of years later. |
| pencil | Graphite and clay in a painted wooden case, with a rubber held on by a metal band. A famous 1958 essay, "I, Pencil", said no one person on Earth knows how to make one from scratch. |
| honey | Nectar sipped from flowers, which bees thicken and seal in wax. Kept dry, it practically never spoils. |
| iron | Iron is where fusion in stars ends, so making anything heavier costs a star energy. It is thrown out when stars explode. |

**Drift.** Every fact is stamped with the recipes it was written against
(`items.fact_recipe_key`, T-0788), when its proposal is approved or it is
saved in the admin editor. A batch that changes a stamped item's recipes
gets a `fact_stale` warning in its impact report: rewrite the fact in the
same batch, or straight after, or, when it still reads true, confirm it
with `kb_propose_fact_confirm` (no text change; approval re-stamps it,
T-0791). A fact kept as it is in a rewrite is confirmed the same way. The `facts` audit lists `fact_stale`,
`fact_unstamped` (never written against its recipes) and `fact_missing`.
A new item's fact follows this style from the start, in the same batch as
its recipe.

### 2.2 Kinds (decided 16 Dec 2026, T-0802)

A kind says what sort of thing an item is. There are twelve, they are
flat, and every item has exactly one. Pick it by asking these questions
**in order** and stopping at the first yes. The order settles the
borderline cases: a cheese is food before it is a substance, a coal mine
is a place before it is anything else.

| # | Kind | Test: is it… | In | Not in |
|---|---|---|---|---|
| 1 | `cosmic` | a thing or event on the scale of stars and galaxies? | big bang, star, supernova, black hole | meteorite (mineral) |
| 2 | `element` | one chemical element, as the element? | iron, oxygen, gold | aluminium metal, steel (substance) |
| 3 | `living` | alive, or a group or lineage of living things? | apple tree, bee, yeast, mammals, LUCA | apple (food), wood (substance) |
| 4 | `place` | somewhere you go, a building or a site fixed to the ground? | house, mine, refinery, data centre, hydrothermal vent | tent, campfire (object) |
| 5 | `information` | made for the information it carries? | book, map, newspaper, vinyl record, postage stamp | painting (object) |
| 6 | `food` | mainly eaten or drunk, or cooked with? | apple, flour, salt, lasagne, tea, tea bag | the plant it grows on (living) |
| 7 | `energy` | a made fuel, or burning itself? | charcoal, coke, petrol, diesel, biogas, fire | coal, crude oil, natural gas (mineral: dug up, not made) |
| 8 | `mineral` | found in nature as it is, not alive and not made? | rock, ore, gems, sand, water, air, crude oil | refined copper (substance) |
| 9 | `substance` | a material, measured as an amount, used to make other things? | steel, glass, cotton, plastic, paint, DNA | shampoo, glitter (object: bought to use as they are) |
| 10 | `part` | counted, and used built into something bigger? | gear, piston, wheel, engine, door, window, microchip, lung, ribosome | a finished machine you use on its own |
| 11 | `tool` | counted, and its job is to make, cut, cook, clean, measure or work on other things? | knife, kettle, loom, tractor, broom, washing machine, microscope | a vehicle that only carries people (object) |
| 12 | `object` | any other finished thing made for people to use, wear, ride, play with or keep? | chair, shirt, bicycle, guitar, doll, smartphone, soap | |

Notes:

- **Parts of living things are parts.** Organs and organelles (eye, lung,
  chloroplast, ribosome) pass test 10, and sub-kinds keep them apart from
  machine parts (below).
- **Raw fuels stay minerals.** Coal, crude oil and natural gas are dug up
  (test 8); what people make from them to burn is energy (test 7).
- **Finished consumer goods that are materials** (shampoo, toothpaste,
  glitter, play dough, cling film) are objects: they are bought to use as
  they are, not to make things from, and they count as finished things for
  ship missions.
- **Ice** was ruled a substance before these tests (section 2, earlier
  rule); by test 8 it is a mineral, like water (decided 16 Dec 2026:
  mineral, sub-kind fluid).
- **Soil and leaf litter** hold living things but are not alive: they are
  substances, sub-kind natural material (decided 16 Dec 2026).

**Misfiled on prod at 16 Dec 2026** (1,007 items checked against the
tests; filed as kind changes, class C, and approved the same day):

| Item | Now | Test says | Ship missions |
|---|---|---|---|
| data centre | information | place | leaves the finished set |
| biogas | substance | energy | no change |
| tea bag | object | food | no change |
| window | object | part (doors are parts) | no change |
| washing machine, printer, broom, sponge, wheelbarrow, telescope | object | tool | no change |
| soil, leaf litter | living | substance (reviewer's call) | no change |
| ice | substance | mineral (reviewer's call, test 8) | no change |

**Sub-kinds.** A kind can have sub-kinds, one level deep, to group items
within a big kind (food has 250 items, object 225). An item's sub-kind is
optional and must belong to its kind. The game never reads sub-kinds:
missions and the dealer go on reading the kind, so a sub-kind edit
reaches new runs only, like any content edit (runs replay on the
bundle they started with, T-0767). **Missions use them** (decided 16 Dec
2026): a kind mission can target a sub-kind ("Make 3 drinks", "Make 2
vehicles") as well as a kind, which gives missions more variety than
twelve kinds can; a sub-kind counts towards its kind's missions too. A
bundle item carries `subkind` only when it has one, so bundles built
before sub-kinds, and every run on them, deal exactly as before: no
`ENGINE_VERSION` bump. A sub-kind's mission noun ("drink", "drinks")
lives in `KIND_NOUN` in `packages/core/src/combine/mission-examples.ts`;
a new sub-kind without one reads "<label> thing". The ops stay class N
even so: a sub-kind edit changes which missions new runs can deal, the
way a new item does, and ends no run. Sub-kinds are rows
in the kinds table with a `parent` (one level deep) and an item's is
`items.subkind`; an item's `kind` is always top-level, and the API refuses
a sub-kind there. Proposed with `kb_propose_subkind`,
`kb_propose_item_subkind` and `kb_propose_kind_text`; the `kinds` audit
lists undescribed kinds, mismatches and live items still without one.
Item pages (web and app), the Combine item card and the app's
collections show the sub-kind's label in place of the kind's and group
by it (T-0813, `docs/11_12_2026-APP-DESIGN.md`). Admins can also set an
item's sub-kind in the item editors (`/admin/items`, `/admin/tree`, the
app) and add one under its kind at `/admin/kinds`; KB work still goes
through proposals. Still to come: a pictogram fallback through the
sub-kind.

Sub-kinds (filed 16 Dec 2026; each one's description, in `kb_kinds_list`, says what is in it). Small kinds get none:

| Kind | Sub-kinds (code) |
|---|---|
| living | plant (`plant`), animal (`animal`), fungus (`fungus`), microbe (`microbe`), lineage (`lineage`) |
| food | produce (`produce`), ingredient (`ingredient`), dish (`dish`), baking (`baking`), sweet (`sweet`), drink (`drink`) |
| substance | metal (`metal`), plastic and rubber (`plastic`), fibre, fabric and paper (`fibre`), natural material (`natural-material`), building material (`building-material`), paint, ink and glue (`coating`), biomolecule (`biomolecule`), chemical (`chemical`), chip material (`chip-material`) |
| object | clothing and accessories (`clothing`), furniture and fittings (`furniture`), vehicle (`vehicle`), toy and game (`toy`), celebration (`celebration`), sport (`sport`), musical instrument (`instrument`), container (`container`), device (`device`), stationery (`stationery`), art (`art`), household (`household`) |
| tool | kitchen and home (`kitchen-home`), hand tool (`hand-tool`), machine (`machine`), science and medicine (`science-tool`), farm and building (`farm-tool`) |
| part | body part (`body-part`), electronic part (`electronic-part`), component (`component`) |
| mineral | rock and mineral (`rock`), ore (`ore`), gem (`gem`), fluid (`fluid`) |
| place | building (`building`), works (`works`), infrastructure (`infrastructure`), outdoor place (`outdoor`) |
| cosmic, element, information, energy | none: under 50 items each |

A new sub-kind needs a label and a description that says what is in and
what is not, like the table above. Add one when a kind's sub-kind would
otherwise hold more than about 80 items, or when two clear groups share
one.

## 3. Recipes and links

### 3.1 Link types

| Type | Up / down | Where |
| --- | --- | --- |
| `f` | Made from / Goes into | recipe |
| `w` | Made with / Used to make | recipe |
| `n` | Depends on / Makes possible | recipe or item |
| `s` | Comes from / Source of | item |
| `e` | Evolved from / Evolved into | recipe |

Use `w` for tools and machines, `f` for materials that end up in the thing,
`n` for a condition the process needs (pressure, oxygen, a pollinator).

### 3.2 Size

- **Two to four parts** where the science allows. Long recipes are hard to
  find on the board.
- **Over 7 parts is an endgame tile:** it plays only for an end product
  (nothing else in the theme uses the item), stays out of generated daily
  lists, and suits completionist items like car or smartphone. An
  ingredient over 7 parts is dropped and dealt as a raw tile nobody can
  make (T-0736): split it with an intermediate item instead (T-0733's
  patterned wafer).

### 3.3 Promotes

A **promote** is a recipe with exactly one playable part (recipe-scoped f,
w, n, e, deduped, self-reference removed). On the board it can't fire by
placing tiles; the player uses the promote action, which costs a turn.

1. **Genuine one-step changes stay promotes.** Evolution and domestication
   lineages (apple tree from flower, dog from wolf), a fruit or seed
   harvested from its plant (apple from apple tree), an element made in a
   star or supernova, something that simply forms or is secreted (beeswax).
   That is what promote is for.
2. **Otherwise find the missing real part.** Most transformations need a
   second thing: a tool (`w`: a churn, a kiln, a lathe), a condition (`n`:
   a pollinator, pressure), or a co-ingredient (`f`: grape + yeast). Add it
   only if a source names it.
3. **Don't invent a partner to dodge a promote.** If the right part
   doesn't exist, keep the promote and list "needs new item: X"; adding
   that item is a separate, sourced change (T-0758).
4. **Edit in place.** Add the part to the existing recipe rather than
   delete and recreate it: the recipe id carries `reactions` and its
   `position` (0 is primary). If the one-part recipe is also true on its
   own (fresh olives and cured olives), add a second, labelled recipe
   instead.
5. **Add before you remove.** Removing a promote first can strand a theme
   member.

### 3.4 Shape of the graph

- **Shared recipes are fine.** When one set of ingredients makes several
  items (`same_recipe` in the duplicates audit: wood + steel makes saw,
  hammer, press and more), Combine opens a picker and the player chooses
  which item to make (`packages/core/src/combine/engine/engine.ts`, the
  `outputs` picker, T-0270). Nothing is left to chance. Prefer a distinct
  recipe when the sources give one; change a shared recipe only when it is
  wrong or vague for that item.
- **Avoid universal keys.** If every fix uses fire, water, air, sun,
  steel, wood, flower or star, those tiles open everything and the board
  gets easier but duller. Use them only when the source makes them the
  specific step, and vary partners (one pass made sun the partner for
  raisins, salt and vanilla in a single day: that is the limit). The impact
  report lists the parts a batch uses more (`partners`) and warns
  (`universal_key`) once an item goes into 3% of a theme's recipes, and at
  least 25 (U13).
- **Prefer the specific tool.** "Made with lathe" teaches more than "made
  with factory".
- **Don't gate an early material behind a late one.** Making aluminium
  metal need a power plant (true: smelting is electrolysis) pushed it and
  everything after it much later, dropped Everything from 17 to 16 ages
  and re-measured 563 items. Charcoal needing a kiln made a loop through
  kiln's own charcoal recipe. Watch the impact report's ages and re-measure
  count: a change to a common early material (coal, crude oil, natural
  gas, charcoal) that re-measures hundreds of items needs a strong reason.
- **Keep parts in the same themes.** A recipe drops out of a theme if any
  part is outside it (`src/combine/data.ts`). Put a membership change for
  a new partner in the same batch.
- **One recipe per real method, labelled.** "synthetic", "cured", "dew
  retted", "pole lathe", "alnico". Position 0 is the primary one.

## 4. Evidence and sources

- Every non-canary link should have at least one `supports` evidence entry
  citing at least one source.
- **No unverified citations.** Fetch the page (or have the book) and write
  in the evidence `summary` what that source says about this link, in
  plain words. If you can't verify, leave the link unevidenced and say so.
- **Search first** (`kb_source_search`); never create a second code for the
  same work.
- **Codes:**
  - authored papers and books: `src:<first-author-surname>-<year>`
  - Wikipedia: `src:wikipedia-<article-slug>`
  - other unauthored pages: `src:<site>-<topic>` (e.g. `src:madehow-button`)
  - patents: kind `paper` (there is no patent kind), surname-year code
- If a code is only proposed in another open batch, propose it again in
  yours with the same code and url. The second `source.add` goes stale
  harmlessly once the first is approved, and evidence citing the code
  resolves either way.
- Record `kind` honestly: `paper`, `review`, `book`, `encyclopedia`,
  `government`, `museum`, `university`, `industry`, `news`.
- Record disagreement: add a `contradicts` entry rather than ignore it.
- Fetching: Wikipedia works; britannica.com returns 403 to fetchers;
  madehow.com works over http.

## 5. Confidence

| Level | Use when |
| --- | --- |
| `established` | Textbook or encyclopedia consensus; at least two independent sources or one review |
| `strong` | One authoritative source, or the source supports the part but not every detail (a stand-in item, one method among several) |
| `debated` | Credible sources disagree (both stances recorded) |
| `hypothesis` | Proposed, not yet supported |

The Daily link walks only `established` and `strong` links, so lowering one
below `strong` takes it out of Link generation and free play (class L).
Raising needs new evidence in the same change. A contradicting source about
a side claim (already covered by the link's note) is not a reason to lower
the link itself.

## 6. Canaries

- Canaries are planted, plausible, false links that prove copying. They
  are visible in API responses only; item pages, search, the sitemap and
  `llms.txt` filter them (CLAUDE.md hard rule; `src/data/canaries.ts`).
- Always **item-level** (`itemId` set, no recipe). Type `f` or `n`,
  between items of similar tier and era, confidence `strong`, **no
  evidence**, note starting `canary:`.
- Keep the set small and secret: never write canary details into docs,
  changelog entries, commit messages or batch summaries, and never cite a
  canary or add evidence to one.
- Canary links are moves in the Daily link, so adding one is class L.
  Approving a canary proposal is the owner's call.

## 7. Pictograms

- 32×32 inner SVG, allowed elements and attributes only, colour only
  through classes `b`, `l`, `k`, `w` (`src/lib/bulk-upload/pictogram-style-guide.ts`,
  enforced by `packages/core/src/pictograms/sanitise.ts`). **No `<text>`:**
  the app drops it, so a labelled pictogram shows blank on phones (T-0747
  redrew 20 of them).
- Read the style guide (`kb_pictogram_style`) and two or three existing
  pictograms of the same kind first; match their weight, and keep a family
  shape across related items (cylinder, flask, ingot) with one cue for the
  item.
- An item pictogram overrides its kind's; prefer fixing a kind pictogram
  when many items share a weak fallback.
- Pictograms show in share and OG images: check `/admin/pictograms` and
  `/admin/share` in light and dark after a batch.
- Pictogram edits never end runs.

## 8. Themes

- Membership is curated in Postgres (`/admin/combine/themes`);
  `isCombineExcluded` trumps it.
- Every membership change bumps `collectionVersion`: batch membership
  changes into one call per theme.
- Removing members is proposed as class C, with the player counts the
  impact report shows: players' discoveries stay but the items vanish from
  the theme's collection.
- The active daily theme is the sensitive one: any recipe change in it
  triggers a difficulty re-measure, and scheduled dailies must stay
  reachable.

## 9. Filing changes (KB MCP)

The gaps these rules used to work around, and the tools that closed them,
are in `docs/runbooks/14_12_2026-KB-MCP-TOOL-GAPS.md`.

- **One task per piece of work,** and every batch carries its `taskId`.
- **Batch size:** a fix or a single new item with its swap is its own
  batch. For a drive of new items, batches mix themes, with every item
  standing on its own so the reviewer can reject any one. An item that uses
  another new item goes in the same batch as it, or in a batch started with
  `dependsOn` naming that batch: slug refs and source codes then resolve
  across them, the impact report applies the dependency first, and the
  reviewer must decide the dependency first (U2).
- **A batch holds at most 200 open proposals** (`MAX_OPEN_PER_BATCH`,
  `src/lib/kb-proposals/engine.ts`; 409 `batch_full`). A new item costs
  about four (source, item, recipe, publish) plus a shared membership call,
  so **plan 40 new items a batch**, not 50: batch 1 of T-0761 ran out at
  about 47 and had to move a group into an overflow batch. Give
  `kb_batch_new` your `plannedProposals`, and watch `room` in each filing's
  answer (U4).
- **Keep the summary true.** Research and decide first, and put in the
  summary what you expect the impact report to say. If the batch changes,
  fix the summary with `kb_batch_edit`; close a batch you abandon with
  `kb_batch_close` rather than leaving it empty (U3).
- **Order inside a batch matters.** Proposals apply in sequence: add a
  recipe before an in-place parts edit on the same item, sources before
  the evidence citing them, the item before its recipe, membership and
  publish.
- **Several recipes for one item can go in one batch** (fixed in T-0768).
  A stale proposal says which earlier proposal changed its target; if its
  payload is still right, `kb_proposal_revise` with no changes refreshes
  it (U5).
- **Item refs use the slug,** hyphenated (`wellington-boots`), not the
  name.
- **Run `kb_batch_impact` on every batch** and fix anything blocking
  (unbuildable members, orphans, dead-end raws). Report the warnings to
  the reviewer: any runs ending, the daily re-measure count, ages (the
  report names the items whose age moved most), universal keys, and any
  Daily link par change. With several batches open, measure them together
  (`batchIds`) to see the lot, including recipes they share.
- **Timing for the reviewer:**
  - Approving a play-affecting batch reloads the snapshot; new runs get the
    change. Since T-0767 every run is pinned to the bundle it started on and
    plays it out, so approvals end no pinned run. Runs started before
    pinning still end (banked first), and the impact report's `runs_end`
    warning counts them; once they are gone, approval timing doesn't affect
    players.
  - A batch that changes today's Daily link par should be approved after
    today's link closes.
  - Difficulty is not re-measured on approval: the next schedule build
    does it (nightly, or Regenerate on `/admin/combine/daily`), for the
    changed items only. Daily lists already built don't change.
- **Rate limit:** a token allows 120 calls a minute, shared by every
  agent using it, and 6 `kb_batch_impact` calls a minute. File one or two
  proposals at a time, run impact once per batch rather than in a loop,
  and retry 429s after the `retry-after` pause.
- **Read rejected proposals' notes** (`kb_proposals_list`) before filing
  similar work.

## 10. Measure

Before and after a pass: promotes per theme (`kb_audit` promotions) and the
partner frequencies, the impact report's bundle diff, ages and re-measure
count, and for endless balance the career sim
(`npx tsx src/combine/__tests__/novelty-sim.ts everything 3 25 300`, ways
of working). Record the numbers in the task.
