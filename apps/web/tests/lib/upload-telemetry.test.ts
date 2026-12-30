import { describe, expect, it } from "vitest";
import { imageFields, readUploadInfo, setUploadInfo } from "@/lib/upload-telemetry";

describe("upload encoding telemetry", () => {
  it("round-trips what the browser recorded", () => {
    const form = new FormData();
    setUploadInfo(form, {
      size: "recommended",
      filter: "grey",
      width: 1000,
      height: 2163,
      quality: 0.72,
      attempts: 2,
      rescued: false,
    });
    expect(readUploadInfo(form)).toEqual({
      size_choice: "recommended",
      encode: { quality: 0.72, attempts: 2, filter: "grey", rescued: false },
    });
  });

  it("accepts every size id, Compact's included", () => {
    for (const size of ["compact", "smaller", "recommended", "larger"]) {
      const form = new FormData();
      form.set("size_choice", size);
      expect(readUploadInfo(form)).toEqual({ size_choice: size });
    }
  });

  it("drops values outside our own vocabulary", () => {
    const form = new FormData();
    form.set("size_choice", "huge");
    form.set("encode_quality", "0.99");
    form.set("encode_attempts", "1e9");
    form.set("encode_filter", "jane@example.com");
    form.set("encode_rescued", "yes");
    expect(readUploadInfo(form)).toEqual({});
  });

  it("sends nothing for a file the app didn't encode", () => {
    const form = new FormData();
    setUploadInfo(form, undefined);
    expect([...form.keys()]).toEqual([]);
  });
});

