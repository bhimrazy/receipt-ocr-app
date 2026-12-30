import { describe, expect, it } from "vitest";
import { interestAnswerSchema } from "../src/interest";
import { sanitize } from "../src/telemetry/redact";

const base = { question: "on_device_v1", surface: "pricing" } as const;

describe("interest answers", () => {
  it("accepts every answer, and a reason only after the first two", () => {
    for (const answer of ["required", "pay_or_switch", "nice", "not_important"]) {
      expect(interestAnswerSchema.safeParse({ ...base, answer }).success).toBe(true);
    }
    for (const reason of ["offline", "device_only", "no_ai_provider", "rules"]) {
      expect(interestAnswerSchema.safeParse({ ...base, answer: "required", reason }).success).toBe(
        true,
      );
      expect(
        interestAnswerSchema.safeParse({ ...base, answer: "pay_or_switch", reason }).success,
      ).toBe(true);
    }
    expect(
      interestAnswerSchema.safeParse({ ...base, answer: "nice", reason: "offline" }).success,
    ).toBe(false);
    expect(
      interestAnswerSchema.safeParse({ ...base, answer: "not_important", reason: "rules" }).success,
    ).toBe(false);
  });

  it("refuses anything outside the closed lists, and extra fields", () => {
    const bad = [
      { ...base, answer: "I'd pay $50" },
      { ...base, answer: "nice", question: "on_device_v2" },
      { ...base, answer: "nice", surface: "settings" },
      { ...base, answer: "required", reason: "my client is Acme" },
      { ...base, answer: "nice", email: "a@b.co" },
      { ...base, answer: "nice", user_id: "u1" },
      { ...base },
      { answer: "nice" },
    ];
    for (const body of bad) expect(interestAnswerSchema.safeParse(body).success).toBe(false);
  });

  it("keeps the interest group in a wide event, and only its own token fields", () => {
    const { fields, dropped } = sanitize({
      event: "interest.answer",
      interest: { ...base, answer: "required", reason: "offline", email: "a@b.co" },
    });
    expect(fields.interest).toEqual({ ...base, answer: "required", reason: "offline" });
    expect(dropped).toEqual(["interest.email"]);
  });
});
