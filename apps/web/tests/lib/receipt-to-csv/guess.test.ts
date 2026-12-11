import { describe, expect, it } from "vitest";
import { guessFields, type GuessLine } from "@/lib/receipt-to-csv/guess";

const today = new Date("2026-12-04T10:00:00Z");

/**
 * One OCR line per cell: rows go down the page, cells left to right, like a printed receipt. Every
 * box is 200 wide, so cells in one column share a right edge; a null cell leaves its column empty.
 */
function page(rows: (string | null)[][], conf = 0.99): GuessLine[] {
  return rows.flatMap((cells, r) =>
    cells.flatMap((text, c) => {
      if (text === null) return [];
      const x = 20 + c * 220;
      const y = 40 + r * 22;
      return {
        text,
        conf,
        box: [
          { x, y },
          { x: x + 200, y },
          { x: x + 200, y: y + 18 },
          { x, y: y + 18 },
        ],
      };
    }),
  );
}

const guess = (rows: (string | null)[][]) => guessFields(page(rows), { today });

describe("guessFields", () => {
  it("reads the four fields from labelled rows and points at their lines", () => {
    const lines = page([
      ["Blue Door Bistro"],
      ["418 Market St, Portland OR"],
      ["10/21/2026"],
      ["Mushroom Risotto", "1 x $22.00 = $22.00"],
      ["Subtotal", "$78.00"],
      ["Tax", "$6.82"],
      ["Tip", "$15.60"],
      ["TOTAL", "$100.42"],
    ]);
    const g = guessFields(lines, { today });
    expect(g.merchant).toMatchObject({ value: "Blue Door Bistro", lineIndex: 0, rule: "top" });
    expect(g.date).toMatchObject({ value: "2026-10-21", alternative: null });
    expect(g.tax).toMatchObject({ value: "6.82", lineIndex: 7, rule: "label" });
    expect(g.total).toMatchObject({ value: "100.42", lineIndex: 11, rule: "label" });
    expect(g.currency).toEqual({ code: null, symbol: "$" });
    expect(g.tax?.amountLineIndex).toBe(8);
    expect(g.total?.amountLineIndex).toBe(12);
  });

  it("names no separate amount line when the label's own box prints the amount", () => {
    const g = guess([["Shop"], ["Subtotal 10.00"], ["Tax 0.50"], ["TOTAL 10.50"]]);
    expect(g.total).toMatchObject({ value: "10.50", lineIndex: 3 });
    expect(g.total).not.toHaveProperty("amountLineIndex");
    expect(g.tax).not.toHaveProperty("amountLineIndex");
  });

  describe("amounts", () => {
    it("reads 22, 800 as 22,800", () => {
      expect(guess([["Shop"], ["TOTAL", "22, 800"]]).total?.value).toBe("22800.00");
    });

    it("joins a total split across two boxes", () => {
      expect(guess([["Shop"], ["TOTAL", "583.", "968"]]).total?.value).toBe("583968.00");
    });

    it("reads Indian lakh grouping", () => {
      expect(guess([["Shop"], ["TOTAL", "Rs 1,59,160.50"]]).total?.value).toBe("159160.50");
    });

    it("reads a decimal comma", () => {
      const g = guess([
        ["Bäckerei"],
        ["Subtotal", "23,50 €"],
        ["Tax", "1,65 €"],
        ["TOTAL", "25,15 €"],
      ]);
      expect(g.total?.value).toBe("25.15");
      expect(g.tax?.value).toBe("1.65");
      expect(g.currency).toEqual({ code: "EUR", symbol: "€" });
    });

    it("reads Indonesian dot grouping", () => {
      expect(guess([["Warung"], ["TOTAL", "Rp 155.100"]]).total?.value).toBe("155100.00");
    });

    it("reads three decimals only for a currency that has them", () => {
      expect(guess([["Cafe"], ["TOTAL", "6.450 KD"]]).total?.value).toBe("6.450");
    });

    it("leaves a total empty when the digits are split without a separator", () => {
      expect(guess([["Shop"], ["TOTAL", "69 50"]]).total).toBeNull();
    });

    it("never reads a percentage as the tax", () => {
      expect(guess([["Shop"], ["VAT 13%", "Rs 156.00"]]).tax?.value).toBe("156.00");
    });
  });

  describe("total", () => {
    it("prefers TOTAL over cash tendered, change and the card line", () => {
      const g = guess([
        ["Shop"],
        ["Subtotal", "90.00"],
        ["Tax", "10.00"],
        ["TOTAL", "100.00"],
        ["Cash", "120.00"],
        ["Change", "20.00"],
        ["Visa total", "100.00"],
      ]);
      expect(g.total).toMatchObject({ value: "100.00", lineIndex: 5 });
    });

    it("prefers TOTAL over amount due", () => {
      const g = guess([["Shop"], ["TOTAL", "100.00"], ["Amount due", "40.00"]]);
      expect(g.total?.value).toBe("100.00");
    });

    it("never takes a subtotal, item count or savings line", () => {
      const g = guess([
        ["Shop"],
        ["Subtotal", "90.00"],
        ["Total items", "4"],
        ["Total savings", "5.00"],
      ]);
      expect(g.total).toBeNull();
    });

    it("picks the TOTAL where subtotal plus tax and service adds up", () => {
      const g = guess([
        ["Shop"],
        ["TOTAL", "605, 600"],
        ["Subtotal", "505, 600"],
        ["Services", "5%", "25, 280"],
        ["TAX 10%", "53,088"],
        ["TOTAL", "583. 968"],
      ]);
      expect(g.total?.value).toBe("583968.00");
      expect(g.tax?.value).toBe("53088.00");
      // "583.968" with no currency code, two decimals or grouped pairs is still a doubt.
      expect(g.total?.confidence).toBe(0.59);
    });

    it("leaves it empty when two TOTALs disagree and nothing settles it", () => {
      expect(guess([["Shop"], ["TOTAL", "100.00"], ["TOTAL", "120.00"]]).total).toBeNull();
    });

    it("lowers confidence when subtotal and tax do not add up to the total", () => {
      const g = guess([["Shop"], ["Subtotal", "90.00"], ["Tax", "10.00"], ["TOTAL", "150.00"]]);
      expect(g.total?.value).toBe("150.00");
      expect(g.total?.confidence).toBeLessThan(0.7);
    });

    it("accounts for a discount and rounding", () => {
      const g = guess([
        ["Shop"],
        ["Subtotal", "Rs 1,200.00"],
        ["Discount 5%", "-Rs 60.00"],
        ["VAT 13%", "Rs 148.20"],
        ["Round Off", "-Rs 0.20"],
        ["GRAND TOTAL", "Rs 1,288.00"],
      ]);
      // "583.968" with no currency code, two decimals or grouped pairs is still a doubt.
      expect(g.total?.confidence).toBe(0.99);
    });

    describe("item rows", () => {
      const items = [["Shop"], ["Coffee", "3.50"], ["Bagel", "4.00"]];

      it("never raises confidence when the items add up", () => {
        // A total printed before the tip, or a pre-tax "Total", adds up too.
        expect(guess([...items, ["TOTAL", "7.50"]]).total).toMatchObject({
          value: "7.50",
          confidence: 0.84,
        });
        const tipped = guess([...items, ["Total", "7.50"], ["Tip", "1.50"], ["Visa", "9.00"]]);
        expect(tipped.total).toMatchObject({ value: "7.50", confidence: 0.84 });
        expect(guess([...items, ["Tax", "0.75"], ["TOTAL", "8.25"]]).total?.confidence).toBe(0.84);
      });

      it("lowers it, without changing the value, when the items clearly disagree", () => {
        const g = guess([...items, ["TOTAL", "9.00"]]);
        expect(g.total).toMatchObject({ value: "9.00", confidence: 0.59 });
      });

      it("leaves it when the items match another printed amount, or an item has no price", () => {
        expect(guess([...items, ["Subtotal", "7.50"], ["TOTAL", "9.00"]]).total?.confidence).toBe(
          0.59,
        );
        expect(guess([...items, ["Water"], ["TOTAL", "9.00"]]).total?.confidence).toBe(0.84);
      });

      it("leaves it when a wrapped row was joined, or a separator could be a decimal point", () => {
        const counted = [
          ["Shop"],
          ["1", "Burger", "9.00"],
          [null, "with fries"],
          ["2", "Cola", "4.00"],
        ];
        expect(guess([...counted, [null, "TOTAL", "20.00"]]).total?.confidence).toBe(0.84);
        const grouped = [["Shop"], ["Tea", "1.250"], ["Cake", "2.500"], ["TOTAL", "9.000"]];
        const alone = [["Shop"], ["Tea", "1.250"], ["TOTAL", "9.000"]];
        expect(guess(grouped).total?.confidence).toBe(guess(alone).total?.confidence);
      });

      it("ignores a single item", () => {
        expect(guess([["Shop"], ["Coffee", "3.50"], ["TOTAL", "9.00"]]).total?.confidence).toBe(
          0.84,
        );
      });
    });

    it("has no fallback: an unlabelled amount is not a total", () => {
      expect(guess([["Shop"], ["Coffee", "3.50"], ["Bagel", "4.00"], ["7.50"]]).total).toBeNull();
    });
  });

  describe("tax", () => {
    it("ignores tax ids and tax invoice headings", () => {
      const g = guess([
        ["Shop"],
        ["Tax Invoice"],
        ["VAT No:", "999000041"],
        ["PAN/VAT No:", "5000"],
      ]);
      expect(g.tax).toBeNull();
    });

    it("takes a printed tax total over its parts", () => {
      const g = guess([["Shop"], ["CGST 9%", "9.00"], ["SGST 9%", "9.00"], ["Total tax", "18.00"]]);
      expect(g.tax?.value).toBe("18.00");
    });

    it("sums several tax lines only when the sum fits the total", () => {
      const rows = [["Shop"], ["Subtotal", "100.00"], ["CGST 9%", "9.00"], ["SGST 9%", "9.00"]];
      expect(guess([...rows, ["TOTAL", "118.00"]]).tax?.value).toBe("18.00");
      expect(guess(rows).tax).toBeNull();
    });

    it("reads a printed zero", () => {
      expect(guess([["Shop"], ["Tax", "0.00"]]).tax?.value).toBe("0.00");
    });

    it("leaves a row with two amounts empty", () => {
      expect(guess([["Shop"], ["VAT", "on 1,140.00", "148.20"]]).tax).toBeNull();
    });
  });

  describe("date", () => {
    it("leaves a Bikram Sambat date empty instead of printing it as Gregorian", () => {
      expect(guess([["Thakali Kitchen"], ["Miti:", "15/07/2082"]]).date).toBeNull();
      expect(guess([["Thakali Kitchen"], ["Date:", "2081/04/09"]]).date).toBeNull();
    });

    it("rejects a date from a future year", () => {
      expect(guess([["Shop"], ["Date:", "05/06/2027"]]).date).toBeNull();
    });

    it("keeps the Gregorian date when the Miti date agrees", () => {
      const g = guess([["Shop"], ["Date:", "10/21/2026"], ["Miti:", "04/07/2083"]]);
      expect(g.date?.value).toBe("2026-10-21");
    });

    it("leaves the date empty when the Miti date disagrees", () => {
      expect(guess([["Shop"], ["Date:", "10/21/2026"], ["Miti:", "09/07/2083"]]).date).toBeNull();
    });

    it("reads a Miti year written as 083", () => {
      const agrees = guess([["Shop"], ["Date:", "10/21/2026"], ["Miti:", "083-07-04"]]);
      expect(agrees.date?.value).toBe("2026-10-21");
      expect(guess([["Shop"], ["Date:", "10/21/2026"], ["Miti:", "083-07-09"]]).date).toBeNull();
    });

    it("still refuses a year-first short date, labelled or not", () => {
      expect(guess([["Shop"], ["Date:", "26-10-12"]]).date).toBeNull();
    });

    it("does not read an unlabelled 083 date as Gregorian", () => {
      expect(guess([["Shop"], ["083-07-04"]]).date).toBeNull();
    });

    it("trusts a month-name short year only next to a date label", () => {
      expect(guess([["Shop"], ["17-OCT-26"]]).date).toBeNull();
      expect(guess([["Shop"], ["Date:", "17-OCT-26"]]).date?.value).toBe("2026-10-17");
    });

    it("reads a dual date glued with a bracket as the Gregorian one", () => {
      const g = guess([["Shop"], ["Date: 12/10/26(26/08/2083)"]]);
      expect(g.date?.value).toBe("2026-10-12");
      expect(guess([["Shop"], ["2026-10-12(2083-06-26)"]]).date?.value).toBe("2026-10-12");
    });

    it("does not take a phone number, amount or time for a month-name date", () => {
      expect(guess([["Shop"], ["Tel: 011 17 2026"], ["Total", "OC1 26.50"]]).date).toBeNull();
      expect(guess([["Shop"], ["Date:", "17 Oct 12:30"]]).date).toBeNull();
    });

    it("uses the Miti date to settle a day-month swap", () => {
      const g = guess([["Shop"], ["Date:", "05/06/2026"], ["Miti:", "22/02/2083"]]);
      expect(g.date).toMatchObject({ value: "2026-06-05", alternative: null });
    });

    it("flags an ambiguous day and month, and reads month first for US dollars", () => {
      const swap = guess([["Shop"], ["Date:", "05/06/2026"]]).date;
      expect(swap).toMatchObject({ value: "2026-06-05", alternative: "2026-05-06" });
      const us = guess([["Shop"], ["Date:", "05/06/2026"], ["TOTAL", "USD 10.00"]]).date;
      expect(us).toMatchObject({ value: "2026-05-06", alternative: "2026-06-05" });
    });

    it("prefers a dated label over an earlier stray date", () => {
      const g = guess([["Shop"], ["Valid until 31/12/2026"], ["Date:", "21/10/2026"]]);
      expect(g.date?.value).toBe("2026-10-21");
    });

    it("does not trust a two-digit year without a date label", () => {
      expect(guess([["Shop"], ["Rn. 0017981 23.10.11"]]).date).toBeNull();
    });
  });

  describe("merchant", () => {
    it("skips addresses, phones, ids and headings above the name", () => {
      const g = guess([
        ["Tax Invoice"],
        ["PAN: 12345"],
        ["+977 1 4701510"],
        ["Himalayan Tea House"],
        ["Date:", "21/10/2026"],
        ...Array.from({ length: 8 }, (_, i) => [`Item ${i}`, `${i + 1}.00`]),
      ]);
      expect(g.merchant?.value).toBe("Himalayan Tea House");
    });

    it("skips an item row when the photo starts below the header", () => {
      const g = guess([
        ["Nasi Campur Bali", "75,000"],
        ["Ice Tea", "18,000"],
      ]);
      expect(g.merchant).toBeNull();
    });

    it("takes no item as the merchant when the photo starts at the items", () => {
      // A free item with no price, between priced items, is in the items block.
      const g = guess([
        ["Nasi Campur", "75,000"],
        ["Free Ice Tea"],
        ["Ice Tea", "18,000"],
        ["Hot Tea", "12,000"],
        ["Ice Kopi", "32,000"],
        ["TOTAL", "137,000"],
      ]);
      expect(g.merchant).toBeNull();
    });

    it("keeps a name below an order number, a phone or a postcode at the price column", () => {
      const items = [
        ["Coffee", "4.00"],
        ["Bagel", "3.00"],
        ["TOTAL", "7.00"],
      ];
      for (const above of ["Order 55", "+1 555 010 1234", "Springfield 62704", "Server Anna 14"]) {
        expect(guess([[null, above], ["ACME STORE"], ...items]).merchant?.value).toBe("ACME STORE");
      }
      expect(guess([["Check", "1042"], ["ACME STORE"], ...items]).merchant?.value).toBe(
        "ACME STORE",
      );
      expect(guess([[null, "CAFE STUDIO 54"], ...items]).merchant?.value).toBe("CAFE STUDIO 54");
    });

    it("looks only near the top", () => {
      const rows = [...Array.from({ length: 12 }, (_, i) => [`${i}`]), ["Late Name"]];
      expect(guess(rows).merchant).toBeNull();
    });
  });

  it("returns nothing for no lines, and never throws on odd text", () => {
    expect(guessFields([], { today })).toEqual({
      merchant: null,
      date: null,
      total: null,
      tax: null,
      currency: null,
    });
    expect(() => guess([["TOTAL", "((("], ["Tax", "%%"], ["--"], [""]])).not.toThrow();
  });
});
