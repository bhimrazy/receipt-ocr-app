// Writes synthetic receipt pages with Devanagari lines, for `upright.ts`: one all in Devanagari and
// one mixing Devanagari headings with Latin items and amounts, as Nepali receipts do. Rendered by
// sharp's SVG text, so it needs a Devanagari system font (macOS has Kohinoor Devanagari).
//   bun packages/ocr-local/bench/upright-pages.ts <out dir>
import path from "node:path";
import sharp from "sharp";

const out = process.argv[2];
if (!out) throw new Error("usage: upright-pages.ts <out dir>");

const FONT = "Kohinoor Devanagari, Devanagari Sangam MN, Noto Sans Devanagari, sans-serif";

const pages: Record<string, string[]> = {
  "devanagari-only": [
    "शुभ लाभ किराना पसल",
    "न्यू रोड, काठमाडौं",
    "बिल नं: १२३४      मिति: २०८३/०८/२५",
    "चामल ५ केजी          ७५०.००",
    "मसुरो दाल २ केजी      ३६०.००",
    "तोरीको तेल १ लिटर     २९०.००",
    "चिनी २ केजी           २२०.००",
    "जम्मा                 १६२०.००",
    "मू.अ.कर १३%           २१०.६०",
    "कुल जम्मा             १८३०.६०",
    "धन्यवाद, फेरि आउनुहोस्",
  ],
  mixed: [
    "शुभ लाभ किराना पसल",
    "New Road, Kathmandu",
    "PAN: 600000001   बिल नं: 1234",
    "मिति: २०८३/०८/२५   Date: 2026-12-10",
    "Rice 5kg              Rs 750.00",
    "Lentils 2kg           Rs 360.00",
    "Mustard Oil 1L        Rs 290.00",
    "Sugar 2kg             Rs 220.00",
    "जम्मा                 Rs 1,620.00",
    "VAT 13%               Rs 210.60",
    "Grand Total           Rs 1,830.60",
    "धन्यवाद, फेरि आउनुहोस्",
  ],
};

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

for (const [name, lines] of Object.entries(pages)) {
  const width = 520;
  const lineHeight = 34;
  const height = 40 + lines.length * lineHeight;
  const text = lines
    .map(
      (line, i) =>
        `<text x="24" y="${48 + i * lineHeight}" xml:space="preserve">${escape(line)}</text>`,
    )
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
<rect width="100%" height="100%" fill="#fff"/>
<g font-family="${FONT}" font-size="20" fill="#111">${text}</g></svg>`;
  await sharp(Buffer.from(svg))
    .png()
    .toFile(path.join(out, `${name}.png`));
}
