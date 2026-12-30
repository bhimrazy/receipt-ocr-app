import sharp, { type Sharp } from "sharp";
import { describe, expect, it } from "vitest";
import { imageSize } from "../../ai/src/image-size";
import type { Quad } from "@receipt-ocr/vision";
import { expandQuad, imageTokens, parsePrep, prepare, prepLabel, scaleFor } from "../prep";

const image = async (width: number, height: number, format: "png" | "webp" = "png") =>
  new Uint8Array(
    await sharp({ create: { width, height, channels: 3, background: "#ccc" } })
      [format]()
      .toBuffer(),
  );

const sizeOf = async (data: Uint8Array) => {
  const { width, height, format } = await sharp(data).metadata();
  return { width, height, format };
};

describe("parsePrep", () => {
  it("reads every mode and round-trips its label", () => {
    for (const spec of ["none", "app", "long:1568", "short:1000", "short:1000/2576"]) {
      expect(prepLabel(parsePrep(spec))).toBe(spec);
    }
  });

  it("rejects unknown modes and silly sizes", () => {
    expect(() => parsePrep("tiny")).toThrow(/unknown --prep/);
    expect(() => parsePrep("long:abc")).toThrow(/whole number/);
    expect(() => parsePrep("long:20")).toThrow(/whole number/);
  });

  it("composes image steps before the sizing, in a fixed order", () => {
    for (const spec of ["crop-hand+app", "crop-detect+enhance+long:1568", "enhance-strong+app"]) {
      expect(prepLabel(parsePrep(spec))).toBe(spec);
    }
    expect(parsePrep("crop-detect+enhance+app")).toEqual({
      kind: "app",
      crop: "detect",
      enhance: "mild",
    });
    // A step alone keeps the full size.
    expect(parsePrep("enhance")).toEqual({ kind: "none", enhance: "mild" });
    expect(parsePrep("crop-hand+upright+enhance+long:1200")).toEqual({
      kind: "long",
      px: 1200,
      crop: "hand",
      upright: true,
      enhance: "mild",
    });
    expect(() => parsePrep("enhance+upright+app")).toThrow(/unknown --prep/);
    expect(() => parsePrep("enhance+crop-hand+app")).toThrow(/unknown --prep/);
    expect(() => parsePrep("crop-hand+crop-detect+app")).toThrow(/unknown --prep/);
    expect(() => parsePrep("app+enhance")).toThrow(/unknown --prep/);
  });
});

describe("scaleFor", () => {
  it("caps the long edge, and never upscales", () => {
    expect(scaleFor(parsePrep("long:1000"), 4000, 1000)).toBe(0.25);
    expect(scaleFor(parsePrep("long:4000"), 1000, 500)).toBe(1);
  });

  it("brings the short edge down to px, within the long-edge cap", () => {
    // A tall 1:6 receipt: 1200 x 7200. short:1000 keeps it readable at 1000 x 6000.
    expect(scaleFor(parsePrep("short:1000"), 1200, 7200)).toBeCloseTo(1000 / 1200);
    // With a 2576 long-edge cap, the long edge wins.
    expect(scaleFor(parsePrep("short:1000/2576"), 1200, 7200)).toBeCloseTo(2576 / 7200);
    // Never upscaled: a short edge already under px stays as it is.
    expect(scaleFor(parsePrep("short:2000"), 1200, 3000)).toBe(1);
  });
});

describe("prepare", () => {
  it("sends the file untouched for none, with its size", async () => {
    const data = await image(300, 200, "webp");
    const out = await prepare(data, "image/webp", parsePrep("none"));
    expect(out.data).toBe(data);
    expect(out).toMatchObject({ mediaType: "image/webp", width: 300, height: 200, applied: true });
  });

  it("resizes and re-encodes as JPEG for long:", async () => {
    const out = await prepare(await image(2000, 1000), "image/png", parsePrep("long:1000"));
    expect(out).toMatchObject({ mediaType: "image/jpeg", width: 1000, height: 500 });
    expect(await sizeOf(out.data)).toEqual({ width: 1000, height: 500, format: "jpeg" });
  });

  it("applies the app's Standard size for app", async () => {
    // 4000 x 3000 = 12 MP; Standard's 2 MP budget gives 1633 x 1225.
    const out = await prepare(await image(4000, 3000), "image/png", parsePrep("app"));
    expect(out).toMatchObject({ mediaType: "image/jpeg", width: 1633, height: 1225 });
    expect(await sizeOf(out.data)).toMatchObject({ width: 1633, height: 1225, format: "jpeg" });
  });

  it("sends a PDF as is under every mode, marking the mode as not applied", async () => {
    const pdf = new TextEncoder().encode("%PDF-1.7");
    const out = await prepare(pdf, "application/pdf", parsePrep("long:1000"));
    expect(out).toEqual({
      data: pdf,
      mediaType: "application/pdf",
      width: null,
      height: null,
      applied: false,
      steps: {},
    });
  });
});

