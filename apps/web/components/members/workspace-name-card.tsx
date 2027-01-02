"use client";

import { Button } from "@receipt-ocr/ui/components/button";
import { Card, CardContent } from "@receipt-ocr/ui/components/card";
import { Field, FieldDescription, FieldError, FieldLabel } from "@receipt-ocr/ui/components/field";
import { Input } from "@receipt-ocr/ui/components/input";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { settle } from "@/lib/api-request";
import { authClient } from "@/lib/auth-client";
import { authErrorMessage } from "@/lib/auth-errors";
import { WORKSPACE_NAME_MAX, WORKSPACE_NAME_RULE, workspaceNameError } from "@/lib/workspace-name";

export function WorkspaceNameCard({
  organizationId,
  initialName,
}: {
  organizationId: string;
  initialName: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = name.trim();
    const nameError = workspaceNameError(trimmed);
    setError(nameError);
    if (nameError) return;
    setName(trimmed);
    if (trimmed === initialName) {
      notify.info("No changes to save");
      return;
    }
    setPending(true);
    const { error: updateError } = await settle(
      authClient.organization.update({ organizationId, data: { name: trimmed } }),
    );
    setPending(false);
    if (updateError) {
      setError(authErrorMessage(updateError));
      return;
    }
    notify.success("Saved the workspace name");
    router.refresh();
  }

  return (
    <Card>
      <CardContent className="pt-5">
        <form className="flex flex-col gap-3" noValidate onSubmit={save}>
          <Field data-invalid={error ? true : undefined}>
            <FieldLabel htmlFor="rename-workspace">Workspace name</FieldLabel>
            <Input
              aria-describedby={
                error ? "rename-workspace-error rename-workspace-hint" : "rename-workspace-hint"
              }
              aria-invalid={error ? true : undefined}
              autoComplete="off"
              id="rename-workspace"
              maxLength={WORKSPACE_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
              value={name}
            />
            <FieldDescription id="rename-workspace-hint">{WORKSPACE_NAME_RULE}</FieldDescription>
            <FieldError id="rename-workspace-error">{error}</FieldError>
          </Field>
          <div>
            <Button disabled={pending} type="submit">
              {pending ? (
                <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              ) : null}
              Save
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
