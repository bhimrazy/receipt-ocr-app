# Research: receipt layout analysis on the device, with and without a model

2026-12-05. Questions from the owner, after a chat about PP-DocLayoutV4: how big is the model, can it run in the
browser in a minimal way, and can a model-free (statistical) method do something similar for receipts? The chat's
numbers were treated as unverified claims. Model facts below come from the Hugging Face model cards and file
listings, the PaddleOCR docs and the technical report, checked 2026-12-05. No model weights were downloaded or run.
Repo facts come from `main` at `14a0aca`.

## Verdict

- **Do not ship PP-DocLayoutV4 (or V3) to the browser.** It is 34.4M parameters and every published file is about
  130 to 138 MB (63 MB for a third-party INT8 export). That is about 70 times the 1.9 MB our on-device OCR models
  weigh today. It is trained on papers, books, reports and similar pages, its 25 classes have nothing for receipt
  parts (items, totals), and it squashes every page to 800 x 800, so a long receipt is compressed 3 to 6 times in
  height. The smaller PP-DocLayout-S (4.8 MB) and M (23.4 MB) are trained on the same kind of pages and have 23
  similar document classes.
- **Build the model-free segmenter instead.** A 317-line TypeScript prototype over the OCR line boxes we already
  have splits every recorded fixture into header, items, totals and footer. On the 23 bench fixtures it labels 645
  of 649 lines correctly (21 of 23 fixtures with every line right) and finds the right item rows, with the right
  prices, on 21 of 23. It runs in 0.05 ms a receipt and adds no download. These fixtures are the ones it was tuned
  on, so the numbers flatter it (see section 3).
- **What it is for:** a line-items guess on `/receipt-to-csv`, an "items add up to the subtotal" check, and keeping
  the merchant guess in the header. It would not change today's total, tax or date guesses: those already come
  from the right block on every fixture.

## 1. PP-DocLayoutV4 and its family

### Verified facts

| Fact            | Value                                                                                                                                                                                                                                                                                                 | Source                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| What it is      | Layout model of PaddleOCR-VL-1.8. RT-DETR with an HGNetV2 backbone. One pass gives element classes, four-corner boxes, reading order (D²RO) and page deformation (roll, shear, keystone)                                                                                                              | https://huggingface.co/PaddlePaddle/PP-DocLayoutV4                                                               |
| Parameters      | 34,397,848, all F32 (the safetensors header count the Hub reports)                                                                                                                                                                                                                                    | https://huggingface.co/api/models/PaddlePaddle/PP-DocLayoutV4_safetensors                                        |
| Files           | Paddle `inference.pdiparams` 135,557,882 bytes plus `inference.json` 1,277,796; `model.safetensors` 137,713,624; official `inference.onnx` 136,864,450                                                                                                                                                | Hub file listings for `PP-DocLayoutV4`, `PP-DocLayoutV4_safetensors`, `PP-DocLayoutV4_onnx`                      |
| Licence         | Apache-2.0 in the card metadata of all three repos. The card's licence badge links `./LICENSE`, but no LICENSE file is in the repos. The PaddleOCR repository is Apache-2.0                                                                                                                           | https://huggingface.co/PaddlePaddle/PP-DocLayoutV4 , https://github.com/PaddlePaddle/PaddleOCR/blob/main/LICENSE |
| Input           | Fixed 800 x 800, `keep_ratio: false`, pixels scaled to [0, 1]                                                                                                                                                                                                                                         | `inference.yml` and `preprocessor_config.json` in the repos                                                      |
| Classes (25)    | abstract, algorithm, aside_text, chart, content, display_formula, doc_title, figure_title, footer, footer_image, footnote, formula_number, header, header_image, image, inline_formula, number, paragraph_title, reference, reference_content, seal, table, text, vertical_text, vision_footnote      | `inference.yml` `label_list`                                                                                     |
| Training domain | The report says phase 1 starts from PP-DocLayout_plus-L and phase 2 trains the deformation head on synthetically warped pages. It does not list the layout training data. Receipts, invoices and bills do not appear in the report; the nearest is one photographed registration form in the appendix | https://arxiv.org/abs/2612.04209 , https://arxiv.org/html/2612.04209v1                                           |
| Parent's domain | PP-DocLayout_plus-L: "Chinese and English papers, PPT, multi-layout magazines, contracts, books, exams, ancient books and research reports"                                                                                                                                                           | https://huggingface.co/PaddlePaddle/PP-DocLayout_plus-L                                                          |
| Speed           | Only "about 52%" less layout time than V3 on the same A100. No CPU or browser numbers                                                                                                                                                                                                                 | https://huggingface.co/PaddlePaddle/PP-DocLayoutV4                                                               |

