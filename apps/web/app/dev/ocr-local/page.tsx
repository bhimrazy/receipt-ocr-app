import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { harnessEnabled } from "@/lib/ocr-local/harness-enabled";
import { OcrHarness } from "./harness";

export const metadata: Metadata = {
  title: "On-device OCR harness",
  robots: { index: false, follow: false },
};

/** Measures the on-device OCR spike. Not linked from anywhere; a 404 unless `harnessEnabled`. */
export default function OcrHarnessPage() {
  if (!harnessEnabled()) notFound();
  return <OcrHarness />;
}
