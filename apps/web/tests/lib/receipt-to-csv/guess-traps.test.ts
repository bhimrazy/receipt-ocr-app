import { describe, expect, it } from "vitest";
import { guessFields, type GuessLine } from "@/lib/receipt-to-csv/guess";

const today = new Date("2026-12-04T10:00:00Z");

type Cell = string | [string, string];

/** Rows 30 px apart, a label at the left and its amount 400 px right, the whole page tilted `deg`. */
function page(rows: Cell[], deg = 0, conf = 0.95): GuessLine[] {
  const tan = Math.tan((deg * Math.PI) / 180);
  let y = 0;
  return rows.flatMap((row) => {
    y += 30;
    const box = (text: string, x: number): GuessLine => {
      const w = text.length * 10;
      const [y0, y1] = [y + x * tan, y + (x + w) * tan];
      return {
        text,
        conf,
        box: [
          { x, y: y0 },
          { x: x + w, y: y1 },
          { x: x + w, y: y1 + 20 },
          { x, y: y0 + 20 },
        ],
      };
    };
    return typeof row === "string" ? [box(row, 10)] : [box(row[0], 10), box(row[1], 400)];
  });
}

const guess = (rows: Cell[], deg = 0) => guessFields(page(rows, deg), { today });
const shop = "ACME STORE";

describe("tilted photos", () => {
  const receipt: Cell[] = [
    shop,
    ["Coffee", "4.00"],
    ["Subtotal", "7.00"],
    ["Tax", "0.70"],
    ["TOTAL", "7.70"],
    ["Cash", "20.00"],
    ["Change", "12.30"],
  ];

  it.each([-5, -3, 0, 3, 5])("pairs TOTAL and Tax with their own amounts at %i degrees", (deg) => {
    const g = guess(receipt, deg);
    expect(g.total).toMatchObject({ value: "7.70", lineIndex: 7 });
    expect(g.tax).toMatchObject({ value: "0.70", lineIndex: 5 });
    expect(g.total?.confidence).toBeGreaterThan(0.9);
  });

  it("without a subtotal, still never takes the cash or tax row's amount", () => {
    const rows = receipt.filter((r) => r[0] !== "Subtotal");
    for (const deg of [-5, -3, 3, 5]) expect(guess(rows, deg).total?.value).toBe("7.70");
  });
});

describe("fragments on a total row", () => {
  it.each([
    ["TOTAL 12. 50"],
    ["TOTAL 1 234,56"],
    ["TOTAL 5, 100 200"],
    ["TOTAL 45.00 x 2"],
    ["TOTAL 3 45.00"],
    ["TOTAL 1,234.567"],
  ])("leaves %s empty", (row) => {
    expect(guess([shop, row]).total).toBeNull();
  });

  it("drops a time or a date on the row before counting amounts", () => {
    expect(guess([shop, "TOTAL 45.00 14:22"]).total?.value).toBe("45.00");
    expect(guess([shop, ["TOTAL 45.00", "04/12/2026"]]).total?.value).toBe("45.00");
    expect(guess([shop, ["TOTAL", "45.00 10.12.2025"]]).total?.value).toBe("45.00");
  });

  it("leaves a lost decimal point empty when the receipt prints decimals elsewhere", () => {
    expect(guess([shop, ["Coffee", "3.50"], ["Total", "59500"]]).total).toBeNull();
    expect(guess([shop, ["Total", "59500"]]).total?.value).toBe("59500.00");
  });
});

describe("labels", () => {
  it.each([
    ["Total Pcs", "5"],
    ["Total Weight", "1.25"],
    ["Total Nights", "3"],
    ["Total Guests", "2"],
    ["Total Lines", "9"],
    ["Total Saved", "4.00"],
    ["Total Units", "6"],
  ])("does not take %s as the total", (label, amount) => {
    expect(guess([shop, [label, amount]]).total).toBeNull();
  });

  it.each([
    ["Tax Exempt", "50.00"],
    ["Tax Free", "50.00"],
    ["Non Tax", "20.00"],
    ["Amount before tax", "100.00"],
    ["Tax Refund", "3.00"],
    ["VAT Sales", "100.00"],
    ["VAT Exempt Sales", "0.00"],
  ])("does not take %s as the tax", (label, amount) => {
    expect(guess([shop, [label, amount], ["TOTAL", "113.00"]]).tax).toBeNull();
  });

  it("reads total due and net total, which plain `total` used to hide", () => {
    expect(guess([shop, ["Total Due", "45.00"]]).total).toMatchObject({ value: "45.00" });
    expect(guess([shop, ["Net Total", "45.00"]]).total).toMatchObject({ value: "45.00" });
  });

  it("does not take a bare net amount as the total", () => {
    expect(guess([shop, ["Net Amount", "100.00"], ["VAT", "20.00"]]).total).toBeNull();
  });

  it("leaves the total empty when a weaker label prints more and nothing adds up", () => {
    expect(
      guess([shop, ["Total", "100.00"], ["Tip", "15.00"], ["Amount Due", "115.00"]]).total,
    ).toBeNull();
    expect(
      guess([shop, ["Total", "100.00"], ["Service Charge", "10.00"], ["Amount Payable", "110.00"]])
        .total,
    ).toBeNull();
  });

  it("keeps the total when the weaker label prints less, or the subtotal check backs it", () => {
    const less = guess([shop, ["Total", "100.00"], ["Deposit", "40.00"], ["Balance Due", "60.00"]]);
    expect(less.total?.value).toBe("100.00");
    const backed = guess([
      shop,
      ["Subtotal", "100.00"],
      ["Tax", "13.00"],
      ["Total", "113.00"],
      ["Gross Amount", "130.00"],
    ]);
    expect(backed.total?.value).toBe("113.00");
  });

  it("gives a weak label less confidence", () => {
    expect(guess([shop, ["Amount Due", "45.00"]]).total?.confidence).toBeLessThan(0.6);
  });
});