describe("imageTokens", () => {
  it("counts Groq images at its documented flat 2048 tokens", () => {
    expect(imageTokens("groq", 1000, 1000)).toBe(2048);
  });

  it("counts OpenAI images as 32 px patches within a 2048 px side and 2,500 patches", () => {
    expect(imageTokens("openai", 1024, 1024)).toBe(1024);
    expect(imageTokens("openai", 4000, 3000)).toBeLessThanOrEqual(2500);
    expect(imageTokens("openai", 4000, 3000)).toBeGreaterThan(2000);
  });

  it("matches the Claude high-resolution examples in the vision docs", () => {
    expect(imageTokens("anthropic", 1000, 1000)).toBe(1296);
    expect(imageTokens("anthropic", 1920, 1080)).toBe(2691);
    // 3840 x 2160 is scaled down to the 4784-token cap.
    expect(imageTokens("anthropic", 3840, 2160)).toBeLessThanOrEqual(4784);
    expect(imageTokens("anthropic", 3840, 2160)).toBeGreaterThan(4600);
  });

  it("is Gemini's fixed per-image budget, and unknown for a PDF on Claude", () => {
    expect(imageTokens("google", 4000, 3000)).toBe(1120);
    expect(imageTokens("anthropic", null, null)).toBeNull();
  });
});

describe("packages/ai imageSize against real encodes", () => {
  it.each([
    ["png", (s: Sharp) => s.png()],
    ["jpeg", (s: Sharp) => s.jpeg()],
    ["progressive jpeg", (s: Sharp) => s.jpeg({ progressive: true })],
    ["lossy webp", (s: Sharp) => s.webp()],
    ["lossless webp", (s: Sharp) => s.webp({ lossless: true })],
    ["gif", (s: Sharp) => s.gif()],
  ])("reads %s", async (_, encode) => {
    const source = sharp({ create: { width: 321, height: 123, channels: 3, background: "#888" } });
    const data = new Uint8Array(await encode(source).toBuffer());
    expect(imageSize(data)).toEqual({ width: 321, height: 123 });
  });
});

/** An 800 x 600 dark table with a 400 x 400 white sheet at (200, 100) and a black mark at its top left. */
const scene = async () =>
  new Uint8Array(
    await sharp({ create: { width: 800, height: 600, channels: 3, background: "#303030" } })
      .composite([
        {
          input: { create: { width: 400, height: 400, channels: 3, background: "#ffffff" } },
          left: 200,
          top: 100,
        },
        {
          input: { create: { width: 40, height: 40, channels: 3, background: "#000000" } },
          left: 220,
          top: 120,
        },
      ])
      .png()
      .toBuffer(),
  );

const SHEET = {
  tl: { x: 200 / 800, y: 100 / 600 },
  tr: { x: 600 / 800, y: 100 / 600 },
  br: { x: 600 / 800, y: 500 / 600 },
  bl: { x: 200 / 800, y: 500 / 600 },
};

const lumaAt = async (data: Uint8Array, x: number, y: number) => {
  const { data: px, info } = await sharp(data)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return px[y * info.width + x]!;
};

describe("expandQuad", () => {
  it("moves every side out by d, whichever way the corners wind", () => {
    const square: Quad = [
      { x: 10, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 20 },
      { x: 10, y: 20 },
    ];
    expect(expandQuad(square, 2)).toEqual([
      { x: 8, y: 8 },
      { x: 22, y: 8 },
      { x: 22, y: 22 },
      { x: 8, y: 22 },
    ]);
    const reversed = [...square].reverse() as Quad;
    expect(expandQuad(reversed, 2)[0]).toEqual({ x: 8, y: 22 });
  });
});

