/**
 * Knowledge-base admin routes: evidence and sources (T-0683, playbook G1).
 * Admin-only (`/api/admin/` is exempt from the player route map), so these
 * are not in `routes`. The handlers parse their bodies with these schemas,
 * and the KB MCP (apps/kb-mcp) imports them as its request and response
 * types.
 *
 * All of these are class N in the playbook (docs/12_12_2026-KB-MCP-PLAYBOOK.md
 * section 3): they change what players read, never what they can do, so no
 * route here ends a Combine run. There is no delete: a wrong entry is
 * corrected, or countered with a `contradicts` entry.
 */

import { z } from "zod";

export const EvidenceStance = z.enum(["supports", "contradicts"]);

export const SourceKind = z.enum([
  "paper",
  "book",
  "review",
  "news",
  "government",
  "university",
  "museum",
  "industry",
  "encyclopedia",
]);

/** A citation key: `src:<first-author-surname>-<year>` by convention. */
export const SourceCode = z.string().regex(/^src:[a-z0-9][a-z0-9.-]{0,78}$/, "expected src:<surname>-<year>");

/** The evidence category, a lowercase word such as `process`, `historical`
 *  or `chemistry` (the KB's existing values). */
export const EvidenceType = z.string().regex(/^[a-z][a-z-]{1,30}$/, "expected a lowercase word");

export const Source = z.object({
  id: z.uuid(),
  code: SourceCode,
  kind: SourceKind,
  title: z.string(),
  authors: z.string().nullable(),
  year: z.number().int().nullable(),
  published: z.string().nullable(),
  url: z.string().nullable(),
});

export const Evidence = z.object({
  id: z.uuid(),
  linkId: z.uuid(),
  type: z.string(),
  stance: EvidenceStance,
  summary: z.string(),
  position: z.number().int(),
  sources: z.array(Source),
});

const ItemRef = z.object({ id: z.uuid(), slug: z.string(), name: z.string(), status: z.string() });

/** `GET /api/admin/links/:id/evidence`: the link, both ends, and its evidence. */
export const LinkEvidenceResponse = z.object({
  link: z.object({
    id: z.uuid(),
    type: z.enum(["f", "w", "n", "s", "e"]),
    confidence: z.enum(["established", "strong", "debated", "hypothesis"]),
    note: z.string().nullable(),
    isCanary: z.boolean(),
    recipeId: z.uuid().nullable(),
    /** The item the link hangs off (the recipe's owner for a recipe link). */
    from: ItemRef,
    /** The item it points at. */
    to: ItemRef,
  }),
  evidence: z.array(Evidence),
});

const Summary = z.string().trim().min(10).max(2000);
const SourceCodes = z.array(SourceCode).min(1).max(10);

/** `POST /api/admin/links/:id/evidence`. Sources are named by code and must
 *  exist (create them first with `POST /api/admin/sources`). */
export const EvidenceCreate = z.object({
  type: EvidenceType,
  stance: EvidenceStance,
  summary: Summary,
  sources: SourceCodes,
});

/** `PATCH /api/admin/evidence/:id`. `sources`, when given, replaces the list. */
export const EvidencePatch = z
  .object({ type: EvidenceType, stance: EvidenceStance, summary: Summary, sources: SourceCodes })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "nothing to change");

export const EvidenceResponse = z.object({ evidence: Evidence });

const Url = z.url({ protocol: /^https?$/ });

/** `POST /api/admin/sources`. A source needs a url, or for a book or paper
 *  without one, authors and a year. */
export const SourceCreate = z
  .object({
    code: SourceCode,
    kind: SourceKind,
    title: z.string().trim().min(2).max(500),
    authors: z.string().trim().max(500).nullish(),
    year: z.number().int().min(-3000).max(2100).nullish(),
    published: z.string().trim().max(200).nullish(),
    url: Url.nullish(),
  })
  .refine((s) => !!s.url || (!!s.authors && s.year != null), "a source needs a url, or authors and a year");

/** `PATCH /api/admin/sources/:id`. The code never changes: evidence and the
 *  KB's data files cite it. */