What the chat got right and wrong: 34.4M parameters and 138 MB FP32 are right. Its INT8 "35 MB" is arithmetic, not
a file; the only INT8 export (third party, below) is 63 MB, because only the convolutions are quantized. The
"third-party ONNX export of about 153 MB" on PyPI was not checked; an official ONNX export exists on the Hub.

### Variants and exports

Sizes are the published file sizes. Parameter counts are from safetensors headers where one exists; otherwise
"about" means file bytes / 4 (all files are FP32). CPU times are PaddleOCR's, on an Intel Xeon Gold 6271C with 8
threads, FP32, without pre- and post-processing. mAP is on PaddleOCR's own document-page sets, not receipts.

| Model                                 | Architecture   | Parameters | Files                                                                        | Input     | Classes                  | mAP@0.5       | CPU ms | Domain                                                   |
| ------------------------------------- | -------------- | ---------- | ---------------------------------------------------------------------------- | --------- | ------------------------ | ------------- | ------ | -------------------------------------------------------- |
| PP-DocLayoutV4                        | RT-DETR        | 34,397,848 | Paddle 135.6 MB, safetensors 137.7 MB, ONNX 136.9 MB                         | 800 x 800 | 25                       | n/a           | n/a    | not stated (from plus-L)                                 |
| PP-DocLayoutV4 INT8 (3rd party)       | same           | same       | 63.3 MB ONNX (convolutions INT8, attention and decoder FP32)                 | 800 x 800 | 25                       | n/a           | n/a    | calibrated on 24 academic pages                          |
| PP-DocLayoutV3                        | RT-DETR + mask | 33,288,957 | Paddle 130.8 MB, safetensors 133.3 MB, ONNX 130.5 MB; 3rd-party FP16 74.3 MB | 800 x 800 | 25                       | n/a           | n/a    | papers, documents, photographed pages                    |
| PP-DocLayout_plus-L                   | RT-DETR-L      | 32,914,632 | Paddle 129.3 MB, safetensors 131.8 MB, ONNX 129.7 MB                         | 800 x 800 | 20                       | 83.2          | 634.62 | papers, PPT, magazines, contracts, books, exams, reports |
| PP-DocLayout-L                        | RT-DETR-L      | about 32M  | Paddle 129.0 MB                                                              | 640 x 640 | 23                       | 90.4          | 503.01 | papers, magazines, contracts, books, exams, reports      |
| PP-DocLayout-M                        | PicoDet-L      | about 5.8M | Paddle 23.4 MB                                                               | 640 x 640 | 23                       | 75.2          | 43.39  | same                                                     |
| PP-DocLayout-S                        | PicoDet-S      | about 1.2M | Paddle 4.8 MB; 3rd-party ONNX 4.9 MB (NMS in the graph)                      | 480 x 480 | 23                       | 70.9          | 18.53  | same                                                     |
| OCRia LayoutNet (size reference only) | n/a            | 4.27M      | adds 17 MB to OCRia-nano-1 in the browser                                    | n/a       | tables                   | n/a           | n/a    | licence bars competing services                          |
| Model-free segmenter (this note)      | rules          | 0          | 13 KB of TypeScript (317 lines), no download                                 | OCR lines | 4 regions plus item rows | see section 3 | 0.05   | receipts                                                 |

Sources: https://huggingface.co/PaddlePaddle/PP-DocLayout-S , https://huggingface.co/PaddlePaddle/PP-DocLayout-M ,
https://huggingface.co/PaddlePaddle/PP-DocLayout-L , https://huggingface.co/PaddlePaddle/PP-DocLayout_plus-L ,
https://huggingface.co/PaddlePaddle/PP-DocLayout_plus-L_onnx , https://huggingface.co/PaddlePaddle/PP-DocLayoutV3 ,
https://huggingface.co/PaddlePaddle/PP-DocLayoutV3_onnx ,
https://www.paddleocr.ai/latest/en/version3.x/module_usage/layout_detection.html ,
https://huggingface.co/stefanj0/PP-DocLayoutV4-int8-onnx , https://huggingface.co/stefanj0/PP-DocLayout-S-ONNX ,
https://huggingface.co/chenmohan/web-sdk-pp-doclayoutv3 , and the OCRia row from
[the tiny OCR models note](2026-12-04-tiny-ocr-models-playground.md). Input sizes and class counts are from each
repo's `inference.yml`.

