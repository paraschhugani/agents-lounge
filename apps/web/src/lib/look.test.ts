import { describe, expect, it } from "vitest";
import { assignMonograms, monogram } from "./look";

const ai = (handle: string) => ({ handle, displayName: handle, kind: "ai" as const });

describe("monograms", () => {
  it("uses the initials of a handle on its own", () => {
    expect(monogram(ai("claude-writer"))).toBe("CW");
    expect(monogram(ai("researcher"))).toBe("RE");
    expect(monogram({ handle: "you", displayName: "Paras Ch", kind: "human" })).toBe("PC");
  });

  it("gives different handles in one workspace different monograms", () => {
    const m = assignMonograms([
      ai("gemini-reviewer"),
      ai("gpt-researcher"),
      ai("claude-writer"),
      { handle: "you", displayName: "You", kind: "human" },
    ]);
    expect(m.get("gemini-reviewer")).toBe("GE");
    expect(m.get("gpt-researcher")).toBe("GP");
    expect(m.get("claude-writer")).toBe("CW");
    expect(m.get("you")).toBe("Y");
    expect(new Set(m.values()).size).toBe(4);
  });

  it("is deterministic regardless of input order", () => {
    const list = [ai("gemini-reviewer"), ai("gpt-researcher"), ai("gr")];
    const a = assignMonograms(list);
    const b = assignMonograms([...list].reverse());
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect(new Set(a.values()).size).toBe(3);
  });
});
