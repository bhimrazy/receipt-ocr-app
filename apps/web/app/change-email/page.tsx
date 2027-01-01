import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthLayout, AuthNotConfiguredCard } from "@/components/auth/auth-layout";
import { ChangeEmail } from "@/components/auth/change-email";
import { inspectEmailChange } from "@/lib/change-email";
import { EMAIL_CHANGE_COOKIE } from "@/lib/email-change-link";
import { authEnabled } from "@/lib/env";
import { READ_ONLY_MESSAGE } from "@/lib/read-only";
import { CHANGE_EMAIL_SIGN_IN } from "@/lib/redirect";
import { pageMetadata } from "@/lib/seo";
import { getSession } from "@/lib/session";

export const metadata: Metadata = pageMetadata({
  title: "Change your email",
  description: "Confirm the new email address of your ReceiptOCR account.",
  path: "/change-email",
  index: false,
});

/**
 * Where both email-change links land (`holdEmailChangeLink`). Opening it changes and sends nothing;
 * only the button does, for the account the link belongs to.
 */
export default async function ChangeEmailPage() {
  if (!authEnabled) {
    return (
      <AuthLayout subtitle="Change the email address of your account.">
        <AuthNotConfiguredCard />
      </AuthLayout>
    );
  }
  const session = await getSession();
  const token = (await cookies()).get(EMAIL_CHANGE_COOKIE)?.value;
  const link = await inspectEmailChange(token, session?.user ?? null);
  if (link.state === "sign-in") redirect(CHANGE_EMAIL_SIGN_IN);
  return (
    <AuthLayout subtitle="Change the email address of your account.">
      <ChangeEmail
        initial={link}
        refusal={session?.session.impersonatedBy ? READ_ONLY_MESSAGE : undefined}
      />
    </AuthLayout>
  );
}
