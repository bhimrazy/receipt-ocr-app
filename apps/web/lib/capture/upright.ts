import { unsupportedReason, type UprightResult } from "@receipt-ocr/ocr-local";
import { rotateClockwise, type EditState, type Rotation } from "./edit-state";

/**
 * What the on-device upright check made of a photo, as its upload reports it:
 * - `turned`: it was turned upright before the user saw it, or while nobody had touched it yet;
 * - `upright`: the check was sure it already was;
 * - `unsure`: the check could not tell, so the photo stayed as taken;
 * - `late`: a turn was found only after the user had edited the photo or it was sent;
 * - `failed`: the check could not run (download, memory or a timeout).
 */
export const UPRIGHT_DECISIONS = ["turned", "upright", "unsure", "late", "failed"] as const;
export type UprightDecision = (typeof UPRIGHT_DECISIONS)[number];

export type UprightInfo = {
  decision: UprightDecision;
  /** The turn the check found (0 unless it was sure). */
  turn: Rotation;
  /** The photo was sent at another turn than the check left it at: the user turned it. */
  changed: boolean;
  /** Time the check took in the worker, ms. */
  ms?: number;
};

export type UprightAnswer = { result: UprightResult } | { failed: true };

/** One photo's check: its answer once it is in, and whether its turn was applied. */
export type UprightRecord = { answer?: UprightAnswer; applied: boolean };

/** The turn to apply for an answer: only a sure one turns anything. */
export const turnOf = (answer: UprightAnswer | undefined): Rotation =>
  answer && "result" in answer && answer.result.sure ? answer.result.turn : 0;

/** `edit` turned clockwise by `turn`, its crop and outline turned with it. */
export function turnEdit(edit: EditState, turn: Rotation): EditState {
  let turned = edit;
  for (let i = 0; i < turn / 90; i++) turned = rotateClockwise(turned);
  return turned;
}

/**
 * The upload's report for one photo, sent at `edit`; undefined when the check never ran for it
 * (a desktop, or a browser without on-device OCR).
 */
export function uprightInfo(
  record: UprightRecord | undefined,
  edit: EditState,
): UprightInfo | undefined {
  if (!record) return undefined;
  const { answer, applied } = record;
  const turn = turnOf(answer);
  const ms = answer && "result" in answer ? Math.round(answer.result.ms) : undefined;
  const left: Rotation = applied ? turn : 0;
  const decision: UprightDecision = !answer
    ? "late"
    : "failed" in answer
      ? "failed"
      : !answer.result.sure
        ? "unsure"
        : turn === 0
          ? "upright"
          : applied
            ? "turned"
            : "late";
  return {
    decision,
    turn,
    changed: edit.rotation !== left,
    ...(ms !== undefined ? { ms } : {}),
  };
}

/**
 * Resolves with `promise`'s value, or undefined once `ms` have passed. The promise keeps
 * running; a later answer is still recorded by whoever else holds it.
 */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/** Like `within`, but every call shares one deadline of `ms` from now, so a batch waits `ms` in all. */
export function sharedDeadline(ms: number) {
  const end = Date.now() + ms;
  return <T>(promise: Promise<T>) => within(promise, Math.max(0, end - Date.now()));
}

type Conn = { saveData?: boolean };

/**
 * Whether to run the check here: a touch device (where photos are taken, and where a turned
 * photo comes from), not on Save-Data, in a browser that can run on-device OCR. A desktop
 * downloads nothing for it.
 */
export function uprightAllowed(
  env: {
    coarse: boolean;
    connection?: Conn;
    unsupported: string | null;
  } = browserEnv(),
): boolean {
  return env.coarse && !env.connection?.saveData && env.unsupported === null;
}

function browserEnv() {
  return {
    coarse: typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
    connection: (navigator as Navigator & { connection?: Conn }).connection,
    unsupported: unsupportedReason(),
  };
}

/**
 * One answer per photo, asked once and kept by blob (a retaken photo is a new blob). `load`
 * decodes a small copy that `check` owns from then on; both run one photo at a time, in the
 * order asked.
 */
export function createUprightChecks({
  load,
  check,
}: {
  load: (blob: Blob) => Promise<ImageBitmap>;
  check: (bitmap: ImageBitmap) => Promise<UprightResult>;
}) {
  const answers = new WeakMap<Blob, Promise<UprightAnswer>>();
  const settled = new WeakMap<Blob, UprightAnswer>();
  let stopped = false;
  let chain: Promise<unknown> = Promise.resolve();
  return {
    get(blob: Blob): Promise<UprightAnswer> {
      let answer = answers.get(blob);
      if (!answer) {
        answer = chain
          .then(() => (stopped ? Promise.reject(new Error("stopped")) : load(blob)))
          .then(check)
          .then(
            (result): UprightAnswer => ({ result }),
            (): UprightAnswer => ({ failed: true }),
          )
          .then((value) => {
            settled.set(blob, value);
            return value;
          });
        chain = answer;
        answers.set(blob, answer);
      }
      return answer;
    },
    /** Fails every check that has not started, and any asked later, without loading or checking. */
    stop() {
      stopped = true;
    },
    /** The answer if it is already in. */
    peek: (blob: Blob): UprightAnswer | undefined => settled.get(blob),
  };
}

export type UprightChecks = ReturnType<typeof createUprightChecks>;
