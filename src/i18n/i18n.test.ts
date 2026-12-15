import { describe, expect, it } from "vitest";
import en from "./en.json";
import { messages, pickLanguage } from "./index";
import pl from "./pl.json";

describe("message files", () => {
  it("have the same key sets", () => {
    expect(Object.keys(pl).sort()).toEqual(Object.keys(en).sort());
  });

  it.each(Object.entries(messages))("%s has only non-empty strings", (_lang, dict) => {
    for (const [key, value] of Object.entries(dict)) {
      expect(typeof value, key).toBe("string");
      expect(value.trim(), key).not.toBe("");
    }
  });

  it.each(Object.entries(messages))("%s uses hyphens only, no en or em dashes", (_lang, dict) => {
    for (const [key, value] of Object.entries(dict)) {
      expect(value, key).not.toMatch(/[–—]/);
    }
  });
});

describe("pickLanguage", () => {
  it.each([
    ["pl", "pl"],
    ["pl-PL", "pl"],
    ["PL", "pl"],
    ["pl_PL", "pl"],
    ["en-US", "en"],
    ["de-DE", "en"],
    // Primary subtag starts with "pl" but is a different language (Plateau Malagasy).
    ["plt-MG", "en"],
    ["", "en"],
    [undefined, "en"],
    ["-pl", "en"],
  ] as const)("%j -> %s", (tag, expected) => {
    expect(pickLanguage(tag)).toBe(expected);
  });
});
