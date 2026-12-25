import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CheckEmail } from "@/components/auth/check-email";
import { ConfirmLinkProblem } from "@/components/auth/confirm-email";

const invitation = "/accept-invitation/abc";
const kept = "?redirect=%2Faccept-invitation%2Fabc";

describe("CheckEmail", () => {
  const render = (reason: "sign-up" | "sign-in", redirectTo = "/app") =>
    renderToStaticMarkup(
      <CheckEmail
        callbackURL="/sign-in?link=1"
        email="a@example.com"
        onBack={() => {}}
        reason={reason}
        redirectTo={redirectTo}
      />,
    );

  it("offers sign-in after a sign-up only, without the used-link marker", () => {
    expect(render("sign-up")).toContain("Already have an account?");
    expect(render("sign-up")).toContain('href="/sign-in"');
    expect(render("sign-up", invitation)).toContain(`href="/sign-in${kept}"`);
    expect(render("sign-in")).not.toContain("Already have an account?");
  });

  it("waits before another email when one was just sent", () => {
    expect(render("sign-up")).toContain("Send a new email in");
  });
});

describe("ConfirmLinkProblem", () => {
  it("keeps the page the link was for through sign-in and sign-up", () => {
    for (const problem of ["expired", "used", "broken"] as const) {
      const html = renderToStaticMarkup(
        <ConfirmLinkProblem problem={problem} redirectTo={invitation} />,
      );
      expect(html).toContain(`href="/sign-in${kept}"`);
      if (problem !== "used") expect(html).toContain(`href="/sign-up${kept}"`);
    }
  });
});
