import { describe, expect, it } from "vitest";
import { allowanceKeys, mailboxKey } from "../src/free-allowance";
import { DEFAULT_PLANS } from "../src/plans";
import { quotaLimits } from "../src/quota";

describe("mailboxKey", () => {
  it("ignores case, padding and +tags on every domain", () => {
    expect(mailboxKey(" Asha.Rai+Receipts@Example.com ")).toBe("asha.rai@example.com");
    expect(mailboxKey("asha+a+b@example.com")).toBe("asha@example.com");
  });

  it("ignores dots for Gmail only, and treats googlemail.com as gmail.com", () => {
    expect(mailboxKey("a.sha.rai+x@googlemail.com")).toBe("asharai@gmail.com");
    expect(mailboxKey("asha.rai@example.com")).not.toBe(mailboxKey("asharai@example.com"));
  });

  it("keeps unusual addresses apart: a leading + and a quoted @", () => {
    expect(mailboxKey("+one@example.com")).not.toBe(mailboxKey("+two@example.com"));
    expect(mailboxKey('"a@b"@example.com')).toBe('"a@b"@example.com');
  });
});

describe("allowanceKeys", () => {
  it("gives one key per secret, in order, the same for every address of a mailbox", () => {
    const keys = allowanceKeys(["new", "old"], "asha.rai+x@gmail.com");
    expect(keys).toHaveLength(2);
    expect(keys).toEqual(allowanceKeys(["new", "old"], "asharai@gmail.com"));
    expect(keys[1]).toBe(allowanceKeys(["old"], "asharai@gmail.com")[0]);
    expect(keys[0]).not.toBe(keys[1]);
    expect(keys.join()).not.toContain("asha");
  });

  it("is empty without an owner or a secret", () => {
    expect(allowanceKeys(["s"], null)).toEqual([]);
    expect(allowanceKeys([], "asha@example.com")).toEqual([]);
  });

  it("applies to Free only", () => {
    expect(quotaLimits("free", DEFAULT_PLANS.free, ["k"]).allowanceKeys).toEqual(["k"]);
    expect(quotaLimits("pro", DEFAULT_PLANS.pro, ["k"]).allowanceKeys).toEqual([]);
  });
});
