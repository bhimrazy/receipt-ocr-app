import { describe, expect, it } from "vitest";
import { ModelIntegrityError, ModelShapeError } from "../src/load";
import { errorDetail, errorKind, ImageReadError } from "../src/protocol";

describe("errorKind", () => {
  it("names integrity and image failures", () => {
    expect(errorKind(new ModelIntegrityError("det.onnx"))).toBe("model-integrity");
    expect(errorKind(new ImageReadError())).toBe("image");
  });

  it("calls only real allocation failures oom", () => {
    expect(
      errorKind(new RangeError("WebAssembly.Memory.grow(): Maximum memory size exceeded")),
    ).toBe("oom");
    expect(errorKind(new RangeError("Array buffer allocation failed"))).toBe("oom");
    expect(errorKind(new Error("Failed to allocate memory for tensor"))).toBe("oom");
    // A RangeError from a bug is not memory.
    expect(errorKind(new RangeError("Invalid array length"))).toBe("runtime");
    expect(errorKind(new Error("session run failed"))).toBe("runtime");
    expect(errorKind("thrown string")).toBe("runtime");
  });
});

describe("errorDetail", () => {
  it("gives the class name or a shape token, never the message", () => {
    expect(errorDetail(new RangeError("user text here"))).toBe("RangeError");
    expect(errorDetail(new ModelShapeError("rec"))).toBe("shape-rec");
    expect(errorDetail(new ModelIntegrityError("x"))).toBe("ModelIntegrityError");
    expect(errorDetail({})).toBe("unknown");
    const odd = new Error("x");
    odd.name = "name with spaces";
    expect(errorDetail(odd)).toBe("unknown");
  });
});
