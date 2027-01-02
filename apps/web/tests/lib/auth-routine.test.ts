import { describe, expect, it } from "vitest";
import { isRoutineAuthRequest } from "@/lib/auth-routine";

const get = (path: string, method = "GET") => new Request(`https://app.example${path}`, { method });

describe("isRoutineAuthRequest", () => {
  it("samples only read-only session and list endpoints", () => {
    expect(isRoutineAuthRequest(get("/api/auth/get-session"))).toBe(true);
    expect(isRoutineAuthRequest(get("/api/auth/organization/list"))).toBe(true);
  });

  it("never treats a callback, verification or reset as routine, whatever the query", () => {
    for (const path of [
      "/api/auth/callback/google?code=x&state=y",
      "/api/auth/callback/github",
      "/api/auth/verify-email?token=t&callbackURL=/app",
      "/api/auth/reset-password/tok123?callbackURL=/reset-password",
      "/api/auth/oauth2/callback/x",
      "/api/auth/get-session/extra",
      "/api/auth/organization/accept-invitation",
    ]) {
      expect(isRoutineAuthRequest(get(path)), path).toBe(false);
    }
  });

  it("counts the session renewal as routine, and no other POST", () => {
    expect(isRoutineAuthRequest(get("/api/auth/get-session", "POST"))).toBe(true);
    for (const path of ["/api/auth/sign-in/email", "/api/auth/organization/list"]) {
      expect(isRoutineAuthRequest(get(path, "POST")), path).toBe(false);
    }
  });
});
