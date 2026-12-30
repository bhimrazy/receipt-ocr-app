import type { ContentCollection, GuidePage } from "./types";

export const guidesCollection: ContentCollection = {
  id: "guides",
  path: "/guides",
  label: "Guides",
  title: "Receipt OCR Guides",
  description:
    "Plain guides to receipt OCR: how receipt readers work, how accurate they are, what makes receipts hard to read, and how to check the data you get.",
  h1: "Guides to receipt OCR and receipt data",
  intro:
    "How receipt readers work, how to check what they return, and how to get receipts into a spreadsheet. Each guide links its sources.",
  ogImageAlt: "ReceiptOCR guides",
  updated: "2026-12-30",
};

const receiptOcr: GuidePage = {
  collection: "guides",
  slug: "receipt-ocr",
  title: "Receipt OCR: How It Works, Accuracy and Cost",
  absoluteTitle: true,
  description:
    "Receipt OCR turns a receipt photo into fields: merchant, date, line items, tax and total. How it works, how accurate it is, and what it costs.",
  h1: "What is receipt OCR? How it works, how accurate it is, and what it costs",
  navLabel: "Receipt OCR",
  dek: "What a receipt OCR tool does with your photo, how often it is right, and how to spot a mistake before it reaches your books.",
  lead: [
    "Receipt OCR is software that reads a photo or PDF of a receipt and returns its contents as named fields: merchant, date, line items, tax and total. You get rows for a spreadsheet instead of a block of text.",
    "Reading the characters is only part of the job. The harder part is deciding which number is the total, which date is the sale date and whether the figures agree. This guide follows one receipt through the whole process, shows what public tests measured, and explains how to catch a wrong value before it reaches your books.",
  ],
  summary: [
    {
      value: "90% to 97%",
      text: "of receipts had every line item and the total right with vision models in one public test. Each model also had wrong receipts that passed the totals check.",
    },
    {
      value: "About 67%",
      text: "of 20-field receipts are fully right when a tool gets 98% of fields right.",
    },
    { value: "$0 to $100", text: "is the range of list prices for 1,000 receipts." },
  ],
  leadFigure: {
    kind: "figure",
    figure: "receipt-to-row",
    title: "One receipt, from photo to spreadsheet row",
    caption:
      "The synthetic receipt from the worked example below. The tool interprets three things the paper does not spell out: the date order, the currency and the decimal mark.",
    alt: "Diagram of the synthetic bakery receipt at five stages, which cover the six steps. Photo and prep: the receipt, cropped. Read: lines of text, Bäckerei Sonnenschein, 04.11.2026, four items, Subtotal 23,50 €, Tax 1,65 €, TOTAL 25,15 €. Structure: merchant Bäckerei Sonnenschein, receiptDate 2026-11-04, currency EUR, total 25.15; the last three are marked as interpreted by the tool. Check: four checks, all passing. Export: one CSV row with receipt_date 2026-11-04 and total 25.15. A marker over the last three stages says the hard part comes after the text is read.",
  },
  published: "2026-12-30",
  updated: "2026-12-30",
  checked: "2026-12-19",
  sections: [
    {
      id: "how-it-works",
      heading: "How receipt OCR works",
      toc: "How it works",
      blocks: [
        {
          kind: "p",
          text: "OCR stands for optical character recognition: turning the pixels of an image into text. On a receipt that is only step three of six.",
        },
        {
          kind: "figure",
          figure: "pipeline-strip",
          title: "OCR is one step of six",
          caption:
            "Step 3 reads the text. Steps 4 to 6 decide what reaches your spreadsheet, and each is described below.",
          alt: "Six steps in a row: 1 Photo, 2 Prep, 3 Read, 4 Structure, 5 Check, 6 Export. Step 3, Read, is the OCR. A bracket over steps 4 to 6 says the hard part comes after the text is read.",
        },
        {
          kind: "pipeline",
          label: "The six steps from receipt photo to CSV row",
          steps: [
            {
              name: "Photo",
              text: "A phone camera or a PDF captures the receipt, along with any glare, folds and faded print.",
            },
            {
              name: "Prep",
              text: "The tool crops and straightens the picture.",
            },
            {
              name: "Read",
              text: "OCR turns the pixels into lines of text.",
            },
            {
              name: "Structure",
              text: "The tool decides which text is the merchant, which is the date and which number is the total.",
            },
            {
              name: "Check",
              text: "Arithmetic tests whether the numbers agree with each other.",
            },
            {
              name: "Export",
              text: "The fields become a CSV row.",
            },
          ],
        },
        {
          kind: "p",
          text: 'Researchers score reading and structuring as separate tasks. The [ICDAR 2019 SROIE competition](https://arxiv.org/abs/2103.10213) used 1,000 scanned receipts and ran three contests: find the text, read the text, extract the key information. The [CORD dataset](https://github.com/clovaai/cord) calls the last one "post-OCR parsing". The split matters when you compare tools, because a tool can read every character correctly and still hand you the wrong total.',
        },
        { kind: "p", text: "There are two ways to build steps 3 and 4." },
        { kind: "h3", text: "Read the text, then find the fields" },
        {
          kind: "p",
          text: "The older design uses a text detector to find the lines and a recogniser to read them. Rules or a trained model then assign the text to fields.",
        },
        {
          kind: "p",
          text: "Assigning is the hard part. In August 2026, [ImageToTable.ai ran five open-source OCR engines](https://imagetotable.ai/references/receipt-ocr-benchmark-results) on 361 receipts and pulled four fields out with simple text patterns. The engine that read characters best was among the worst at fields, and no engine got all four right on any receipt. A vendor ran the test and has not released the code, so treat it as one data point: better reading did not give better fields.",
        },
        { kind: "h3", text: "Go from image to fields in one step" },
        {
          kind: "p",
          text: "A vision language model looks at the image and returns the fields as JSON. Because it reads and structures in one pass, it can use the layout: a large number beside the word TOTAL at the bottom of the paper is probably the total.",
        },
        {
          kind: "p",
          text: 'A [2025 study of eight multimodal models](https://arxiv.org/abs/2509.04469) on three public invoice datasets found that "native image processing generally outperforms structured approaches", where the structured approach converted each document to text first. The documents were invoices, which are tidier than receipts.',
        },
        { kind: "h3", text: "Checks after extraction" },
        {
          kind: "p",
          text: "Either design makes mistakes, so a careful tool tests its own output:",
        },
        {
          kind: "list",
          items: [
            "Quantity times unit price equals the line total.",
            "The line totals add up to the subtotal.",
            "Subtotal, minus discount, plus service charge, tax and tip, equals the total.",
            "The date is a real date and is not in the future.",
          ],
        },
        {
          kind: "p",
          text: "A receipt that fails goes to a person.",
        },
      ],
    },
    {
      id: "worked-example",
      heading: "Worked example: one receipt from photo to CSV row",
      toc: "Worked example",
      blocks: [
        {
          kind: "p",
          text: "The receipt below is synthetic. It is `eur-comma`, one of the made-up test receipts in our [public repository](https://github.com/bhimrazy/receipt-ocr-app), and the bakery does not exist.",
        },
        {
          kind: "image",
          src: "/guides/receipt-ocr/eur-comma.png",
          width: 420,
          height: 326,
          alt: "Synthetic receipt from a made-up Berlin bakery: four items, subtotal 23,50 €, tax 1,65 €, total 25,15 €.",
        },
        { kind: "h3", text: "Steps 1 to 3: the photo becomes text" },
        { kind: "p", text: "An OCR engine returns lines like these:" },
        {
          kind: "code",
          label: "receipt.txt",
          code: `Bäckerei Sonnenschein
Hauptstraße 12, 10115 Berlin
04.11.2026
Roggenbrot            1 x 4,50 € = 4,50 €
Butterbrezel          4 x 1,20 € = 4,80 €
Käsekuchen Stück      2 x 3,90 € = 7,80 €
Kaffee groß           2 x 3,20 € = 6,40 €
Subtotal                          23,50 €
Tax                                1,65 €
TOTAL                             25,15 €
Thank you!`,
        },
        {
          kind: "p",
          text: "Nothing in this text says that `25,15` is the total, or that the comma is a decimal mark.",
        },
        { kind: "h3", text: "Step 4: the text becomes fields" },
        {
          kind: "p",
          text: "The tool returns each value under its own name: the merchant, the date, every item with its quantity and price, and the totals.",
        },
        {
          kind: "code",
          label: "extraction.json",
          collapsed: "See all the fields as JSON",
          code: `{
  "merchant": "Bäckerei Sonnenschein",
  "receiptDate": "2026-11-04",
  "currency": "EUR",
  "items": [
    { "name": "Roggenbrot", "quantity": 1, "unitPrice": 4.5, "totalPrice": 4.5 },
    { "name": "Butterbrezel", "quantity": 4, "unitPrice": 1.2, "totalPrice": 4.8 },
    { "name": "Käsekuchen Stück", "quantity": 2, "unitPrice": 3.9, "totalPrice": 7.8 },
    { "name": "Kaffee groß", "quantity": 2, "unitPrice": 3.2, "totalPrice": 6.4 }
  ],
  "subtotal": 23.5,
  "tax": 1.65,
  "tip": null,
  "total": 25.15
}`,
        },
        {
          kind: "p",
          text: "Three decisions here are not on the paper. The tool read `04.11.2026` as November 4, not April 11. It treated the comma as a decimal mark. It took the `€` sign to mean the currency is EUR.",
        },
        { kind: "h3", text: "Step 5: the checks" },
        {
          kind: "checklist",
          caption: "Step 5 on the example receipt: every check passes.",
          items: [
            {
              check: "Each line: quantity times unit price",
              numbers: "4 x 1.20 = 4.80, and three more",
            },
            { check: "Lines add up to the subtotal", numbers: "4.50 + 4.80 + 7.80 + 6.40 = 23.50" },
            { check: "Subtotal plus tax equals the total", numbers: "23.50 + 1.65 = 25.15" },
            { check: "Date is real and not in the future", numbers: "November 4, 2026" },
          ],
        },
        { kind: "h3", text: "Step 6: the CSV row" },
        {
          kind: "p",
          text: "This row is shortened to four columns. The real export has more, such as the subtotal, the tax and the number of line items.",
        },
        {
          kind: "code",
          label: "receipts.csv",
          code: `merchant,receipt_date,currency,total
Bäckerei Sonnenschein,2026-11-04,EUR,25.15`,
        },
        {
          kind: "p",
          text: "A CSV file opens in Excel and Google Sheets. Look at the dates and decimals after it opens, because a spreadsheet can convert both to its own regional format.",
        },
        {
          kind: "p",
          text: "Now go back to step 5 and ask what it did not test. Had the tool read the date as April 11, all four checks would still pass. Arithmetic compares the numbers with each other, never with the paper. Catching this takes a separate rule. ReceiptOCR has one: it flags a date that reads two ways unless the reading matches the order usual for the receipt's currency.",
        },
      ],
    },
    {
      id: "how-accurate",
      heading: "How accurate is receipt OCR?",
      toc: "Accuracy",
      blocks: [
        {
          kind: "p",
          text: "In one public test, the best tools got every line item and the total right on 90% to 97% of receipts.",
        },
        { kind: "h3", text: "Field accuracy and receipt accuracy are different numbers" },
        {
          kind: "p",
          text: 'When a tool claims "98% accurate", it usually means 98% of fields are correct. What you care about is receipts with no wrong field, and that number is always lower.',
        },
        {
          kind: "figure",
          figure: "field-vs-receipt",
          title: "At 98% per field, one 20-field receipt in three has a mistake",
          caption:
            "0.98 multiplied by itself 20 times is 0.668, and the other points are worked out the same way.",
          alt: "At 98% accuracy for each field, 66.8% of receipts with 20 fields have every field correct. Line chart from 1 to 20 fields. At 99% for each field: 95.1% of receipts at 5 fields, 90.4% at 10, 81.8% at 20. At 98%: 90.4%, 81.7% and 66.8%. At 95%: 77.4%, 59.9% and 35.8%.",
        },
        {
          kind: "table",
          collapsed: "See the numbers as a table",
          caption: "Share of receipts with every field correct, by accuracy for each field.",
          mobile: "grid",
          columns: [
            { header: "Accuracy for each field", numeric: true },
            { header: "5 fields all correct", numeric: true },
            { header: "10 fields", numeric: true },
            { header: "20 fields", numeric: true },
          ],
          rows: [
            ["99%", "95.1%", "90.4%", "81.8%"],
            ["98%", "90.4%", "81.7%", "66.8%"],
            ["95%", "77.4%", "59.9%", "35.8%"],
          ],
        },
        {
          kind: "p",
          text: "This is plain arithmetic. It assumes errors are independent, and they are not (one bad photo spoils several fields at once), so read it as a rough guide. A receipt with ten line items carries more than 20 numbers.",
        },
        { kind: "h3", text: "What one public test measured" },
        {
          kind: "p",
          text: "[receipt-bench](https://github.com/grkapoor17/receipt-bench) is an open-source benchmark that published its first full results in November 2026. Its author ran ten pipelines on 148 receipts: 80 private receipts from the US, Mexico and India, and 68 from CORD, a public Indonesian set. A receipt counts as correct only when every line item has the right name and price and the grand total is right.",
        },
        {
          kind: "figure",
          figure: "bench-results",
          title: "Every pipeline let wrong receipts through the totals check",
          caption:
            "receipt-bench, ten pipelines on 148 receipts, November 2026. The eight vision models are drawn as a range from the weakest to the strongest.",
          alt: "Two bar charts. Line items and total all correct: eight vision models 89.9% to 96.6%, AWS Textract, then a vision model fixes the failures, 81.1%, AWS Textract only 66.9%. Wrong, but passed the totals check: eight vision models 4 to 13 receipts, Textract then a vision model 25 receipts, AWS Textract only 21 receipts.",
        },
        {
          kind: "table",
          collapsed: "See the numbers as a table",
          caption: "receipt-bench results for ten pipelines on 148 receipts, November 2026.",
          checked: "2026-12-19",
          mobile: "stack",
          columns: [
            { header: "Pipeline" },
            { header: "Line items and total all correct", numeric: true },
            { header: "Wrong, but passed the totals check", numeric: true },
            { header: "Cost for each receipt", numeric: true },
          ],
          rows: [
            [
              "Eight vision models, image to fields",
              "89.9% to 96.6%",
              "4 to 13 receipts",
              "$0.0007 to $0.0306",
            ],
            [
              "AWS Textract, then a vision model fixes the failures (the author's own app)",
              "81.1%",
              "25 receipts",
              "$0.0201",
            ],
            ["AWS Textract only", "66.9%", "21 receipts", "$0.0100"],
          ],
        },
        {
          kind: "p",
          text: "The author lists the limits. Each pipeline ran once. The prompt was tuned on one model family. With samples this small, one receipt moves a score by about 1.3 points. Some labels started from the author's own pipeline output. Textract did much worse on the Indonesian receipts: 57.4% correct, against 75.0% on the other 80. The next section explains why.",
        },
        {
          kind: "p",
          text: "Every pipeline in the test, including the best, produced receipts that were wrong and passed the arithmetic check.",
        },
        { kind: "h3", text: 'Why "99% accurate" claims cannot be compared' },
        {
          kind: "p",
          text: "An accuracy claim means little without a method and a sample size. Mindee's guide to [OCR benchmarks](https://www.mindee.com/blog/how-to-perform-a-meaningful-ocr-benchmark-a-receipt-ocr-case-study) works through the reason: test 11 receipts, measure 64%, and the true accuracy lies somewhere between 33.9% and 94.1% at 95% confidence. Mindee suggests at least 1,000 receipts to get within about 3 points of the truth.",
        },
        {
          kind: "figure",
          figure: "sample-size",
          title: "The same 64%, measured on 11 receipts and on about 1,000",
          caption:
            "Mindee's example, at 95% confidence. The lower bar is drawn around the same 64% to show how narrow about 3 points is.",
          alt: "Range chart. 64% measured on 11 receipts: the true accuracy lies between 33.9% and 94.1%. 64% measured on about 1,000 receipts: within about 3 points either side.",
        },
        { kind: "h3", text: "Test a tool on your own receipts" },
        {
          kind: "p",
          text: "No published number describes your receipts, so run your own small test.",
        },
        {
          kind: "list",
          ordered: true,
          items: [
            "Collect 50 of your own receipts, and include the worst ones: faded, folded, long, handwritten.",
            "Before you run the tool, write down the correct merchant, date, tax and total for each.",
            "Score each field, then count the receipts with no wrong field.",
            "Separate two kinds of error: values the tool invented, and values it left out.",
            "Count the wrong receipts that the tool did not flag.",
          ],
        },
        {
          kind: "p",
          text: "Fifty receipts will not give you a precise percentage. They will show you which mistakes the tool makes on your paper, and the count from step 5 is the one that costs money. [ReceiptOCR](/)'s free plan is enough for this test. It takes three days and uses the month's free scans.",
        },
      ],
    },
    {
      id: "why-receipts-are-hard",
      heading: "Why receipts are hard for OCR",
      toc: "Why receipts are hard",
      blocks: [
        {
          kind: "p",
          text: "Receipts are printed on thermal paper that fades, in many layouts, and countries write dates and amounts differently. Arithmetic catches some of the errors that follow. A swapped day and month, or a misread decimal mark, needs a different kind of check.",
        },
        {
          kind: "figure",
          figure: "failure-map",
          title: "Five things that make a receipt hard to read",
          caption: "A drawn receipt, not a real one. The numbers follow the paragraphs below.",
          alt: "A drawn receipt with five numbered marks. 1, faded print at the top. 2, the date 03/08/2026. 3, a fold across the item lines. 4, a block of subtotal, tax, total, cash and change. 5, the total Rp 155.100. Folds are caught if the subtotal is in the photo, and several totals if a subtotal is printed. Arithmetic cannot catch a wrong day and month order or decimal mark.",
        },
        {
          kind: "p",
          text: "**Faded thermal paper.** Many till receipts are thermal prints. POS Supply, a paper supplier, [says](https://www.possupply.com/blog-archivability-of-thermal-paper) UV light and plasticisers damage the image, and expects a print to stay legible for at least five to seven years if it is stored in the dark, at 45% to 65% humidity, below 25°C (77°F). A car dashboard offers none of that. If you cannot read the total yourself, software cannot either, and a tool that returns one anyway has guessed.",
        },
        {
          kind: "p",
          text: "**Day and month order.** `03/08/2026` is March 8 in the US and August 3 in the UK. Both are real dates, so arithmetic cannot tell them apart. A tool needs a rule for it, such as the order usual for the receipt's currency. That rule has limits too: US dollars are also used where the day comes first.",
        },
        {
          kind: "p",
          text: '**Folds and long receipts.** "Creases cut through digits, so a 3 can pass for an 8," [clyr.io notes](https://clyr.io/blog/definitions/receipt-ocr). Grocery receipts, in [Docsumo\'s words](https://www.docsumo.com/blog/receipt-ocr), "run to dozens of lines and are often photographed in two parts." The parts overlap, so a line can be counted twice or lost. The line-total check catches this, but only when the subtotal made it into the photo.',
        },
        {
          kind: "p",
          text: "**Several totals.** Docsumo again: \"The subtotal, the total, the amount tendered, the change and a tip line all look like 'the total'.\" If the tool takes the cash handed over as the total, the totals check fails and the receipt is flagged. On a receipt with no printed subtotal there is nothing to compare, and the wrong total goes straight through. Handwritten bills are harder still, since they may have no printed labels at all.",
        },
        {
          kind: "p",
          text: "**Decimal and grouping marks.** Germany writes `1.250,00`. Indonesian receipts write `155.100` for 155,100 rupiah. The Kuwaiti dinar has three decimal places. Nepal and India group digits as `1,20,000.00`.",
        },
        {
          kind: "callout",
          tone: "caution",
          title: "A wrong value that still adds up.",
          text: "Read the grouping dot as a decimal point and every amount shrinks by the same factor, so the sums still agree. This is the hardest error to catch.",
        },
        { kind: "p", text: "Here is a synthetic Indonesian receipt from our test set:" },
        {
          kind: "table",
          caption: "The synthetic Indonesian receipt, read two ways.",
          mobile: "grid",
          columns: [
            { header: "Line" },
            { header: "Printed", numeric: true },
            { header: "Read right", numeric: true },
            { header: "Dot as decimal", numeric: true },
          ],
          rows: [
            ["Subtotal", "Rp 141.000", "141000", "141"],
            ["Tax", "Rp 14.100", "14100", "14.1"],
            ["Total", "Rp 155.100", "155100", "155.1"],
            ["Subtotal plus tax equals total", "", "pass", "pass"],
          ],
        },
        {
          kind: "p",
          text: "Every amount is 1,000 times too small and the receipt adds up perfectly. Real receipts show the same error: in receipt-bench it explains 17 of the 21 CORD receipts that the two-step pipeline (Textract, then a vision model) got wrong.",
        },
        {
          kind: "p",
          text: "Arithmetic cannot find this error. A sense of scale can, since 155 rupiah does not buy a meal, but that check has to come from a person or from a rule that knows the currency. ReceiptOCR tells its model that three digits after a dot in rupiah are thousands. That is an instruction, not a check, so compare the size of the total with the paper.",
        },
      ],
    },
    {
      id: "other-scripts",
      heading: "Receipts in other scripts and calendars",
      toc: "Other scripts and calendars",
      blocks: [
        {
          kind: "p",
          text: "The two receipt sets behind the tests above are SROIE, in English, and CORD, in Indonesian. Both use Latin script, so those results say little about receipts printed in Devanagari, Arabic or Thai. Ask a vendor for its list of supported languages. Microsoft publishes one: its prebuilt receipt model [lists Nepali, Hindi and Marathi](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/language-support/prebuilt) among more than 100 languages for thermal receipts.",
        },
        {
          kind: "p",
          text: 'The calendar matters as much as the script. Bills in Nepal often print a Bikram Sambat (BS) date, labelled "Miti" or मिति and sometimes written in Devanagari digits, so that 2083 appears as २०८३. BS runs about 56 years and 8 months ahead of the Gregorian (AD) calendar, and no formula converts one to the other. Each BS month has 29 to 32 days, and the lengths are set by an almanac that is approved one year ahead. A converter needs a lookup table for every year.',
        },
        {
          kind: "p",
          text: "Some bills print both dates, and the two do not always agree. One of our synthetic test bills prints `Date 10/21/2026` and `Miti 09/07/2083`. The Miti is 9 Kartik 2083, which is October 26, 2026, five days after the printed AD date. A tool that takes the first date it finds stores the wrong day and reports nothing.",
        },
        {
          kind: "p",
          text: "This is the part of the problem we have worked on most, and our rules are public in [the dates document](https://github.com/bhimrazy/receipt-ocr-app/blob/main/docs/architecture/dates.md). ReceiptOCR converts Devanagari digits and month names before it reads a date. It stores one AD date and records which calendar the bill printed. When two printed dates disagree, the receipt is flagged, and on a bill in Nepali rupees the BS date wins by default. The CSV carries a `receipt_date_bs` column for these receipts. BS years after 2083 are projections in our table until the almanac is approved, so dates in those years are flagged too.",
        },
        {
          kind: "p",
          text: "We have not published an accuracy figure for Devanagari receipts. Receipts also use the Hijri calendar, the Thai Buddhist year and Japanese era years, none of which we have tested.",
        },
      ],
    },
    {
      id: "chatgpt",
      heading: "Can ChatGPT read receipts?",
      blocks: [
        {
          kind: "p",
          text: "Yes. General vision models, the kind behind chat assistants, were the strongest group in the public test above. That test called the models through their APIs with a prompt written for the job, though, so it does not tell you what a chat window will do with your photo.",
        },
        {
          kind: "p",
          text: "What a chat window lacks is everything around the model: the arithmetic checks, a flag on the receipts that fail them, a history, and an export in the same columns every time. If you use a chat assistant for a handful of receipts, ask for the line items as well as the totals, add them up yourself, and compare each total with the paper.",
        },
      ],
    },
    {
      id: "privacy",
      heading: "Privacy: where your receipt photo goes",
      toc: "Privacy",
      blocks: [
        {
          kind: "p",
          text: "A receipt records where you were, when, and what you bought. Before you upload one, work out which of three arrangements a tool uses.",
        },
        {
          kind: "p",
          text: "A cloud OCR API sends the photo to the provider's servers, and the provider's data retention terms tell you how long it stays. A web or phone app sends it to the app's servers and often onward to an AI provider; the privacy policy should name which. An on-device tool sends it nowhere, and you can confirm that by watching the browser's Network tab for an upload.",
        },
        {
          kind: "p",
          text: "ReceiptOCR is the second kind. It keeps receipt files in private storage and sends them to the AI providers named in the [privacy policy](/privacy). Your browser re-encodes most photos before upload, which removes the camera's location data; a PDF is sent as it is. Receipts stay until you delete them. ReceiptOCR and its database are hosted in the United States, though some providers may process data in other countries. Under their business terms, the AI providers do not use your receipts to train their models.",
        },
      ],
    },
    {
      id: "costs",
      heading: "How much does receipt OCR cost?",
      toc: "Costs",
      blocks: [
        {
          kind: "p",
          text: "List prices as published on December 19, 2026, for 1,000 one-page receipts, each in its own file.",
        },
        {
          kind: "figure",
          figure: "cost-bars",
          title: "List price for 1,000 receipts",
          caption:
            "The prices in the table below. The vision model is drawn as the range receipt-bench measured, token cost only.",
          alt: "Bar chart of list price for 1,000 receipts: AWS Textract $10, Google Document AI $100, Veryfi Starter $80 of usage on a plan listed at $500 a month, a vision model $0.70 to $30.60 in tokens, an open-source engine on your own computer $0.",
        },
        {
          kind: "table",
          caption: "List prices for 1,000 one-page receipts.",
          mobile: "lines",
          columns: [
            { header: "Approach" },
            { header: "List price for 1,000 receipts", numeric: true },
            { header: "Notes" },
          ],
          rows: [
            [
              "[AWS Textract](https://aws.amazon.com/textract/pricing/), Analyze Expense",
              "$10",
              "$0.01 a page, $0.008 after the first million (US West, Oregon). New AWS customers get 100 free pages a month for three months",
            ],
            [
              "[Google Document AI](https://cloud.google.com/document-ai/pricing), Expense Parser",
              "$100",
              "$0.10 for each document of up to 10 pages. If a file holds several receipts, only the first is processed",
            ],
            [
              "[Veryfi](https://www.veryfi.com/pricing/), Starter plan",
              "$80 of usage",
              "$0.08 a receipt, on a plan listed at $500 a month in credits. The free plan covers up to 100 documents a month",
            ],
            [
              "Vision model, token cost only",
              "$0.70 to $30.60",
              "From receipt-bench, November 2026. Excludes your code, retries and review time",
            ],
            [
              "Open-source OCR engine on your own computer",
              "$0",
              "Tesseract, PaddleOCR and docTR return text. You supply the hardware and write the structure step",
            ],
          ],
        },
        {
          kind: "p",
          text: "The rows are not equal products. Specialist services also sell duplicate detection, fraud signals and support, which a token price does not buy. If you want open source that returns fields, [receipt-ocr](https://github.com/bhimrazy/receipt-ocr) is an MIT-licensed project by this site's author that sends the image to a vision model and returns JSON.",
        },
        {
          kind: "p",
          text: "Then add the review time. At 30 seconds a flagged receipt, the share of receipts a tool flags can cost more than its page price.",
        },
      ],
    },
    {
      id: "how-to-choose",
      heading: "How to choose a receipt OCR tool",
      toc: "How to choose",
      blocks: [
        {
          kind: "p",
          text: "Run the 50-receipt test before you pay for anything, and ask to do it on a trial. Beyond that, a short list of questions sorts most tools:",
        },
        {
          kind: "list",
          items: [
            "Does the vendor say how it measured accuracy, and on how many receipts?",
            "Does the tool tell you which receipts to check, and why?",
            "Does it return line items, or only totals?",
            "Does it handle the scripts, currencies and calendars you use? A language list on a web page is a claim to test.",
            "Where is the photo kept, for how long, and who else receives it?",
            "What does it cost at your volume, monthly minimums included?",
          ],
        },
      ],
    },
    {
      id: "try-it",
      heading: "Try it on your own receipts",
      toc: "Try it",
      blocks: [
        {
          kind: "p",
          text: "ReceiptOCR turns a receipt photo or PDF into rows you can check and export as CSV. A receipt gets a Needs review flag when the merchant, date, currency or total is missing, when the totals do not add up, when the date is unclear or two printed dates disagree, or when it looks like a duplicate. Lines whose numbers do not add up are marked. No set of checks catches every wrong value, so compare the totals that matter with the paper.",
        },
        {
          kind: "p",
          text: "We have not published an accuracy number for ReceiptOCR, because we do not yet have a test set large enough to stand behind one. Our [scoring method](https://github.com/bhimrazy/receipt-ocr-app/tree/main/packages/bench) and synthetic test receipts are public.",
        },
        {
          kind: "p",
          text: "The free plan needs no credit card and has daily and monthly scan limits. You can [compare the plans](/pricing) first.",
        },
        { kind: "action", label: "Scan your first receipt", href: "/sign-up" },
      ],
    },
  ],
  sources: [
    {
      publisher: "receipt-bench",
      title: "README",
      url: "https://raw.githubusercontent.com/grkapoor17/receipt-bench/main/README.md",
    },
    {
      publisher: "ImageToTable.ai",
      title: "Receipt OCR Benchmark",
      url: "https://imagetotable.ai/references/receipt-ocr-benchmark-results",
    },
    {
      publisher: "Mindee",
      title: "How to perform a meaningful OCR benchmark",
      url: "https://www.mindee.com/blog/how-to-perform-a-meaningful-ocr-benchmark-a-receipt-ocr-case-study",
    },
    {
      publisher: "arXiv",
      title: "ICDAR 2019 SROIE competition paper (abstract)",
      url: "https://arxiv.org/abs/2103.10213",
    },
    { publisher: "Clova AI", title: "CORD", url: "https://github.com/clovaai/cord" },
    {
      publisher: "arXiv",
      title: "Berghaus et al., 2509.04469 (abstract)",
      url: "https://arxiv.org/abs/2509.04469",
    },
    { publisher: "Docsumo", title: "Receipt OCR", url: "https://www.docsumo.com/blog/receipt-ocr" },
    {
      publisher: "clyr.io",
      title: "What Is Receipt OCR",
      url: "https://clyr.io/blog/definitions/receipt-ocr",
    },
    {
      publisher: "POS Supply",
      title: "Archivability of thermal paper",
      url: "https://www.possupply.com/blog-archivability-of-thermal-paper",
    },
    {
      publisher: "Microsoft Learn",
      title: "Azure Document Intelligence, prebuilt language support",
      url: "https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/language-support/prebuilt",
    },
    {
      publisher: "AWS",
      title: "Textract pricing",
      url: "https://aws.amazon.com/textract/pricing/",
    },
    { publisher: "AWS", title: "Textract product page", url: "https://aws.amazon.com/textract/" },
    {
      publisher: "Google Cloud",
      title: "Document AI pricing",
      url: "https://cloud.google.com/document-ai/pricing",
    },
    { publisher: "Veryfi", title: "Pricing", url: "https://www.veryfi.com/pricing/" },
    {
      publisher: "GitHub",
      title: "bhimrazy/receipt-ocr",
      url: "https://github.com/bhimrazy/receipt-ocr",
    },
    {
      publisher: "ReceiptOCR",
      title: "Source repository: date rules, test receipts, CSV export and privacy policy",
      url: "https://github.com/bhimrazy/receipt-ocr-app",
    },
  ],
  howWeWrote: [
    "Every receipt in this guide is synthetic, and no merchant or person in it is real. Each number links to its source, last read on December 19, 2026. An AI assistant helped research and draft the text. ReceiptOCR is our product, so weigh what we say about it accordingly.",
  ],
  hubSections: ["how-it-works", "how-accurate", "costs", "how-to-choose"],
  related: ["/use-cases/expense-reports", "/use-cases/bookkeeping"],
  cta: {
    heading: "Start with one receipt",
    body: "Free to start, no card required. Upload a receipt and see what comes out.",
  },
  og: {
    headline: "What is receipt OCR?",
    accent: "How it works",
    caption: "How accurate it is, and what it costs",
  },
};

export const guidePages: GuidePage[] = [receiptOcr];
