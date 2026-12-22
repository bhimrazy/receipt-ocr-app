import type { Metadata } from "next";
import { AuthLayout, AuthNotConfiguredCard } from "@/components/auth/auth-layout";
import { ChoosePassword, ConfirmLinkProblem } from "@/components/auth/confirm-email";
import { afterConfirmation } from "@/lib/auth-verify-email";
import { inspectConfirmationLink } from "@/lib/confirm-email";
import { authEnabled } from "@/lib/env";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Confirm your email",
    description: "Finish creating your ReceiptOCR account.",
    path: "/confirm-email",
    index: false,
  }),
  // The link's token is in this page's URL.
  referrer: "no-referrer",
};

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * Where a confirmation link lands when it is opened outside the browser that signed up. Opening
 * it changes nothing (mail scanners open links too); only sending the form confirms the account.
 */
export default async function ConfirmEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; callbackURL?: string | string[] }>;
}) {
  const params = await searchParams;
  const token = first(params.token);
  const callbackURL = first(params.callbackURL);
  if (!authEnabled) {
    return (
      <AuthLayout subtitle="One step left to finish creating your account.">
        <AuthNotConfiguredCard />
      </AuthLayout>
    );
  }
  const link = await inspectConfirmationLink(token);
  const redirectTo = afterConfirmation(callbackURL);
  return (
    <AuthLayout subtitle="One step left to finish creating your account.">
      {link.state === "pending" && token ? (
        <ChoosePassword
          callbackURL={callbackURL}
          email={link.email}
          redirectTo={redirectTo}
          token={token}
        />
      ) : (
        <ConfirmLinkProblem
          problem={link.state === "pending" ? "broken" : link.state}
          redirectTo={redirectTo}
        />
      )}
    </AuthLayout>
  );
}
