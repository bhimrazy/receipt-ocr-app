"use server";

import { confirmNewsletter, newsletterTokenList, unsubscribeNewsletter } from "@receipt-ocr/core";
import { Effect } from "effect";
import { redirect } from "next/navigation";
import { newsletterEnabled } from "@/lib/env";
import { NewsletterGatewayLive } from "@/lib/newsletter";
import { runtime } from "@/lib/runtime";

const run = (step: "confirm" | "unsubscribe", token: unknown) => {
  if (!newsletterEnabled) return Promise.resolve("unavailable" as const);
  if (typeof token !== "string" || token.length > 1024) return Promise.resolve("invalid" as const);
  const effect = step === "confirm" ? confirmNewsletter(token) : unsubscribeNewsletter(token);
  return runtime.runPromise(effect.pipe(Effect.provide(NewsletterGatewayLive)));
};

/** Mail scanners open links without asking, so the page only acts when its button is pressed. */
export async function confirmAction(formData: FormData) {
  const token = formData.get("t");
  const result = await run("confirm", token);
  redirect(`/newsletter/confirm?r=${result}&l=${listOf(token)}`);
}

export async function unsubscribeAction(formData: FormData) {
  const token = formData.get("t");
  const result = await run("unsubscribe", token);
  redirect(`/newsletter/unsubscribe?r=${result}&l=${listOf(token)}`);
}

/** Only picks the result page's copy; the step itself used the verified token. */
const listOf = (token: unknown) =>
  typeof token === "string" ? newsletterTokenList(token) : "product_updates";
