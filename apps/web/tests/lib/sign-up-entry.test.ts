import { describe, expect, it } from "vitest";
import { checkEvent } from "@/lib/telemetry/analytics";
import { entryToSend, parseSignUpEntry, signUpEntryFor } from "@/lib/sign-up-entry";

describe("sign-up entry", () => {
  it("keeps only values on the allowlist from the sign-up link", () => {
    expect(parseSignUpEntry("receipt-to-csv")).toBe("receipt-to-csv");
    expect(parseSignUpEntry(["receipt-to-csv", "x"])).toBe("receipt-to-csv");
    for (const value of [undefined, "", "other", "jane@example.com", "RECEIPT-TO-CSV", ["x"]]) {
      expect(parseSignUpEntry(value)).toBeUndefined();
    }
  });

  it("sends the entry on a sign-up unless the browser sends GPC or DNT", () => {
    const off = { gpc: false, dnt: false };
    expect(entryToSend("receipt-to-csv", true, off)).toEqual({ entry: "receipt-to-csv" });
    expect(entryToSend("receipt-to-csv", true, { gpc: true, dnt: false })).toEqual({});
    expect(entryToSend("receipt-to-csv", true, { gpc: false, dnt: true })).toEqual({});
    expect(entryToSend("receipt-to-csv", false, off)).toEqual({});
    expect(entryToSend(undefined, true, off)).toEqual({});
  });

  it("reads an email sign-up's entry from the body", () => {
    const body = { email: "a@b.c", entry: "receipt-to-csv" };
    expect(signUpEntryFor("/sign-up/email", body, null)).toBe("receipt-to-csv");
    expect(signUpEntryFor("/sign-up/email", { entry: "evil" }, null)).toBeUndefined();
    expect(signUpEntryFor("/sign-up/email", {}, { entry: "receipt-to-csv" })).toBeUndefined();
  });

  it("reads a Google or GitHub sign-up's entry from the OAuth state", () => {
    const state = { callbackURL: "/app", entry: "receipt-to-csv" };
    expect(signUpEntryFor("/callback/google", undefined, state)).toBe("receipt-to-csv");
    expect(signUpEntryFor("/callback/github", undefined, { entry: "x@y.z" })).toBeUndefined();
    expect(signUpEntryFor("/callback/github", { entry: "receipt-to-csv" }, null)).toBeUndefined();
    expect(signUpEntryFor("/callback/google", undefined, null)).toBeUndefined();
    expect(signUpEntryFor(undefined, undefined, undefined)).toBeUndefined();
  });

  it("rides on signed_up as a token and is dropped when it is not one", () => {
    const props = (entry: string) =>
      checkEvent({ name: "signed_up", userId: "u_1", props: { method: "email", entry } })?.props;
    expect(props("receipt-to-csv")).toMatchObject({ entry: "receipt-to-csv" });
    expect(props("jane doe")).not.toHaveProperty("entry");
  });
});
