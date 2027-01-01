import { afterEach, expect, it, vi } from "vitest";

vi.mock("react", () => ({ cache: <T>(fn: T) => fn }));
vi.mock("@/lib/env", () => ({ authEnv: { databaseUrl: undefined } }));
vi.mock("@/lib/runtime", () => ({ runtime: {} }));

const { getCheckoutConfig, getPaddleConfig } = await import("@/lib/billing");

afterEach(() => vi.unstubAllEnvs());

it("reads the checkout settings outside the runtime, as they are now", async () => {
  vi.stubEnv("PADDLE_ENV", "sandbox");
  vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "test_first");
  vi.stubEnv("PADDLE_PRICE_PRO_MONTHLY", "pri_month");
  vi.stubEnv("PADDLE_PRICE_PRO_YEARLY", "pri_year");
  expect(await getCheckoutConfig()).toMatchObject({ clientToken: "test_first" });
  vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "test_second");
  expect(await getCheckoutConfig()).toMatchObject({ clientToken: "test_second" });
  vi.stubEnv("PADDLE_PRICE_PRO_YEARLY", "");
  expect(await getCheckoutConfig()).toBeNull();
});

it("reads the server's Paddle settings the same way", async () => {
  vi.stubEnv("PADDLE_ENV", "sandbox");
  vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "test_token");
  vi.stubEnv("PADDLE_PRICE_PRO_MONTHLY", "pri_month");
  vi.stubEnv("PADDLE_PRICE_PRO_YEARLY", "pri_year");
  vi.stubEnv("PADDLE_API_KEY", "test_key");
  vi.stubEnv("PADDLE_WEBHOOK_SECRET", "test_secret");
  expect(await getPaddleConfig()).toMatchObject({
    _tag: "Some",
    value: { environment: "sandbox" },
  });
  vi.stubEnv("PADDLE_WEBHOOK_SECRET", "");
  expect(await getPaddleConfig()).toMatchObject({ _tag: "None" });
});
