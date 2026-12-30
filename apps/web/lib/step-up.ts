import "server-only";
import {
  claimStepUpAttempt,
  consumeStepUpCode,
  issueStepUpCode,
  loadTotpSecret,
  markStepUp,
  recordStepUpEvent,
  releaseStepUpAttempt,
  stepUpMethods,
  STEP_UP_CODE_TTL_MS,
  stepUpLockedFor,
  totpStepUsed,
  type StepUpAction,
  type StepUpMethod,
} from "@receipt-ocr/core";
import { stepUpCodeEmail } from "@receipt-ocr/email";
import { APIError } from "better-auth/api";
import { symmetricDecrypt } from "better-auth/crypto";
import { createHmac, randomInt } from "node:crypto";
import { auth, deliverEmail } from "./auth";
import { isStillEmailOf } from "./auth-email-change";
import { emailContext } from "./env";
import { errorFields, logger } from "./log";
import { runtime } from "./runtime";
import { checkStepUp, STEP_UP_MESSAGES, subjectOf } from "./step-up-check";
import { matchTotpStep } from "./totp";

/**
 * Running a "verify it's you" check: the methods on offer, sending an emailed
 * code, and verifying a TOTP code, backup code or emailed code. Every send and
 * every pass or failure is written to `step_up_events`.
 */

export type StepUpOptions =
  | { ok: true; fresh: boolean; methods: StepUpMethod[]; email: string }
  | { ok: false; error: string; enrol?: boolean };

export type StepUpResult = { ok: true } | { ok: false; error: string; locked?: boolean };

type Caller = {
  session: { id: string };
  user: { id: string; email: string };
  ip: string | null;
  headers: Headers;
};

const wait = (seconds: number) => {
  const minutes = Math.ceil(seconds / 60);
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
};

export async function stepUpOptions(caller: Caller, action: StepUpAction): Promise<StepUpOptions> {
  const check = await checkStepUp(caller.session.id, action);
  if (check.ok) {
    const methods = check.row.twoFactorEnabled ? (["totp", "backup_code"] as const) : [];
    return { ok: true, fresh: true, methods: [...methods], email: caller.user.email };
  }
  if (check.reason !== "required") {
    return { ok: false, error: STEP_UP_MESSAGES[check.reason], enrol: check.reason === "enrol" };
  }
  return { ok: true, fresh: false, methods: check.methods, email: caller.user.email };
}

/** HMAC under the auth secret, bound to the session: a database read alone can't test guesses. */
async function codeHash(sessionId: string, code: string) {
  const { secret } = await auth.$context;
  return createHmac("sha256", secret).update(`step-up:${sessionId}:${code}`).digest("hex");
}

/** Who may run a check now, with which methods; refusals are user-safe messages. */
async function admit(caller: Caller, method: StepUpMethod, action: StepUpAction) {
  const check = await checkStepUp(caller.session.id, action);
  if (!check.ok && check.reason !== "required") {
    return { error: STEP_UP_MESSAGES[check.reason] } as const;
  }
  // From the enrolled factors even when the session is already fresh, so a user with a factor
  // can never pass (and refresh) a check with the weaker emailed code.
  const methods = check.ok ? stepUpMethods(subjectOf(check.row), action) : check.methods;
  if (!methods.includes(method)) {
    return { error: "That way of confirming isn't available for your account." } as const;
  }
  return { ok: true } as const;
}

const NOT_SENT = "We couldn't send the email. Try again in a minute.";