describe("prepare with image steps", () => {
  it("crop-hand straightens to the corners with a small margin and records it", async () => {
    const out = await prepare(await scene(), "image/png", parsePrep("crop-hand+none"), {
      corners: SHEET,
    });
    // 400 px sides, each pushed out by 0.5% of the 800 px long edge.
    expect(out).toMatchObject({ width: 408, height: 408, mediaType: "image/jpeg" });
    expect(out.steps).toEqual({ crop: { by: "hand", applied: true } });
    expect(await lumaAt(out.data, 44, 44)).toBeLessThan(60); // the mark, now at the top left
    expect(await lumaAt(out.data, 300, 300)).toBeGreaterThan(230); // paper
    expect(await lumaAt(out.data, 1, 200)).toBeLessThan(100); // the margin shows the table
  });

  it("crop-hand without corners sends the photo uncropped and says so", async () => {
    const data = await scene();
    const out = await prepare(data, "image/png", parsePrep("crop-hand+none"));
    expect(out.data).toBe(data);
    expect(out).toMatchObject({ width: 800, height: 600, steps: { crop: { applied: false } } });
  });

  it("upright turns the photo by the labelled quarter turn, and is a no-op after crop-hand", async () => {
    const turned = await prepare(await scene(), "image/png", parsePrep("upright+none"), {
      rotation: 90,
    });
    expect(turned).toMatchObject({ width: 600, height: 800 });
    expect(turned.steps.upright).toEqual({ by: "label", degrees: 90 });
    // Turned clockwise, the mark at the sheet's top left now sits at its top right.
    expect(await lumaAt(turned.data, 600 - 140, 240)).toBeLessThan(60);

    const unlabelled = await prepare(await scene(), "image/png", parsePrep("upright+app"));
    expect(unlabelled.steps.upright).toEqual({ by: "label", degrees: null });

    const cropped = await prepare(await scene(), "image/png", parsePrep("crop-hand+upright+none"), {
      corners: SHEET,
      rotation: 90,
    });
    expect(cropped.steps.upright).toEqual({ by: "corners" });
    expect(cropped).toMatchObject({ width: 408, height: 408 });
  });

  it("crop-detect crops to the app's detected outline, then sizes as asked", async () => {
    const out = await prepare(await scene(), "image/png", parsePrep("crop-detect+long:300"));
    expect(out.steps.crop).toMatchObject({ by: "detect", applied: true });
    expect(["apply", "suggest"]).toContain(out.steps.crop?.detection?.level);
    expect(out.width).toBe(300);
    expect(Math.abs(out.height! - 300)).toBeLessThan(15);
  });

  it("crop-detect leaves a photo with no outline whole and records the level", async () => {
    const out = await prepare(await image(800, 600), "image/png", parsePrep("crop-detect+app"));
    expect(out.steps.crop).toMatchObject({
      by: "detect",
      applied: false,
      detection: { level: "none" },
    });
    expect(out).toMatchObject({ width: 800, height: 600 });
  });

  it("enhance sends greyscale with faded print pulled apart from the paper", async () => {
    // Faded print: 4 px strokes of 205 every 8 px on 225 paper, with sensor noise. CLAHE's clip
    // limit leaves a noiseless two-tone image almost as it is, so the noise matters.
    const size = 400;
    const raw = new Uint8Array(size * size * 3);
    let seed = 1;
    for (let i = 0; i < size * size; i++) {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      raw.fill(((i % size) % 8 < 4 ? 205 : 225) + (seed % 17) - 8, i * 3, i * 3 + 3);
    }
    const faded = new Uint8Array(
      await sharp(raw, { raw: { width: size, height: size, channels: 3 } })
        .png()
        .toBuffer(),
    );
    for (const spec of ["enhance+none", "enhance-strong+none"]) {
      const out = await prepare(faded, "image/png", parsePrep(spec));
      expect(out.steps.enhance).toBe(spec === "enhance+none" ? "mild" : "strong");
      expect((await sharp(out.data).metadata()).channels).toBe(1);
      const gap = (await lumaAt(out.data, 205, 200)) - (await lumaAt(out.data, 201, 200));
      expect(gap).toBeGreaterThan(30);
    }
  });
});
