import type { FirstModelFailure } from "@receipt-ocr/core";
import { Alert, AlertDescription, AlertTitle } from "@receipt-ocr/ui/components/alert";
import Link from "next/link";
import { describeOcrFailure } from "@/lib/ocr-alert";

const link =
  "rounded-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

/** Operations' banner while the first OCR model keeps failing. */
export function OcrAlarm({ failure }: { failure: FirstModelFailure }) {
  const { model, scans, since, failure: kind, check } = describeOcrFailure(failure);
  return (
    <Alert className="mb-6" variant="warning">
      <AlertTitle>The first OCR model, {model}, keeps failing</AlertTitle>
      <AlertDescription>
        <p>
          It failed on {scans} since {since} and read none. Most common failure: {kind}. Scans go to
          the next model in the list, if there is one.
        </p>
        <p>
          {check} Check now in{" "}
          <Link className={link} href="/admin/settings#connections">
            Connections
          </Link>{" "}
          tests the key and model access, not the credit balance.
        </p>
        <p>
          This clears when the model reads a scan, or when you save the{" "}
          <Link className={link} href="/admin/settings#ocr-models">
            OCR models
          </Link>
          .
        </p>
      </AlertDescription>
    </Alert>
  );
}