export async function sendStepUpCode(caller: Caller, action: StepUpAction): Promise<StepUpResult> {
  const admitted = await admit(caller, "email", action);
  if (!("ok" in admitted)) return { ok: false, ...admitted };
  const lockedFor = await runtime.runPromise(stepUpLockedFor(caller.user.id));
  if (lockedFor > 0) return { ok: false, error: wait(lockedFor), locked: true };
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const issued = await runtime.runPromise(
    issueStepUpCode({
      sessionId: caller.session.id,
      userId: caller.user.id,
      codeHash: await codeHash(caller.session.id, code),
    }),
  );
  if (!issued.ok) {
    const minutes = Math.ceil(issued.retryAfterSeconds / 60);
    return {
      ok: false,
      error: `We've sent several codes already. Use the latest one, or try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    };
  }
  try {
    if (!(await isStillEmailOf(caller.user))) return { ok: false, error: NOT_SENT };
    await deliverEmail({
      to: caller.user.email,
      ...stepUpCodeEmail(emailContext, { code, expiresInSeconds: STEP_UP_CODE_TTL_MS / 1000 }),
    });
  } catch (error) {
    logger.error({
      event: "auth.step_up_email_failed",
      unit: "log",
      user_id: caller.user.id,
      action,
      error: errorFields(error),
    });
    return { ok: false, error: NOT_SENT };
  }
  await runtime.runPromise(
    recordStepUpEvent({
      userId: caller.user.id,
      sessionId: caller.session.id,
      action,
      method: "email",
      outcome: "sent",
      ip: caller.ip,
    }),
  );
  return { ok: true };
}

const TOTP_USED = "That code was already used. Wait for the next one.";

type Verified = { ok: true; totpCounter?: number } | { ok: false; error: string };

async function verifyTotp(userId: string, code: string): Promise<Verified> {
  const sealed = await runtime.runPromise(loadTotpSecret(userId));
  if (!sealed) return { ok: false, error: "Two-step sign-in isn't set up on this account." };
  const { secretConfig } = await auth.$context;
  const step = matchTotpStep(await symmetricDecrypt({ key: secretConfig, data: sealed }), code);
  if (step === null)
    return { ok: false, error: "That code isn't right. Check your app and try again." };
  if (await runtime.runPromise(totpStepUsed(userId, step))) return { ok: false, error: TOTP_USED };
  return { ok: true, totpCounter: step };
}

async function verifyBackupCode(headers: Headers, code: string): Promise<Verified> {
  try {
    // Session path of the plugin: consumes the code (compare-and-swap), creates no session.
    await auth.api.verifyBackupCode({ body: { code: code.trim(), disableSession: true }, headers });
    return { ok: true };
  } catch (error) {
    if (error instanceof APIError) {
      return { ok: false, error: "That backup code isn't right, or was already used." };
    }
    throw error;
  }
}

async function verifyEmailCode(sessionId: string, code: string): Promise<Verified> {
  const digits = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(digits))
    return { ok: false, error: "Enter the 6-digit code from the email." };
  const result = await runtime.runPromise(
    consumeStepUpCode({ sessionId, codeHash: await codeHash(sessionId, digits) }),
  );
  if (result === "ok") return { ok: true };
  if (result === "invalid")
    return { ok: false, error: "That code isn't right. Use the code from the most recent email." };
  return { ok: false, error: "That code has expired or was used up. Send a new one." };
}

export async function verifyStepUp(
  caller: Caller,
  input: { action: StepUpAction; method: StepUpMethod; code: string },
): Promise<StepUpResult> {
  if (input.method === "passkey") {
    return { ok: false, error: "Passkeys aren't available yet. Use your authenticator app." };
  }
  const admitted = await admit(caller, input.method, input.action);
  if (!("ok" in admitted)) return { ok: false, ...admitted };
  const event = {
    userId: caller.user.id,
    sessionId: caller.session.id,
    action: input.action,
    method: input.method,
    ip: caller.ip,
  };
  // Counted as a failure before the code is checked; a pass rewrites it, an error takes it back.
  const attempt = await runtime.runPromise(claimStepUpAttempt(event));
  if (!attempt.ok) return { ok: false, error: wait(attempt.lockedFor), locked: true };

  let result: StepUpResult;
  try {
    const checked =
      input.method === "totp"
        ? await verifyTotp(caller.user.id, input.code)
        : input.method === "backup_code"
          ? await verifyBackupCode(caller.headers, input.code)
          : await verifyEmailCode(caller.session.id, input.code);
    result = checked.ok ? { ok: true } : checked;
    if (checked.ok) {
      const marked = await runtime.runPromise(
        markStepUp({
          ...event,
          attemptId: attempt.attemptId,
          totpCounter: checked.totpCounter ?? null,
        }),
      );
      if (!marked) result = { ok: false, error: TOTP_USED };
    }
  } catch (error) {
    // A database or crypto failure judged nothing: give the guess back, then fail as before.
    await runtime
      .runPromise(releaseStepUpAttempt(caller.user.id, attempt.attemptId))
      .catch((releaseError: unknown) =>
        logger.error({
          event: "auth.step_up_release_failed",
          unit: "log",
          user_id: caller.user.id,
          error: errorFields(releaseError),
        }),
      );
    throw error;
  }

  logger.info({
    event: "auth.step_up",
    unit: "log",
    user_id: caller.user.id,
    action: input.action,
    kind: input.method,
    outcome: result.ok ? "verified" : "failed",
  });
  return result;
}
