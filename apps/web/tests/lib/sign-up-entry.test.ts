import { describe, expect, it } from "vitest";
import { checkEvent } from "@/lib/telemetry/analytics";
import { parseSignUpEntry, signUpEntryFromCookies } from "@/lib/sign-up-entry";

describe("sign-up entry", () => {
  it("keeps only values on the allowlist", () => {
    expect(parseSignUpEntry("receipt-to-csv")).toBe("receipt-to-csv");
    expect(parseSignUpEntry(["receipt-to-csv", "x"])).toBe("receipt-to-csv");
    for (const value of [undefined, "", "other", "jane@example.com", "RECEIPT-TO-CSV", ["x"]]) {
      expect(parseSignUpEntry(value)).toBeUndefined();
    }
  });

  it("reads the entry from a cookie header and drops anything else", () => {
    expect(signUpEntryFromCookies("a=1; signup_from=receipt-to-csv; b=2")).toBe("receipt-to-csv");
    expect(signUpEntryFromCookies("signup_from=evil")).toBeUndefined();
    expect(signUpEntryFromCookies("xsignup_from=receipt-to-csv")).toBeUndefined();
    expect(signUpEntryFromCookies(null)).toBeUndefined();
  });

  it("rides on signed_up as a token and is dropped when it is not one", () => {
    const props = (entry: string) =>
      checkEvent({ name: "signed_up", userId: "u_1", props: { method: "email", entry } })?.props;
    expect(props("receipt-to-csv")).toMatchObject({ entry: "receipt-to-csv" });
    expect(props("jane doe")).not.toHaveProperty("entry");
  });
});