describe("crop telemetry", () => {
  const encoded = { width: 1, height: 1, quality: 0.8, attempts: 1, rescued: false };
  const full = {
    crop_outcome: "kept",
    crop_level: "apply",
    crop_seen: "1",
    crop_source: "camera",
  };
  const formWith = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return form;
  };

  it("round-trips the crop outcome, level, whether it was seen and the source", () => {
    const form = new FormData();
    setUploadInfo(form, {
      ...encoded,
      crop: {
        outcome: "adjusted",
        level: "apply",
        seen: true,
        start: "outline",
        source: "library",
      },
    });
    expect(readUploadInfo(form).crop).toEqual({
      outcome: "adjusted",
      level: "apply",
      seen: true,
      start: "outline",
      source: "library",
    });
  });

  it("accepts every outcome, level and source we send, and a photo nobody opened", () => {
    for (const outcome of ["kept", "adjusted", "full_image", "manual", "none"]) {
      expect(readUploadInfo(formWith({ ...full, crop_outcome: outcome })).crop?.outcome).toBe(
        outcome,
      );
    }
    for (const source of ["camera", "camera_app", "library"]) {
      expect(readUploadInfo(formWith({ ...full, crop_source: source })).crop?.source).toBe(source);
    }
    expect(readUploadInfo(formWith({ ...full, crop_seen: "0" })).crop?.seen).toBe(false);
  });

  it("keeps the crop without a source, and drops a source outside the list", () => {
    const noSource: Record<string, string> = { ...full };
    delete noSource.crop_source;
    expect(readUploadInfo(formWith(noSource)).crop).toEqual({
      outcome: "kept",
      level: "apply",
      seen: true,
    });
    expect(readUploadInfo(formWith({ ...full, crop_source: "jane@example.com" })).crop).toEqual({
      outcome: "kept",
      level: "apply",
      seen: true,
    });
  });

  it("drops the whole crop when a value is outside the enumerations", () => {
    expect(
      readUploadInfo(formWith({ ...full, crop_level: "0.1,0.2;0.9,0.9" })).crop,
    ).toBeUndefined();
    expect(
      readUploadInfo(formWith({ ...full, crop_outcome: "jane@example.com" })).crop,
    ).toBeUndefined();
    expect(readUploadInfo(formWith({ ...full, crop_seen: "yes" })).crop).toBeUndefined();
  });

  it("carries which detector set the level, and drops one outside the list", () => {
    const form = new FormData();
    setUploadInfo(form, {
      ...encoded,
      crop: { outcome: "kept", level: "apply", seen: false, start: "outline", detector: "model" },
    });
    expect(readUploadInfo(form).crop?.detector).toBe("model");
    expect(readUploadInfo(formWith({ ...full, crop_detector: "classical" })).crop?.detector).toBe(
      "classical",
    );
    const odd = readUploadInfo(formWith({ ...full, crop_detector: "0.2,0.1" })).crop;
    expect(odd).toBeDefined();
    expect(odd).not.toHaveProperty("detector");
  });

  it("carries where the crop started, from a fixed list only", () => {
    for (const start of ["outline", "full"]) {
      expect(readUploadInfo(formWith({ ...full, crop_start: start })).crop?.start).toBe(start);
    }
    expect(readUploadInfo(formWith({ ...full, crop_start: "0.2,0.1" })).crop).not.toHaveProperty(
      "start",
    );
  });

  it("carries why the model had no part, from a fixed list only", () => {
    const form = new FormData();
    setUploadInfo(form, {
      ...encoded,
      crop: {
        outcome: "kept",
        level: "suggest",
        seen: true,
        start: "full",
        detector: "classical",
        fallback: "desktop",
      },
    });
    expect(readUploadInfo(form).crop).toMatchObject({ detector: "classical", fallback: "desktop" });
    for (const fallback of [
      "off",
      "not_loaded",
      "failed",
      "worker_lost",
      "crashed",
      "unsupported",
      "save_data",
      "desktop",
    ]) {
      expect(readUploadInfo(formWith({ ...full, crop_fallback: fallback })).crop?.fallback).toBe(
        fallback,
      );
    }
    expect(
      readUploadInfo(formWith({ ...full, crop_fallback: "oom at 0x1f" })).crop,
    ).not.toHaveProperty("fallback");
  });

  it("drops the crop when a required half is absent, as from an old client", () => {
    for (const missing of ["crop_outcome", "crop_level", "crop_seen"]) {
      const rest: Record<string, string> = { ...full };
      delete rest[missing!];
      expect(readUploadInfo(formWith(rest)).crop).toBeUndefined();
    }
    expect(readUploadInfo(formWith({})).crop).toBeUndefined();
  });
});

