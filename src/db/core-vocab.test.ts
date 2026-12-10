/**
 * packages/core can't import the Drizzle schema (T-0539 fence), so it keeps
 * its own copies of the enum vocabularies. This fails if they drift from
 * the Postgres enums, at runtime (values and order) and at compile time
 * (the types, checked by `tsc`).
 */

import { describe, expect, it } from "vitest";
import {
  CONFIDENCES,
  LINK_TYPES,
  TIERS,
  type Confidence as CoreConfidence,
  type ItemKind as CoreItemKind,
  type LinkType as CoreLinkType,
  type Tier as CoreTier,
} from "@made-of/core/taxonomy";
import {
  confidenceEnum,
  linkTypeEnum,
  tierEnum,
  type Confidence,
  type ItemKind,
  type LinkType,
  type Tier,
} from "./schema";

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const typesMatch: [
  Same<Tier, CoreTier>,
  Same<ItemKind, CoreItemKind>,
  Same<LinkType, CoreLinkType>,
  Same<Confidence, CoreConfidence>,
] = [true, true, true, true];

describe("core vocabularies match the schema enums", () => {
  it("has the same values in the same order", () => {
    expect([...TIERS]).toEqual(tierEnum.enumValues);
    expect([...LINK_TYPES]).toEqual(linkTypeEnum.enumValues);
    expect([...CONFIDENCES]).toEqual(confidenceEnum.enumValues);
    expect(typesMatch).toEqual([true, true, true, true]);
  });
});
