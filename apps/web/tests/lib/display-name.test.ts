import { describe, expect, it } from "vitest";
import { cleanDisplayName, DISPLAY_NAME_MAX, withCleanName } from "@/lib/display-name";

// Built from code points so the source itself holds no invisible characters.
const char = (code: number) => String.fromCodePoint(code);
const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
const ZERO_WIDTH_SPACE = char(0x200b);
const BYTE_ORDER_MARK = char(0xfeff);
const NUL = char(0);
const EMOJI = char(0x1f600);
const ACCENTED = `${char(0xdc)}nal ${char(0xc7)}elik`;

describe("cleanDisplayName", () => {
  it("keeps an ordinary name, trimmed", () => {
    expect(cleanDisplayName("  Asha Rai  ")).toBe("Asha Rai");
    expect(cleanDisplayName(ACCENTED)).toBe(ACCENTED);
  });

  it("removes bidi overrides and zero-width characters", () => {
    expect(cleanDisplayName(`Asha${RIGHT_TO_LEFT_OVERRIDE} Rai`)).toBe("Asha Rai");
    expect(cleanDisplayName(`Bo${ZERO_WIDTH_SPACE}b${BYTE_ORDER_MARK}`)).toBe("Bob");
  });

  it("turns control characters and whitespace runs into one space", () => {
    expect(cleanDisplayName(`Asha${char(10)}${char(13)}${char(9)}Rai${NUL}x`)).toBe("Asha Rai x");
  });

  it("caps at 80 characters without splitting an emoji", () => {
    expect(cleanDisplayName("x".repeat(500))).toHaveLength(DISPLAY_NAME_MAX);
    const capped = cleanDisplayName(`${"x".repeat(79)}${EMOJI}${EMOJI}`);
    expect(Array.from(capped)).toHaveLength(80);
    expect(capped.endsWith(EMOJI)).toBe(true);
  });
});

describe("withCleanName", () => {
  it("cleans the name when the update sets one", () => {
    expect(withCleanName({ name: ` A${RIGHT_TO_LEFT_OVERRIDE}b `, image: null })).toEqual({
      data: { name: "Ab", image: null },
    });
  });

  it("leaves updates without a name alone", () => {
    expect(
      withCleanName<{ name?: string; twoFactorEnabled: boolean }>({ twoFactorEnabled: true }),
    ).toBeUndefined();
  });
});
