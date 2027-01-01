import { afterEach, expect, it, vi } from "vitest";

vi.mock("react", () => ({ cache: <T>(fn: T) => fn }));
vi.mock("@/lib/env", () => ({ authEnv: { databaseUrl: undefined } }));
vi.mock("@/lib/runtime", () => ({ runtime: {} }));

const { getCheckoutConfig } = await import("@/lib/billing");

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
