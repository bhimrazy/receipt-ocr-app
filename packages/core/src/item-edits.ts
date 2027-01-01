/** Works out what saving an edited list of lines writes, and how it differs from the stored one. Pure. */

import type { ReceiptItemEdit } from "./receipt-fields";

type StoredLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: string | null;
  totalPrice: string | null;
  confidence: string | null;
};

/** How a save changed the lines: counts only, for telemetry. */
export type LineEdits = {
  /** Lines after the save. */
  lines_total: number;
  lines_changed: number;
  lines_added: number;
  lines_removed: number;
  /** Of the changed lines, how many had each of these corrected. */
  lines_name: number;
  lines_quantity: number;
  lines_unit_price: number;
  lines_amount: number;
};

/** The reader stores a name as printed, line breaks included; a form field sends it back on one line. */
const oneLine = (name: string) => name.replace(/\s+/g, " ").trim();

/**
 * The rows that replace `stored`, or null when `sent` is the same list. A line keeps its id, and while nothing in it
 * changed its confidence too. An id that isn't in `stored` (another receipt's, or one used twice) makes a new line with
 * a new id. `edits` is null when lines only moved.
 */
export function editedItems<T extends StoredLine>(
  stored: readonly T[],
  sent: readonly ReceiptItemEdit[],
) {
  const left = new Map(stored.map((line) => [line.id, line]));
  const edits: LineEdits = {
    lines_total: sent.length,
    lines_changed: 0,
    lines_added: 0,
    lines_removed: 0,
    lines_name: 0,
    lines_quantity: 0,
    lines_unit_price: 0,
    lines_amount: 0,
  };
  const rows = sent.map(({ id, ...values }, position) => {
    const before = id === undefined ? undefined : left.get(id);
    if (!before) {
      edits.lines_added++;
      return { ...values, id: undefined, position, confidence: null };
    }
    left.delete(before.id);
    const name = oneLine(values.name) !== oneLine(before.name);
    const quantity = values.quantity !== before.quantity;
    const unitPrice = values.unitPrice !== before.unitPrice;
    const amount = values.totalPrice !== before.totalPrice;
    if (!name && !quantity && !unitPrice && !amount) return { ...before, position };
    edits.lines_changed++;
    edits.lines_name += Number(name);
    edits.lines_quantity += Number(quantity);
    edits.lines_unit_price += Number(unitPrice);
    edits.lines_amount += Number(amount);
    return {
      ...values,
      name: name ? values.name : before.name,
      id: before.id,
      position,
      confidence: null,
    };
  });
  edits.lines_removed = left.size;
  const edited = edits.lines_changed + edits.lines_added + edits.lines_removed > 0;
  if (!edited && rows.every((row, i) => row.id === stored[i]?.id)) return null;
  return { rows, edits: edited ? edits : null };
}