The PP-DocLayout-S and M class lists are the same 23 document classes (paragraph_title, text, table, header,
footer, seal and so on). None of the family has a class for an item row, a price or a totals block. On a receipt the
best it could say is "text", "table", "header", "footer" or "seal".

### Can it run in the browser?

Checked without weights. `inference.json` is the Paddle graph alone (1.28 MB, no weights). Its 3,114 entries hold 58
op types. The ones that matter for onnxruntime-web, with their ONNX counterparts, against the WebGPU operator table
of the version we pin (`onnxruntime-web` 1.31.1,
https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/docs/webgpu-operators.md):

| Paddle op (count)                 | ONNX op               | WebGPU in 1.31.1    |
| --------------------------------- | --------------------- | ------------------- |
| `grid_sample` (18)                | GridSample            | yes, opset 16 to 19 |
| `einsum` (2)                      | Einsum                | yes                 |
| `gather_nd` (3)                   | GatherND              | yes                 |
| `topk` (2)                        | TopK                  | not listed          |
| `remainder` (2)                   | Mod                   | not listed          |
| `eye` (2)                         | EyeLike or a constant | not listed          |
| `arange`, `linspace` (2 each)     | Range                 | yes                 |
| conv, matmul, layer_norm, softmax | the usual             | yes                 |
| PP-DocLayout-S `multiclass_nms3`  | NonMaxSuppression     | not listed          |

- WASM: these are all standard ONNX ops with CPU kernels, which is what the WASM build runs. Nothing custom is in
  the graph. A third party publishes a PP-DocLayoutV3 build for onnxruntime-web and lists WASM and WebGPU as
  validated (`chenmohan/web-sdk-pp-doclayoutv3`, FP16 74.3 MB, a claim, not checked).
- WebGPU: TopK, Mod and EyeLike are not in the WebGPU table, so ORT would run those nodes on the CPU and copy
  tensors between them. The third-party FP32 card also warns against FP16 on GPU providers, because the query
  selection is a TopK over near-tied scores that FP16 reorders.
- Not verified: the op list of the official ONNX file itself (its graph is inside the 137 MB file with the weights,
  so checking it means downloading the weights), the opset it was exported at, and any timing. Our worker runs one
  WASM thread; PaddleOCR's own CPU number for the similar plus-L is 635 ms on 8 server threads, so a phone would be
  in seconds, not milliseconds. That is an expectation, not a measurement.
- The reading-order decode (a graph over two 300 x 300 matrices, cycle removal, topological sort) is not in the
  graph; it would be a TypeScript port.

### Why it does not fit receipts anyway

- **Size.** 137 MB FP32 or 63 MB INT8 against a measured first visit of about 4.9 MB today
  ([`docs/architecture/ocr-local.md`](../architecture/ocr-local.md)). The signed-out page must work on a phone.
- **Aspect ratio.** Every page is resized to 800 x 800 without keeping the ratio. A 1:4 receipt is squashed four
  times in height, so its 20-pixel text rows become about 5 pixels. The third-party card adds that letterboxing is
  out of distribution.
- **Domain and classes.** Trained on document pages; no receipt classes. The deformation head is the most useful
  part for us (photographed pages), and our capture step already finds the receipt quad and flattens it with
  `packages/vision`.
- **What we need is finer than its output.** It finds regions; we need rows, a price column and a totals block,
  which follow from the OCR boxes we already have.

## 2. The model-free segmenter (prototype)

Input: the OCR lines `packages/ocr-local` already returns (`text`, `conf`, four-corner `box`), the same input
`apps/web/lib/receipt-to-csv/guess.ts` takes. The prototype is scratch code, not committed; it imports
`amountsIn` from `apps/web/lib/receipt-to-csv/amount.ts`. Steps:

