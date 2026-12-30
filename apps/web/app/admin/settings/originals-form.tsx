"use client";

import type { OriginalsAudience } from "@receipt-ocr/core";
import { Button } from "@receipt-ocr/ui/components/button";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { withStepUp } from "@/components/step-up/step-up";
import { settleAction } from "@/lib/api-request";
import { saveOriginalsAction } from "../actions";

const OPTIONS: { value: OriginalsAudience; label: string; hint: string }[] = [
  {
    value: "off",
    label: "Off",
    hint: "Stores the cropped receipt only. Full photos already stored still expire.",
  },
  {
    value: "admins",
    label: "Admin workspaces only",
    hint: "Also stores the full photo in workspaces an administrator owns.",
  },
  {
    value: "everyone",
    label: "Everyone",
    hint: "Also stores the full photo in every workspace.",
  },
];

/** Whose original photos are kept: a native radio group, saved with its own button like the other settings. */
export function OriginalsForm({
  current,
  unreadable = false,
}: {
  current: OriginalsAudience;
  /** The saved row can't be read: `current` can be saved unchanged, to replace it. */
  unreadable?: boolean;
}) {
  const [draft, setDraft] = useState(current);
  const [saved, setSaved] = useState(current);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = draft !== saved;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    const result = await withStepUp(() => settleAction(saveOriginalsAction({ keep: draft })));
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSaved(draft);
    notify.success("Saved the original photos setting");
  }

  return (
    <form onSubmit={submit}>
      <fieldset className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        <legend className="sr-only">Keep original photos for</legend>
        {OPTIONS.map((option) => (
          <label
            className="flex min-h-11 cursor-pointer items-start gap-3 px-4 py-3.5 transition-colors first-of-type:rounded-t-lg last:rounded-b-lg has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset"
            key={option.value}
          >
            <input
              aria-describedby={`originals-${option.value}-hint`}
              aria-labelledby={`originals-${option.value}-label`}
              checked={draft === option.value}
              className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
              name="originals"
              onChange={() => setDraft(option.value)}
              type="radio"
              value={option.value}
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium" id={`originals-${option.value}-label`}>
                {option.label}
              </span>
              <span
                className="mt-0.5 block text-xs text-muted-foreground"
                id={`originals-${option.value}-hint`}
              >
                {option.hint}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      {error ? (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button disabled={(!dirty && !unreadable) || pending} type="submit">
          {pending ? (
            <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
          ) : null}
          Save
        </Button>
        {dirty ? (
          <Button disabled={pending} onClick={() => setDraft(saved)} type="button" variant="ghost">
            Discard changes
          </Button>
        ) : null}
      </div>
    </form>
  );
}