describe("a lone dot before three digits", () => {
  it("is doubted without a currency code or other amounts to go by", () => {
    const g = guess([shop, ["TOTAL", "6.450"]]);
    expect(g.total?.value).toBe("6450.00");
    expect(g.total?.confidence).toBeLessThan(0.6);
  });

  it("is trusted when a currency code, two-decimal amounts or grouped amounts back it", () => {
    expect(guess([shop, ["TOTAL IDR", "155.100"]]).total?.confidence).toBeGreaterThan(0.8);
    expect(guess([shop, ["Fee", "2.50"], ["TOTAL", "6.450"]]).total?.confidence).toBeGreaterThan(
      0.8,
    );
    const grouped = guess([
      shop,
      ["Fee", "1.200.000"],
      ["Fee", "1.300.000"],
      ["Fee", "1.400.000"],
      ["TOTAL", "3.900.000"],
    ]);
    expect(grouped.total?.confidence).toBeGreaterThan(0.8);
  });

  it("is six and a half with a three-decimal currency", () => {
    expect(guess([shop, ["TOTAL KD", "6.450"]]).total?.value).toBe("6.450");
  });

  it("keeps the third decimal when tax lines are summed", () => {
    const g = guess([
      shop,
      ["Subtotal KD", "1.000"],
      ["VAT A", "0.125"],
      ["VAT B", "0.130"],
      ["TOTAL KD", "1.255"],
    ]);
    expect(g.tax?.value).toBe("0.255");
  });
});

describe("dates", () => {
  it("needs whole month words", () => {
    for (const text of ["Decaf 12 2024", "Mayo 5 2024", "Marble 12, 2020", "Octopus 3 2021"]) {
      expect(guess([shop, text]).date).toBeNull();
    }
    expect(guess([shop, "Date: Sept 5, 2025"]).date?.value).toBe("2025-09-05");
  });

  it("does not take a labelled year-first short date for 2006", () => {
    expect(guess([shop, "Date: 26/05/06"]).date).toBeNull();
    expect(guess([shop, "Date: 21/10/26"]).date?.value).toBe("2026-10-21");
  });

  it("rejects a date later this year, and a day-and-month swap lowers confidence", () => {
    expect(guess([shop, "Date: 2026-12-20"]).date).toBeNull();
    const sure = guess([shop, "Date: 21/10/2026"]).date;
    const swap = guess([shop, "Date: 05/06/2026"]).date;
    expect(swap?.alternative).toBe("2026-05-06");
    expect(swap!.confidence).toBeLessThan(sure!.confidence);
  });

  it("does not read a bare dollar sign as month first", () => {
    const g = guess([shop, "Date: 05/06/2026", ["TOTAL", "$5.00"]]);
    expect(g.date).toMatchObject({ value: "2026-06-05", alternative: "2026-05-06" });
    const us = guess([shop, "Date: 05/06/2026", ["TOTAL USD", "$5.00"]]);
    expect(us.date?.value).toBe("2026-05-06");
  });

  it("keeps the Gregorian date when the Miti date is a box on the same row", () => {
    const g = guess([shop, ["Date: 04/12/2026", "Miti: 2083/08/18"]]);
    expect(g.date?.value).toBe("2026-12-04");
    const swapped = guess([shop, ["Miti: 2083/08/18", "Date: 04/12/2026"]]);
    expect(swapped.date?.value).toBe("2026-12-04");
  });

  it("does not trust a Miti label that sits two boxes away", () => {
    const g = guessFields(
      page([shop, ["Miti: 2083/08/18", "Date:"]]).concat({
        text: "04/12/2026",
        conf: 0.95,
        box: [
          { x: 700, y: 60 },
          { x: 800, y: 60 },
          { x: 800, y: 80 },
          { x: 700, y: 80 },
        ],
      }),
      { today },
    );
    expect(g.date?.value).toBe("2026-12-04");
  });
});

describe("merchant", () => {
  const items: Cell[] = [1, 2, 3, 4, 5, 6].map((i): Cell => [`Item ${i}`, "1.00"]);

  it("skips cash sale, server and similar headings", () => {
    for (const heading of [
      "CASH SALE",
      "Server: Jo",
      "ORIGINAL",
      "DUPLICATE",
      "ESTIMATE",
      "Guest Check",
      "MEMO",
    ]) {
      expect(guess([heading, "BIG CAFE", ...items]).merchant?.value).toBe("BIG CAFE");
    }
  });

  it("never reads as sure of a position guess", () => {
    expect(guess([shop, ...items]).merchant?.confidence).toBeLessThanOrEqual(0.7);
  });
});
