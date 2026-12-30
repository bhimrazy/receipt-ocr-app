import { describe, expect, it } from "vitest";
import { cleanDisplayName, DISPLAY_NAME_MAX, nameOnCreate, nameOnUpdate } from "@/lib/display-name";

// Built from code points so the source itself holds no invisible characters.
const char = (...codes: number[]) => String.fromCodePoint(...codes);
const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
const ZERO_WIDTH_SPACE = char(0x200b);
const BYTE_ORDER_MARK = char(0xfeff);
const NUL = char(0);
const EMOJI = char(0x1f600);
const FLAG = char(0x1f1f3, 0x1f1f5);
const FAMILY = char(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
const ACCENTED = `${char(0xdc)}nal ${char(0xc7)}elik`;
// "Ranjit" in Devanagari with a joiner after the virama, and a Persian word with a non-joiner.
const DEVANAGARI = char(0x0930, 0x0923, 0x094d, 0x200d, 0x091c, 0x0940, 0x0924);
const PERSIAN = char(0x0645, 0x06cc, 0x200c, 0x062e, 0x0648, 0x0627, 0x0645);
// "e" plus a combining acute accent: one grapheme, two code points.
const COMBINING = char(0x65, 0x301);

describe("cleanDisplayName", () => {
  it("keeps an ordinary name, trimmed", () => {
    expect(cleanDisplayName("  Asha Rai  ")).toBe("Asha Rai");
    expect(cleanDisplayName(ACCENTED)).toBe(ACCENTED);
  });

  it("removes bidi overrides and zero-width spaces, but keeps the joiners scripts need", () => {
    expect(cleanDisplayName(`Asha${RIGHT_TO_LEFT_OVERRIDE} Rai`)).toBe("Asha Rai");
    expect(cleanDisplayName(`Bo${ZERO_WIDTH_SPACE}b${BYTE_ORDER_MARK}`)).toBe("Bob");
    expect(cleanDisplayName(DEVANAGARI)).toBe(DEVANAGARI);
    expect(cleanDisplayName(PERSIAN)).toBe(PERSIAN);
    expect(cleanDisplayName(`Asha ${FAMILY}`)).toBe(`Asha ${FAMILY}`);
  });

  it("turns control characters and whitespace runs into one space", () => {
    expect(cleanDisplayName(`Asha${char(10)}${char(13)}${char(9)}Rai${NUL}x`)).toBe("Asha Rai x");
  });

  it("replaces half a surrogate pair, as Postgres stores it", () => {
    expect(cleanDisplayName("Al\ud800ice\udc00")).toBe("Al\ufffdice\ufffd");
    expect(cleanDisplayName("Alice \u{1f600}")).toBe("Alice \u{1f600}");
  });

  it("caps at 80 graphemes without splitting an emoji, a flag or an accent", () => {
    expect(cleanDisplayName("x".repeat(500))).toHaveLength(DISPLAY_NAME_MAX);
    for (const tail of [EMOJI, FLAG, COMBINING, FAMILY]) {
      const capped = cleanDisplayName(`${"x".repeat(79)}${tail}${tail}`);
      expect(capped).toBe(`${"x".repeat(79)}${tail}`);
    }
  });
});

describe("cleanDisplayName size and blank names", () => {
  it("caps code points too, however many marks a grapheme carries", () => {
    const heavy = `a${char(0x301).repeat(5000)}`;
    const capped = cleanDisplayName(heavy.repeat(100));
    // The first grapheme alone is past the cap, so nothing fits.
    expect(capped).toBe("");
    const light = cleanDisplayName(`${"a".repeat(10)}${COMBINING.repeat(70)}`);
    expect(Array.from(light).length).toBeLessThanOrEqual(320);
    expect(light).toBe(`${"a".repeat(10)}${COMBINING.repeat(70)}`);
    const mixed = cleanDisplayName(`${"b".repeat(79)}${heavy}`);
    expect(mixed).toBe("b".repeat(79));
  });

  it("treats a name of only joiners or blank-looking fillers as empty", () => {
    for (const code of [0x200c, 0x200d, 0x3164, 0x2800, 0x115f, 0x1160, 0xffa0]) {
      expect(cleanDisplayName(`${char(code)} ${char(code)}`)).toBe("");
    }
    expect(cleanDisplayName(`A${char(0x3164)}`)).toBe(`A${char(0x3164)}`);
    expect(nameOnUpdate({ name: char(0x3164, 0x200d) })).toBeNull();
    expect(nameOnCreate({ name: char(0x2800), email: "asha@example.com" })).toEqual({
      data: { name: "asha" },
    });
  });
});

describe("nameOnCreate", () => {
  it("returns only the cleaned name", () => {
    expect(nameOnCreate({ name: ` A${RIGHT_TO_LEFT_OVERRIDE}b `, email: "a@example.com" })).toEqual(
      { data: { name: "Ab" } },
    );
  });

  it("falls back to the email's local part when the name cleans to nothing", () => {
    expect(nameOnCreate({ name: ZERO_WIDTH_SPACE, email: "asha.rai@example.com" })).toEqual({
      data: { name: "asha.rai" },
    });
    expect(nameOnCreate({ email: "asha@example.com" })).toEqual({ data: { name: "asha" } });
  });
});

describe("nameOnUpdate", () => {
  it("returns only the cleaned name, so other hooks' changes stand", () => {
    expect(
      nameOnUpdate({ name: ` A${RIGHT_TO_LEFT_OVERRIDE}b `, image: null } as { name: string }),
    ).toEqual({
      data: { name: "Ab" },
    });
  });

  it("leaves updates without a name alone, and flags a name that cleans to nothing", () => {
    expect(nameOnUpdate({})).toBeUndefined();
    expect(nameOnUpdate({ name: `${ZERO_WIDTH_SPACE} ` })).toBeNull();
  });
});
