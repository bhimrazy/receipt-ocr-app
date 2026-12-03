"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@receipt-ocr/ui/components/card";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useSignOut } from "@/components/use-sign-out";

/** Shown to a signed-in user whose workspace could not be found or created. */
export function NoWorkspace({ email }: { email: string }) {
  const router = useRouter();
  const signOut = useSignOut();

  return (
    <main className="mx-auto flex min-h-screen max-w-lg items-center px-4 py-10">
      <Card>
        <CardHeader>
          <CardTitle>You&apos;re not in a workspace</CardTitle>
          <CardDescription>
            {email} is signed in, but isn&apos;t a member of any workspace, and we couldn&apos;t set
            one up. Try again in a moment, ask a workspace owner for an invite, or sign out and use
            a different account.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-3">
          <Button onClick={() => router.refresh()}>Try again</Button>
          <Button disabled={signOut.pending} onClick={signOut.signOut} variant="outline">
            {signOut.pending ? (
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
            ) : null}
            Sign out
          </Button>
          {signOut.error ? (
            <p className="w-full text-sm text-destructive" role="alert">
              Couldn&apos;t sign out. {signOut.error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