export const SourcePatch = z
  .object({
    kind: SourceKind,
    title: z.string().trim().min(2).max(500),
    authors: z.string().trim().max(500).nullable(),
    year: z.number().int().min(-3000).max(2100).nullable(),
    published: z.string().trim().max(200).nullable(),
    url: Url.nullable(),
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, "nothing to change");

export const SourceResponse = z.object({ source: Source });

/** `GET /api/admin/sources?q=&limit=`: code, title, authors or url contains `q`. */
export const SourceSearchResponse = z.object({
  sources: z.array(Source.extend({ evidenceCount: z.number().int() })),
});

/* ---------- KB audits (T-0687, playbook 6.2) ---------- */

export const KbAuditName = z.enum([
  "evidence",
  "confidence",
  "promotions",
  "reachability",
  "orphans",
  "duplicates",
  "pictograms",
  "canaries",
  "recipe-shape",
  "ids",
  "facts",
  "kinds",
]);

export const KbFinding = z.object({
  code: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  message: z.string(),
  item: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).optional(),
  linkId: z.uuid().optional(),
  recipeId: z.uuid().optional(),
  theme: z.string().optional(),
  themes: z.array(z.string()).optional(),
  detail: z.record(z.string(), z.unknown()).optional(),
});

/** `GET /api/admin/kb/audit/:name?theme=&code=&cursor=&limit=`. */
export const KbAuditResponse = z.object({
  audit: KbAuditName,
  theme: z.string().nullable(),
  summary: z.record(z.string(), z.unknown()),
  total: z.number().int(),
  findings: z.array(KbFinding),
  cursor: z.string().nullable(),
});

/** `GET /api/admin/kb/theme-summary?theme=`. */
export const KbThemeSummaryResponse = z.object({
  themes: z.array(
    z.object({
      theme: z.string(),
      label: z.string(),
      published: z.boolean(),
      activeDaily: z.boolean(),
      members: z.number().int(),
      recipes: z.number().int(),
      promotes: z.number().int(),
      promoteShare: z.number(),
      baseIngredients: z.number().int(),
      ages: z.number().int(),
      validator: z.record(z.string(), z.unknown()).nullable(),
    }),
  ),
});

/* ---------- KB reads (T-0687) ---------- */

/** `GET /api/admin/kb/items?q=&tier=&kind=&subkind=&status=&theme=&cursor=&limit=`. */
export const KbItemSearchResponse = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      slug: z.string(),
      name: z.string(),
      tier: z.string(),
      kind: z.string(),
      /** A sub-kind of `kind`, or null (T-0802). */
      subkind: z.string().nullable(),
      status: z.enum(["draft", "review", "live"]),
      isCanary: z.boolean(),
      isCombineExcluded: z.boolean(),
      recipes: z.number().int(),
    }),
  ),
  cursor: z.string().nullable(),
  /** With `proposed=1` (U6, T-0771): items open `item.add` proposals would
   *  add whose name or slug matches `q`, with their batch. */
  proposed: z
    .array(z.object({ slug: z.string(), name: z.string(), batchId: z.uuid(), proposalId: z.uuid(), status: z.string() }))
    .optional(),
});

/** `GET /api/admin/kb/items/lookup?refs=a,b&theme=` (U7, T-0771): many items
 *  by slug or id in one call, each with its status, whether it is a member
 *  of `theme`, and the open proposal that would add it, if any. */
export const KbItemLookupResponse = z.object({
  theme: z.string().nullable(),
  items: z.array(
    z.object({
      ref: z.string(),
      id: z.uuid().nullable(),
      slug: z.string().nullable(),
      name: z.string().nullable(),
      status: z.enum(["draft", "review", "live"]).nullable(),
      inTheme: z.boolean().nullable(),
      proposed: z.object({ batchId: z.uuid(), proposalId: z.uuid(), status: z.string() }).nullable(),
    }),
  ),
});

const KbLinkView = z.object({
  linkId: z.uuid(),
  type: z.enum(["f", "w", "n", "s", "e"]),
  confidence: z.enum(["established", "strong", "debated", "hypothesis"]),
  isCanary: z.boolean(),
  note: z.string().nullable(),
  evidence: z.number().int(),
  item: z.object({ id: z.string(), slug: z.string(), name: z.string(), status: z.string() }),
});

