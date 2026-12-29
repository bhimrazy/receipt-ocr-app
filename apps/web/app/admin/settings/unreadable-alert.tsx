import type { UnreadableSource } from "@receipt-ocr/core";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";

const IN_USE = {
  last_read: (what: string) => `the last ${what} this server could read`,
  readable_steps: (what: string) => `only the saved ${what} it can still read`,
  defaults: (what: string) => `the default ${what}`,
} satisfies Record<UnreadableSource, (what: string) => string>;

/** Above a settings form whose saved row can't be read; the form shows what is in use. */
export function UnreadableAlert({
  what,
  source,
}: {
  /** The settings in the plural: "plan limits". */
  what: string;
  source: UnreadableSource | undefined;
}) {
  if (!source) return null;
  return (
    <Alert className="mb-4" variant="destructive">
      <AlertTitle>
        {source === "readable_steps" ? "Some" : "The"} saved {what} can&apos;t be read
      </AlertTitle>
      <AlertDescription>
        The app is using {IN_USE[source](what)}, shown below. Check them, then save to replace what
        is stored.
      </AlertDescription>
    </Alert>
  );
}