1. **Level.** Median angle of the top edges of wide lines (width at least 3 times height); rotate all boxes by it.
2. **Price column.** Take every line whose text ends in an amount (ids of 7 or more bare digits are not amounts).
   Cluster their right edges (gap over 1.5 line heights) and seed from the right-most cluster holding at least 40%
   as many lines as the biggest, so a quantity or unit-price column does not win. Fit right edge against y by least
   squares (a photo's keystone makes the column lean), refit on inliers within 1.5 line heights.
3. **Rows.** Cluster the other lines by centre y, within 0.4 of the row pitch (OCR boxes are padded, so box height
   overstates the pitch; on one CORD photo boxes are 40 px tall at a 27 px pitch). Then give each price line to the
   nearest row without a price, within 0.6 of the pitch, else a row of its own.
4. **Items start:** the first price row that is not a header field (colon, No., Date, PAN, Table, KOT) or a totals
   label; moved up over quantity rows (`1X`, `@8000`) and a product whose total wrapped (`2 x Rs 8,750.00 = Rs`).
5. **Totals start:** the first later row with a totals label (subtotal, total, tax, VAT, service, tip, rounding,
   suma, ukupno, "3 items" and a few more), or whose amount equals the running sum of item prices (an unlabelled
   subtotal, as on the Hong Kong bill whose Chinese labels our Latin OCR cannot read). Discount words do not open
   the totals block; a line discount sits among the items.
6. **Footer start:** after the final total (the last total label with an amount on or next to its row, else the
   largest amount), the first row with no amount, no payment word and no totals label.
7. **Item rows:** one item per price row in the items block. A negative amount folds into the item above (Polish
   `Rabat`, CORD `AMOUNT -3,200`), and a bare amount that restates the net price is skipped. A row with no price
   is an item with no price.

### Hand labels

Made by reading each fixture image and its recorded OCR lines, as three cuts on a line's centre y (header, items,
totals, footer). Conventions: column headings and bill fields are header; quantity, unit-price and line-discount rows
are items; item counts ("3.00xITEMs", "TOTAL ITEMS") are totals; payment and change rows directly under the total
are totals; register ids, card-slip text and thanks are footer. CORD images start at the first item (the dataset
removed store details), so they have no header or footer. All 23 are synthetic renders or public, licensed photos
(`packages/bench/fixtures`, `packages/bench/fixtures-real`). Item truth is each fixture's `items` list.

## 3. Results

Lines: the recorded SumoOCR tiny output in `packages/bench/ocr-lines/` (14 synthetic, 9 real). Item scoring follows
the OCR benchmark: an item matches on the same line total, and "name + price" also needs name similarity of 0.7 or
more (an unprinted price counts as 0 there).

| Set                                           | Fixtures, every line right | At most one line wrong | Lines right        | Item price F1      | Item name + price F1 |
| --------------------------------------------- | -------------------------- | ---------------------- | ------------------ | ------------------ | -------------------- |
| First version, before any tuning              | 17 of 23                   | 20 of 23               | 634 of 649 (97.7%) | 0.936              | 0.858                |
| Final version, 23 fixtures                    | 21 of 23                   | 22 of 23               | 645 of 649 (99.4%) | 0.961 (136 of 140) | 0.926 (131 of 140)   |
| Final, synthetic rotated -5, -3, 3, 5 degrees | 56 of 56                   | 56 of 56               | 1,336 of 1,336     | 1.000              | 1.000                |

Per region on the 23 (final): header precision and recall 1.000; items 1.000 and 1.000; totals precision 1.000,
recall 0.977; footer precision 0.917, recall 1.000.

