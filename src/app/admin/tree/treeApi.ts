import type { Confidence, ItemKind, ItemStatus, LinkType, Tier } from "@/db/schema";

export interface LinkRow {
  linkId: string;
  recipeId: string | null;
  itemId: string | null;
  targetItemId: string;
  type: LinkType;
  confidence: Confidence;
}

export interface RecipeRow {
  id: string;
  itemId: string;
  label: string | null;
  position: number;
}

export interface ItemRow {
  id: string;
  name: string;
  tier: Tier;
  kind: ItemKind;
  /** A sub-kind of `kind`, or null (T-0802, T-0813). */
  subkind: string | null;
  status: ItemStatus;
  firstAppeared: string | null;
  symbol: string | null;
  fact: string;
  tags: string[];
  isCanary: boolean;
  isCombineExcluded: boolean;
  updatedAt: string;
}

async function send<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let msg = `request_failed_${res.status}`;
    try {
      const body = await res.json();
      // 422 from a graph-shape audit failure: prefer the human message
      // which lists offending items by name. Falls back to the code
      // for anything else so parsing stays resilient.
      if (res.status === 422 && typeof body?.message === "string") {
        msg = body.message;
      } else if (body?.error) {
        msg = body.error;
      }
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return (await res.json()) as T;
}

export const api = {
  createLink: (body: {
    type: LinkType;
    targetItemId: string;
    recipeId?: string | null;
    itemId?: string | null;
    confidence?: Confidence;
    note?: string | null;
    isCanary?: boolean;
  }) =>
    send<{ link: { id: string; type: LinkType; confidence: Confidence; recipeId: string | null; itemId: string | null; targetItemId: string } }>(
      "/api/admin/links",
      { method: "POST", body: JSON.stringify(body) },
    ),

  patchLink: (
    id: string,
    body: { confidence?: Confidence; note?: string | null; isCanary?: boolean },
  ) =>
    send<{ link: { id: string; confidence: Confidence; note: string | null; isCanary: boolean } }>(
      `/api/admin/links/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),

  deleteLink: (id: string) =>
    send<{ ok: true }>(`/api/admin/links/${encodeURIComponent(id)}`, { method: "DELETE" }),

  createRecipe: (body: { itemId: string; label?: string | null; position?: number }) =>
    send<{ recipe: RecipeRow }>("/api/admin/recipes", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  patchRecipe: (id: string, body: { label?: string | null; position?: number }) =>
    send<{ recipe: RecipeRow }>(`/api/admin/recipes/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),

  deleteRecipe: (id: string) =>
    send<{ ok: true }>(`/api/admin/recipes/${encodeURIComponent(id)}`, { method: "DELETE" }),

  createItem: (body: { name: string; tier: Tier; kind: ItemKind }) =>
    send<{ id: string; slug: string }>("/api/admin/items", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  patchItem: (
    id: string,
    body: Partial<{
      name: string;
      tier: Tier;
      kind: ItemKind;
      subkind: string | null;
      firstAppeared: string | null;
      symbol: string | null;
      fact: string;
      tags: string[];
      status: ItemStatus;
      isCanary: boolean;
    }>,
  ) =>
    send<{ item: ItemRow }>(
      `/api/admin/items/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify(body) },
    ),

  deleteItem: (id: string) =>
    send<{ ok: true }>(`/api/admin/items/${encodeURIComponent(id)}`, { method: "DELETE" }),

  publishItem: (id: string) =>
    send<{ item: ItemRow }>(`/api/admin/items/${encodeURIComponent(id)}/publish`, { method: "POST" }),

  unpublishItem: (id: string) =>
    send<{ item: ItemRow }>(`/api/admin/items/${encodeURIComponent(id)}/unpublish`, { method: "POST" }),

  setItemThemes: (id: string, themes: string[]) =>
    send<{ themes: string[] }>(`/api/admin/items/${encodeURIComponent(id)}/themes`, {
      method: "PUT",
      body: JSON.stringify({ themes }),
    }),

  searchItems: (q: string) =>
    send<{ items: { id: string; name: string; tier: Tier; kind: ItemKind }[] }>(
      `/api/admin/items?q=${encodeURIComponent(q)}&limit=20`,
      { method: "GET" },
    ),

  bulkPatchItems: (body: {
    itemIds: string[];
    patch: {
      status?: ItemStatus;
      isCanary?: boolean;
      isCombineExcluded?: boolean;
      addTags?: string[];
      removeTags?: string[];
      setThemes?: { add?: string[]; remove?: string[] };
    };
  }) =>
    send<{
      requested: number;
      matched: number;
      missing: string[];
      updatedFields: Record<string, number>;
    }>("/api/admin/items/bulk", { method: "POST", body: JSON.stringify(body) }),

  bulkDeleteItems: (itemIds: string[]) =>
    send<{ requested: number; deleted: number; blocked: string[] }>(
      "/api/admin/items/bulk-delete",
      { method: "POST", body: JSON.stringify({ itemIds }) },
    ),
};