/** `GET /api/admin/kb/item?id=` or `?slug=`: one item's neighbourhood. */
export const KbItemResponse = z.object({
  item: z.object({
    id: z.uuid(),
    slug: z.string(),
    name: z.string(),
    tier: z.string(),
    kind: z.string(),
    subkind: z.string().nullable(),
    status: z.enum(["draft", "review", "live"]),
    fact: z.string(),
    firstAppeared: z.string().nullable(),
    symbol: z.string().nullable(),
    tags: z.array(z.string()),
    isCanary: z.boolean(),
    isCombineExcluded: z.boolean(),
    hasPictogram: z.boolean(),
  }),
  themes: z.array(z.object({ code: z.string(), source: z.string() })),
  recipes: z.array(
    z.object({
      id: z.uuid(),
      position: z.number().int(),
      label: z.string().nullable(),
      combine: z.object({ parts: z.number().int(), playable: z.boolean(), promote: z.boolean(), endgame: z.boolean().optional() }),
      parts: z.array(KbLinkView),
    }),
  ),
  linksOut: z.array(KbLinkView),
  linksIn: z.array(KbLinkView.extend({ recipeId: z.uuid().nullable() })),
});

/* ---------- Proposals (T-0689, playbook section 5) ----------
 * Agents never write to the knowledge base: they file proposals, and an
 * admin approves or rejects them at /admin/kb. */

export const KbProposalStatus = z.enum(["open", "withdrawn", "rejected", "applied", "stale", "failed"]);

/** `POST /api/admin/kb/batches`. */
const DependsOn = z.array(z.uuid()).max(10);

export const KbBatchCreate = z.object({
  title: z.string().trim().min(3).max(200),
  taskId: z.string().regex(/^T-\d{4,}$/, "expected T-0000").nullish(),
  summary: z.string().trim().max(2000).nullish(),
  /** Batches whose new items and sources this one may name (U2, T-0773). */
  dependsOn: DependsOn.optional(),
});