describe("photo check telemetry", () => {
  const encoded = { width: 1, height: 1, quality: 0.8, attempts: 1, rescued: false };
  const check = {
    version: "q2",
    issues: ["blurry", "dark"] as ("blurry" | "dark")[],
    sharpness: 0.0612,
    laplacian: 1520,
    p95: 180,
    p5: 40,
    glare: 0.012,
    retaken: true,
    ms: 31,
  };
  const formWith = (fields: Record<string, string>) => {
    const form = new FormData();
    setUploadInfo(form, { ...encoded, photoCheck: check });
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return form;
  };

  it("round-trips what the check reported", () => {
    const form = new FormData();
    setUploadInfo(form, { ...encoded, photoCheck: check });
    expect(readUploadInfo(form).photo_check).toEqual(check);
  });

  it("sends nothing when the check did not run", () => {
    const form = new FormData();
    setUploadInfo(form, encoded);
    expect([...form.keys()].filter((key) => key.startsWith("pc_"))).toEqual([]);
    expect(readUploadInfo(form).photo_check).toBeUndefined();
  });

  it("drops the whole check for a version this server does not know", () => {
    expect(readUploadInfo(formWith({ pc_version: "q0" })).photo_check).toBeUndefined();
    expect(
      readUploadInfo(formWith({ pc_version: "jane@example.com" })).photo_check,
    ).toBeUndefined();
  });

  it("keeps only issues from our own list, once each, in report order", () => {
    const form = formWith({ pc_issues: "dark,jane@example.com,blurry,dark,<script>" });
    expect(readUploadInfo(form).photo_check?.issues).toEqual(["blurry", "dark"]);
    expect(readUploadInfo(formWith({ pc_issues: "" })).photo_check?.issues).toEqual([]);
  });

  it("drops a number outside its range and keeps the rest", () => {
    const photo = readUploadInfo(
      formWith({
        pc_sharpness: "100000",
        pc_laplacian: "1e9",
        pc_p95: "300",
        pc_p5: "12.5",
        pc_glare: "1.5",
        pc_ms: "-1",
        pc_retaken: "yes",
      }),
    ).photo_check;
    expect(photo).toBeUndefined();
    const kept = readUploadInfo(
      formWith({ pc_glare: "1.5", pc_ms: "-1", pc_retaken: "yes", pc_laplacian: "2e7" }),
    ).photo_check;
    expect(kept).toEqual({
      version: "q2",
      issues: ["blurry", "dark"],
      sharpness: 0.0612,
      p95: 180,
      p5: 40,
    });
  });

  it("treats empty and non-numeric values as absent, not zero, and drops the group without its core numbers", () => {
    expect(readUploadInfo(formWith({ pc_p95: "" })).photo_check).toBeUndefined();
    expect(readUploadInfo(formWith({ pc_p5: "abc" })).photo_check).toBeUndefined();
    expect(readUploadInfo(formWith({ pc_sharpness: "" })).photo_check).toBeUndefined();
    const photo = readUploadInfo(formWith({ pc_ms: " ", pc_glare: "" })).photo_check;
    expect(photo).not.toHaveProperty("ms");
    expect(photo).not.toHaveProperty("glare");
  });
});

describe("upright telemetry", () => {
  const encoded = { width: 1, height: 1, quality: 0.8, attempts: 1, rescued: false };
  const upright = { decision: "turned" as const, turn: 90 as const, changed: false, ms: 412 };
  const formWith = (fields: Record<string, string>) => {
    const form = new FormData();
    setUploadInfo(form, { ...encoded, upright });
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return form;
  };

  it("round-trips the decision, the turn, whether the user turned it again and the time", () => {
    expect(readUploadInfo(formWith({})).upright).toEqual(upright);
    const unsure = readUploadInfo(
      formWith({ up_decision: "unsure", up_turn: "0", up_changed: "1", up_ms: "" }),
    ).upright;
    expect(unsure).toEqual({ decision: "unsure", turn: 0, changed: true });
  });

  it("sends nothing when the check did not run", () => {
    const form = new FormData();
    setUploadInfo(form, encoded);
    expect([...form.keys()].filter((key) => key.startsWith("up_"))).toEqual([]);
    expect(readUploadInfo(form).upright).toBeUndefined();
  });

  it("drops the check for a decision or turn outside our own values", () => {
    expect(readUploadInfo(formWith({ up_decision: "sideways" })).upright).toBeUndefined();
    expect(readUploadInfo(formWith({ up_turn: "45" })).upright).toBeUndefined();
    expect(readUploadInfo(formWith({ up_turn: "" })).upright).toBeUndefined();
    expect(readUploadInfo(formWith({ up_changed: "yes" })).upright).toBeUndefined();
    expect(readUploadInfo(formWith({ up_ms: "-3" })).upright).not.toHaveProperty("ms");
  });
});

describe("imageFields", () => {
  it("reads the size from a PNG header and works out bytes per pixel", () => {
    const png = new Uint8Array(1000);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(png.buffer).setUint32(16, 20);
    new DataView(png.buffer).setUint32(20, 10);
    expect(imageFields(png)).toEqual({ width: 20, height: 10, bytes_per_pixel: 5 });
  });
  it("adds nothing for bytes it can't size", () => {
    expect(imageFields(new TextEncoder().encode("%PDF-1.7"))).toEqual({});
  });
});
