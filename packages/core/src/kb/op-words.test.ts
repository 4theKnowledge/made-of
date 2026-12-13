import { describe, expect, it } from "vitest";

import { opWords, waitingText } from "./op-words";

describe("KB op words (T-0760)", () => {
  it("says one and many", () => {
    expect(opWords("source.add", 1)).toBe("1 new source");
    expect(opWords("source.add", 3)).toBe("3 new sources");
    expect(opWords("item.publish", 2)).toBe("2 publishes");
  });
  it("keeps an unknown op's name", () => {
    expect(opWords("thing.zap", 2)).toBe("2 thing.zap");
  });
  it("lists most first, ties by name, skipping zeros", () => {
    expect(waitingText({ "evidence.add": 1, "source.add": 2, "item.publish": 1, "link.note": 0 })).toBe("2 new sources, 1 new evidence, 1 publish");
    expect(waitingText({})).toBe("");
  });
});