/** `PATCH /api/admin/kb/batches/:id` (U3, T-0771): its author edits it while it is open. */
export const KbBatchPatch = z
  .object({
    title: z.string().trim().min(3).max(200),
    summary: z.string().trim().max(2000).nullable(),
    dependsOn: DependsOn,
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, "nothing to change");

const Rationale = z.string().trim().min(10).max(2000);

/** `POST /api/admin/kb/batches/:id/proposals`. `payload` is checked by the
 *  op (src/lib/kb-ops/ops.ts). */
export const KbProposalCreate = z.object({
  op: z.string().min(3).max(40),
  target: z.string().min(1).max(120),
  payload: z.record(z.string(), z.unknown()),
  rationale: Rationale,
  sources: z.array(SourceCode).max(20).optional(),
});

/** `PATCH /api/admin/kb/proposals/:id`: revise (only the client that filed it). */
export const KbProposalRevise = z
  .object({
    target: z.string().min(1).max(120),
    payload: z.record(z.string(), z.unknown()),
    rationale: Rationale,
    sources: z.array(SourceCode).max(20),
  })
  .partial();
// An empty revise refreshes the proposal: what it replaces is captured
// again and it goes back to open (U5, T-0768).

/** `POST /api/admin/kb/batches/:id/approve`: each proposal at the revision the reviewer saw. */
export const KbApprove = z.object({
  proposals: z.array(z.object({ id: z.uuid(), revision: z.number().int().min(1) })).min(1).max(200),
  /** The key of the impact report the admin approved (needed when a class
   *  L or C selection's report has warnings, T-0695). */
  impactKey: z.string().max(64).nullable().optional(),
});

/** `POST /api/admin/kb/batches/:id/reject`. */
export const KbReject = z.object({
  proposals: z.array(z.uuid()).min(1).max(200),
  note: z.string().trim().min(3).max(2000),
});

export const KbProposal = z.object({
  id: z.uuid(),
  batchId: z.uuid(),
  seq: z.number().int(),
  op: z.string(),
  target: z.string(),
  payload: z.record(z.string(), z.unknown()),
  expected: z.record(z.string(), z.unknown()),
  playClass: z.enum(["N", "L", "C"]),
  rationale: z.string(),
  sources: z.array(z.string()),
  status: KbProposalStatus,
  statusReason: z.string().nullable(),
  revision: z.number().int(),
  client: z.string(),
  reviewNote: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  appliedAt: z.string().nullable(),
  revertOf: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const KbBatch = z.object({
  id: z.uuid(),
  title: z.string(),
  taskId: z.string().nullable(),
  summary: z.string().nullable(),
  client: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Optional for an older server (T-0771, T-0773). */
  dependsOn: z.array(z.uuid()).optional(),
  closedAt: z.string().nullable().optional(),
});

export const KbProposalResponse = z.object({
  proposal: KbProposal,
  /** After filing: proposals the batch can still take (U4, T-0771). */
  room: z.number().int().optional(),
});

/** `POST /api/admin/kb/batches/:id/close` (U3, T-0771). */
export const KbBatchCloseResponse = z.object({ batch: KbBatch, withdrawn: z.number().int() });

export const KbBatchListResponse = z.object({
  batches: z.array(
    KbBatch.extend({
      counts: z.record(KbProposalStatus, z.number().int()),
      classes: z.record(z.string(), z.number().int()),
      allNeutral: z.boolean(),
      /** Proposals still to decide by op (T-0760); optional for an older server. */
      ops: z.record(z.string(), z.number().int()).optional(),
    }),
  ),
});

const TileView = z.object({
  name: z.string(),
  tier: z.string(),
  kind: z.string(),
  symbol: z.string().nullable(),
  fallback: z.string().nullable(),
});
const EndTile = TileView.extend({ id: z.string(), pictogram: z.string().nullable() });

const TargetView = z.object({
  title: z.string(),
  detail: z.string().nullable(),
  href: z.string().nullable(),
  tile: TileView.nullable(),
  /** A link-backed target (T-0753): its two items, `from` <word> `to`. */
  ends: z.object({ from: EndTile, word: z.string(), to: EndTile }).nullable().optional(),
  /** A source (T-0753): the links whose proposals in the same set cite it. */
  citedBy: z.array(z.string()).optional(),
});

/** `GET /api/admin/kb/batches/:id`: the batch, its proposals in order, what
 *  each targets in words, and every cited source. */
export const KbBatchResponse = z.object({
  batch: KbBatch,
  proposals: z.array(KbProposal.extend({ view: TargetView })),
  sources: z.record(
    z.string(),
    z.object({
      code: z.string(),
      title: z.string(),
      kind: z.string(),
      year: z.number().int().nullable(),
      url: z.string().nullable(),
      proposed: z.boolean(),
    }),
  ),
  /** Names of the items payloads name (parts, members, link ends); `new`
   *  for one an item.add in the batch creates (T-0695). */
  items: z.record(z.string(), z.object({ name: z.string(), status: z.string() })).optional(),
  /** The batches it depends on, with how many proposals each still has to
   *  decide (U2, T-0773). Optional for an older server. */
  dependencies: z.array(z.object({ id: z.uuid(), title: z.string(), pending: z.number().int() })).optional(),
});

const ImpactFinding = z.object({
  code: z.string(),
  message: z.string(),
  theme: z.string().optional(),
  day: z.string().optional(),
});

/** The play-impact report (T-0695, playbook 5.7). */
export const KbImpactReport = z.object({
  key: z.string(),
  blocking: z.array(ImpactFinding),
  warnings: z.array(ImpactFinding),
  notes: z.array(z.string()),
  invariants: z.object({ orphans: z.array(z.string()), deadEndRaws: z.array(z.string()) }),
  themes: z.array(
    z.object({
      theme: z.string(),
      label: z.string(),
      published: z.boolean(),
      changed: z.boolean(),
      members: z.object({ before: z.number().int(), after: z.number().int() }),
      recipes: z.object({
        before: z.number().int(),
        after: z.number().int(),
        added: z.array(z.string()),
        removed: z.array(z.string()),
      }),
      promotes: z.object({ before: z.number().int(), after: z.number().int() }),
      base: z.object({ added: z.array(z.string()), removed: z.array(z.string()) }),
      ages: z.object({ before: z.number().int(), after: z.number().int() }),
      /** Items whose age band moved, biggest moves first (U9, T-0772). */
      ageMoves: z.array(z.object({ item: z.string(), before: z.number().int().nullable(), after: z.number().int().nullable() })).optional(),
      unbuildable: z.array(z.string()),
    }),
  ),
  /** Items used as a part in more recipes than before, most used first
   *  (U13, T-0772). */
  partners: z
    .array(z.object({ theme: z.string(), item: z.string(), before: z.number().int(), after: z.number().int() }))
    .optional(),
  /** Recipes added with the same ingredients as another item's recipe,
   *  live or proposed in another open batch (U8, T-0772). The player picks
   *  which item to make; shown so the reviewer sees it. */
  shared: z
    .array(z.object({ item: z.string(), with: z.string(), parts: z.array(z.string()), batchId: z.uuid().nullable() }))
    .optional(),
  runs: z.array(z.object({ theme: z.string(), mode: z.string(), count: z.number().int() })),
  activeRuns: z.number().int(),
  completion: z.array(z.object({ theme: z.string(), completedUsers: z.number().int(), discoveryUsers: z.number().int() })),
  combineDaily: z
    .object({
      theme: z.string(),
      difficultyChanged: z.boolean(),
      itemsToRemeasure: z.number().int(),
      days: z.array(z.object({ day: z.string(), open: z.boolean(), unreachable: z.array(z.string()) })),
    })
    .nullable(),
  dailyLink: z.array(
    z.object({
      day: z.string(),
      open: z.boolean(),
      start: z.string(),
      goal: z.string(),
      storedPar: z.number().int(),
      parBefore: z.number().int().nullable(),
      parAfter: z.number().int().nullable(),
    }),
  ),
});

const ApplyOutcome = z.object({
  id: z.uuid(),
  /** Optional for an older server (T-0772). */
  batchId: z.uuid().optional(),
  status: z.enum(["applied", "stale", "failed"]),
  reason: z.string().nullable(),
});

export const KbApproveResponse = z.object({
  outcomes: z.array(ApplyOutcome),
  /** For a selection with a class L or C proposal. */
  report: KbImpactReport.nullable(),
  /** Combine runs ended (banked first) in the themes the report says change. */
  invalidatedRuns: z.number().int(),
});

/** `GET /api/admin/kb/batches/:id/impact`: the dry run. */
export const KbImpactResponse = z.object({
  outcomes: z.array(ApplyOutcome),
  report: KbImpactReport,
  /** The batches measured, in the order applied: those it depends on that
   *  are still open come first (U2, U11). Optional for an older server. */
  batches: z.array(z.uuid()).optional(),
});

export const KbProposalListResponse = z.object({ proposals: z.array(KbProposal), cursor: z.string().nullable() });

/** `GET /api/admin/kb/history`: decided proposals, newest first, described (T-0741). */
export const KbHistoryResponse = z.object({
  proposals: z.array(KbProposal.extend({ view: TargetView, canRevert: z.boolean() })),
  sources: KbBatchResponse.shape.sources,
  items: z.record(z.string(), z.object({ name: z.string(), status: z.string() })),
});

/** `GET /api/admin/kb/audit-trends`: each audit's count today and a week back (T-0741). */
export const KbAuditTrendsResponse = z.object({
  trends: z.array(
    z.object({
      audit: z.string(),
      total: z.number().int(),
      byCode: z.record(z.string(), z.number().int()),
      weekAgo: z.number().int().nullable(),
      weekAgoDay: z.string().nullable(),
    }),
  ),
});

/* --------------------------------------------------- admin tokens (T-0690) */

/** What a KB MCP token may do (playbook 4.4): read, audit, file proposals. */
export const KbTokenScope = z.enum(["kb:read", "kb:audit", "kb:propose"]);

/** `POST /api/admin/kb/tokens`: mint a token (signed-in admins only). */
export const KbTokenCreate = z
  .object({
    label: z.string().trim().min(1).max(80),
    scopes: z.array(KbTokenScope).min(1).default(["kb:read", "kb:audit"]),
    /** Days until it expires: 7 by default, at most 30. */
    days: z.number().int().min(1).max(30).default(7),
  })
  .strict();

export const KbToken = z.object({
  id: z.string(),
  label: z.string(),
  scopes: z.array(KbTokenScope),
  state: z.enum(["active", "revoked", "expired"]),
  owner: z.string().nullable(),
  createdAt: z.string(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullable(),
  lastUsedIp: z.string().nullable(),
  revokedAt: z.string().nullable(),
});

export const KbTokenListResponse = z.object({ tokens: z.array(KbToken) });

/** The secret is in this response only; it is never shown again. */
export const KbTokenCreateResponse = z.object({ token: KbToken, secret: z.string() });

/** `GET /api/admin/kb/tokens/me`: the token a request came with (null for a signed-in admin). */
export const KbTokenMeResponse = z.object({
  token: z.object({ id: z.string(), label: z.string(), scopes: z.array(KbTokenScope), expiresAt: z.string() }).nullable(),
});
