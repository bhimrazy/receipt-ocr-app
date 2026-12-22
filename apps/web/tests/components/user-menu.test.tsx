import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AccountSheet, UserMenu } from "@/components/user-menu";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
}));

const render = (image: string | null) => {
  const user = { name: "Ada Lovelace", email: "ada@example.com", image };
  return [
    renderToStaticMarkup(<UserMenu showAdmin user={user} />),
    renderToStaticMarkup(<AccountSheet showAdmin user={user} />),
  ];
};

describe("account avatar", () => {
  it("shows a sign-in provider's picture", () => {
    const image = "https://avatars.githubusercontent.com/u/1?v=4";
    for (const html of render(image)) expect(html).toContain(`src="${image}"`);
  });

  it("shows the initial, and loads nothing, for any other stored image", () => {
    for (const image of ["https://tracker.example/a.png", null]) {
      for (const html of render(image)) {
        expect(html).not.toContain("<img");
        expect(html).not.toContain("tracker.example");
        expect(html).toContain(">A</span>");
      }
    }
  });
});
