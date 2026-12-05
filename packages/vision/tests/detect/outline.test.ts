import { describe, expect, it } from "vitest";
import { components } from "../../src/detect/outline";

/** A mask from rows of "#" (set) and "." (clear). */
function mask(rows: string[]) {
  const width = rows[0]!.length;
  const data = new Uint8Array(width * rows.length);
  rows.forEach((r, y) => [...r].forEach((c, x) => (data[y * width + x] = c === "#" ? 1 : 0)));
  return { data, width, height: rows.length };
}

describe("components", () => {
  const m = mask(["##..#", "##..#", "....#", "#...#"]);

  it("returns the largest first, with each row's span, and the total foreground", () => {
    const { list, foreground } = components(m.data, m.width, m.height, 3);
    expect(foreground).toBe(9);
    expect(list.map((c) => c.size)).toEqual([4, 4, 1]);
    expect([...list[0]!.rows]).toEqual([
      [0, [0, 1]],
      [1, [0, 1]],
    ]);
    expect([...list[1]!.rows]).toEqual([
      [0, [4, 4]],
      [1, [4, 4]],
      [2, [4, 4]],
      [3, [4, 4]],
    ]);
  });

  it("keeps only `max` of them", () => {
    expect(components(m.data, m.width, m.height, 1).list).toHaveLength(1);
  });

  it("returns none for an empty mask", () => {
    const empty = mask(["...", "..."]);
    expect(components(empty.data, empty.width, empty.height).list).toEqual([]);
  });
});
