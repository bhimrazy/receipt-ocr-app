import { gunzipSync } from "node:zlib";
import { flushEventSinks, shutdownEventSinks } from "@receipt-ocr/core/telemetry";
import { afterAll, expect, it, vi } from "vitest";
import { setPersonSender, setProductEventSender, track } from "@/lib/telemetry/analytics";
import { startPostHog } from "@/lib/telemetry/posthog";

vi.mock("server-only", () => ({}));

const sent: { event: string; distinct_id: string; properties: Record<string, unknown> }[] = [];

afterAll(async () => {
  setProductEventSender(undefined);
  setPersonSender(undefined);
  await shutdownEventSinks();
  vi.unstubAllGlobals();
});

/** The real client, so a library upgrade that moves these fields fails here. */
it("asks PostHog to join the visitor to the user, in the field it reads", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, { body }: RequestInit) => {
      const raw = Buffer.from(await new Response(body).arrayBuffer());
      const text = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
      sent.push(...(JSON.parse(text.toString()) as { batch: typeof sent }).batch);
      return new Response('{"results":{}}');
    }),
  );
  startPostHog({ key: "phc_test", host: "https://posthog.invalid" }, { VERCEL: "1" });
  const visitorId = "0199a0b2-3c4d-7e5f-8a6b-7c8d9e0f1a2b";
  const deviceId = "0199a0b2-3c4d-7e5f-8a6b-000000000000";
  track({
    name: "signed_up",
    userId: "u_1",
    visitorId,
    props: { method: "email", $device_id: deviceId },
  });
  await flushEventSinks();

  expect(sent.map((e) => e.event).sort()).toEqual(["$identify", "signed_up"]);
  const identify = sent.find((e) => e.event === "$identify")!;
  expect(identify.distinct_id).toBe("u_1");
  expect(identify.properties).toMatchObject({ $anon_distinct_id: visitorId, $geoip_disable: true });
  expect(JSON.stringify(identify.properties.$set ?? {})).not.toContain(visitorId);
  const signedUp = sent.find((e) => e.event === "signed_up")!;
  expect(signedUp.distinct_id).toBe("u_1");
  expect(signedUp.properties).toMatchObject({ method: "email", $device_id: deviceId });
});