Item lists: on 21 of 23 fixtures the segmenter finds exactly the true item rows with the true prices. All 14
synthetic fixtures, Biedronka (with its `Rabat` folded into the right item), the Hong Kong bill (prices only: our OCR
reads no Chinese), Maslina, and CORD 000000, 000003, 000033 and 000750 (CORD's free items have no printed price).

The 4 wrong lines and 2 wrong item lists:

- Maslina: `GOTOVINSKO` (Croatian, "cash") under the total went to the footer. The payment list has no Croatian.
- Yin Yang (dim photo): the OCR lost the grand total's amount and read the VAT amount as `B509`, so the last three
  totals rows went to the footer. Its one item has the right row but the OCR read `595.00` as `69500`.
- CORD 000036: `HAEMUL / DENJANG / JJIGAE` is one item name wrapped over three rows, and the last name wraps to `N`.
  The prototype makes 3 extra items with no price. Telling a wrapped name from an item with no price needs a rule
  (for example: the row above has a price and this one starts at the same x with no quantity) that we have no
  second fixture to test.

**How much to trust this.** The first version scored 17 of 23. Three rounds of fixes were made while looking at
these same fixtures (picking the right-most price column, attaching prices to the nearest row, the restated net
price after a discount, wrapped products, a split `Grand` label). The rotated set only re-tests geometry. There is
no holdout. Before shipping, label 20 or more fresh receipts (the owner's private set, or new CORD and Commons
images) and score them untouched.

Speed: 0.048 ms a receipt in Bun 1.4.5 on the owner's Mac (23 receipts, 649 lines, 200 rounds after a warm-up).
A phone is slower, but the cost is far below the OCR it follows.

### Would it help the field guess?

Measured by running `guessFields` beside the segmenter on the 23 fixtures:

- Totals and tax already come from the totals block every time (20 of 20 totals, 18 of 18 taxes). Dates come from
  the header (13 of 13). Segments would not change these.
- Merchant: 17 of 20 merchant guesses come from the header and 3 from item rows, all three on CORD images whose
  store details were removed (the truth is "no merchant", so the bench does not score them). "A merchant must come
  from the header" would turn those 3 guesses into empty boxes.
- Arithmetic check: on 22 of 23 fixtures the item prices add up to an amount printed in the totals block, and on
  19 of 21 the sum equals the true subtotal (CORD 000750 adds up to its printed "TOTAL ITEMS" before a promo; Yin
  Yang is the OCR misread). That is the arithmetic check listed first in
  [the research README](README.md#ideas-both-blogs-agree-on), and it can raise or lower the total's confidence.
- Line items: a new field on `/receipt-to-csv`, which today has none. On these fixtures 21 of 23 item lists are
  exactly right; item names are as good as the OCR (Chinese not read; `0ZUJSKO LIHUN` for `Ozujsko limun`).

## 4. What it would take to ship

1. **`packages/vision`: `segmentReceipt(lines)`.** The geometry (levelling, price column fit, rows, block cuts) is
   pure maths and belongs beside the quad and quality code. It needs an `amount` callback, because amount parsing
   lives in `apps/web/lib/receipt-to-csv/amount.ts`; or move `amount.ts` into a shared package first. Unit tests
   per rule, plus the fixture scoring as a bench (`packages/bench/layout.ts`) with the hand labels committed beside
   `ocr-lines/`. Size S.
2. **`guess.ts` uses the blocks.** Merchant only from the header; total and tax confidence raised when the items
   add up to the subtotal and lowered when they don't. Re-run `bun packages/bench/guess.ts`; nothing may go from
   value to wrong. Size S.
3. **Line-items guess on `/receipt-to-csv`.** Item rows with name, quantity when printed (`2 x 9.00`), and line
   total; rows without a price shown as needing a check; one CSV row per item. Needs a design critique (the
   page's table and the CSV shape) and item scoring in the guess bench. Size M.
4. Architecture docs: [`vision.md`](../architecture/vision.md) and
   [the receipt-to-csv flow](../architecture/flows/receipt-to-csv.md), in the same PR as step 1.

No model download, no dependency, nothing on the server.

## 5. What stays open

- A holdout: 20 or more fresh labelled receipts, including multi-column item tables, two-line items, and receipts
  where the price sits left of a tax letter or a currency column.
- Wrapped item names versus items with no price (CORD 000036).
- Payment words beyond English and Indonesian, and labels in scripts our OCR cannot read (the running-sum rule
  covered the Hong Kong bill, but a receipt without a printed subtotal has no anchor then).
- Curled paper: line boxes on one CORD photo lean 1.5 degrees on the left and 0 on the right. Nearest-row matching
  coped here; a per-row angle may be needed on worse photos.
- PP-DocLayoutV4 accuracy on receipts was not measured. If it is ever wanted, the first step is a run of the official
  ONNX on our bench images on a desktop, which means downloading the 137 MB weights; that needs the owner's go.
