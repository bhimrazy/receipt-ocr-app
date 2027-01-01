import { describe, expect, it } from "vitest";
import { editedItems } from "../src/item-edits";

const line = (id: string, name: string, totalPrice = "10.00") => ({
  id,
  name,
  quantity: 1,
  unitPrice: null,
  totalPrice,
  confidence: "0.9000",
});
const sent = ({ id, name, quantity, unitPrice, totalPrice }: ReturnType<typeof line>) => ({
  id,
  name,
  quantity,
  unitPrice,
  totalPrice,
});
const tea = line("a", "Tea");
const momo = line("b", " Momo ");
const rice = line("c", "Rice");

describe("editedItems", () => {
  it("keeps untouched lines whole, and clears the confidence of a corrected one", () => {
    const result = editedItems(
      [tea, momo, rice],
      [
        { ...sent(tea), totalPrice: "12.00", quantity: 1.25 },
        // As the form sends a name the reader stored with spaces around it.
        { ...sent(momo), name: "Momo" },
        { name: "Bag", quantity: 1, unitPrice: null, totalPrice: "-5.00" },
      ],
    );
    expect(result?.rows).toEqual([
      { ...tea, totalPrice: "12.00", quantity: 1.25, confidence: null, position: 0 },
      { ...momo, position: 1 },
      {
        id: undefined,
        name: "Bag",
        quantity: 1,
        unitPrice: null,
        totalPrice: "-5.00",
        confidence: null,
        position: 2,
      },
    ]);
    expect(result?.edits).toEqual({
      lines_total: 3,
      lines_changed: 1,
      lines_added: 1,
      lines_removed: 1,
      lines_name: 0,
      lines_quantity: 1,
      lines_unit_price: 0,
      lines_amount: 1,
    });
  });

  it("doesn't count a name as changed when only its line breaks and spaces went", () => {
    const wrapped = line("w", "Basmati rice\n  5 kg");
    const form = { ...sent(wrapped), name: "Basmati rice 5 kg" };
    expect(editedItems([wrapped], [form])).toBeNull();
    const priced = editedItems([wrapped], [{ ...form, totalPrice: "12.00" }]);
    expect(priced?.rows[0]).toMatchObject({ name: wrapped.name, totalPrice: "12.00" });
    expect(priced?.edits).toMatchObject({ lines_name: 0, lines_amount: 1 });
    const renamed = editedItems([wrapped], [{ ...form, name: "Basmati rice 10 kg" }]);
    expect(renamed?.rows[0]?.name).toBe("Basmati rice 10 kg");
  });

  it("never keeps an id it didn't find, or uses one twice", () => {
    const result = editedItems([tea], [sent(tea), sent(tea), { ...sent(tea), id: "elsewhere" }]);
    expect(result?.rows.map((row) => row.id)).toEqual(["a", undefined, undefined]);
    expect(result?.edits).toMatchObject({ lines_changed: 0, lines_added: 2, lines_removed: 0 });
  });

  it("is null for the same list, and counts no edit when lines only moved", () => {
    expect(editedItems([tea, momo], [sent(tea), { ...sent(momo), name: "Momo" }])).toBeNull();
    expect(editedItems([], [])).toBeNull();
    const moved = editedItems([tea, rice], [sent(rice), sent(tea)]);
    expect(moved?.rows.map((row) => [row.id, row.position])).toEqual([
      ["c", 0],
      ["a", 1],
    ]);
    expect(moved?.edits).toBeNull();
  });
});
