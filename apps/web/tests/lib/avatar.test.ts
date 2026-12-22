import { describe, expect, it } from "vitest";
import { avatarUrl } from "@/lib/avatar";

describe("avatarUrl", () => {
  it.each([
    "https://lh3.googleusercontent.com/a/ACg8ocExample=s96-c",
    "https://avatars.githubusercontent.com/u/1?v=4",
  ])("keeps a provider's picture: %s", (image) => {
    expect(avatarUrl(image)).toBe(image);
  });

  it.each([
    null,
    undefined,
    "",
    "not a url",
    "/local.png",
    "//lh3.googleusercontent.com/a/x",
    "https://tracker.example/a.png",
    "http://avatars.githubusercontent.com/u/1",
    "https://avatars.githubusercontent.com.tracker.example/u/1",
    "https://xavatars.githubusercontent.com/u/1",
    "https://avatars.githubusercontent.com@tracker.example/u/1",
    "https://avatars.githubusercontent.com:8443/u/1",
    "https://tracker.example/?https://lh3.googleusercontent.com/",
    "https://1.2.3.4.bc.googleusercontent.com/a.png",
    "https://raw.githubusercontent.com/someone/repo/main/a.png",
    "data:image/png;base64,AAAA",
    "javascript:alert(1)",
  ])("drops anything else: %s", (image) => {
    expect(avatarUrl(image)).toBeNull();
  });
});
