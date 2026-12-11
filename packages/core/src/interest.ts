import { z } from "zod";

/**
 * The anonymous interest question: closed lists of codes, so a body can only name our own values
 * and no free text reaches the logs. Any change to the question's copy gets a new `question` code.
 */
export const INTEREST_QUESTION = "on_device_v1";
export const INTEREST_ANSWERS = ["required", "pay_or_switch", "nice", "not_important"] as const;
/** Answers that open the optional "What's the main reason?" follow-up. */
export const REASON_ANSWERS = ["required", "pay_or_switch"] as const;
export const INTEREST_REASONS = ["offline", "device_only", "no_ai_provider", "rules"] as const;
export const INTEREST_SURFACES = ["pricing"] as const;

export const interestAnswerSchema = z
  .strictObject({
    question: z.literal(INTEREST_QUESTION),
    answer: z.enum(INTEREST_ANSWERS),
    reason: z.enum(INTEREST_REASONS).optional(),
    surface: z.enum(INTEREST_SURFACES),
  })
  .refine(
    (value) =>
      value.reason === undefined || (REASON_ANSWERS as readonly string[]).includes(value.answer),
    { path: ["reason"], message: "Only the first two answers have a reason" },
  );

export type InterestAnswer = z.infer<typeof interestAnswerSchema>;
export type InterestAnswerCode = (typeof INTEREST_ANSWERS)[number];
export type InterestReasonCode = (typeof INTEREST_REASONS)[number];
export type InterestSurface = (typeof INTEREST_SURFACES)[number];
