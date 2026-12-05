# @receipt-ocr/vision

Pure image code for capture: quad geometry, the perspective warp, the receipt-edge detector and the photo check; and
pure receipt maths over OCR lines: amount parsing and the receipt layout segmenter (`segmentReceipt`). No DOM and no
Node APIs, so it runs in a browser, a worker, Node and Bun.

Architecture and invariants: [docs/architecture/vision.md](../../docs/architecture/vision.md).
