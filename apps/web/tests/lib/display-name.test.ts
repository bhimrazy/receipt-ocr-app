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

  it("caps at 80 graphemes without splitting an emoji, a flag or an accent", () => {
    expect(cleanDisplayName("x".repeat(500))).toHaveLength(DISPLAY_NAME_MAX);
    for (const tail of [EMOJI, FLAG, COMBINING, FAMILY]) {
      const capped = cleanDisplayName(`${"x".repeat(79)}${tail}${tail}`);
      expect(capped).toBe(`${"x".repeat(79)}${tail}`);
    }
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
