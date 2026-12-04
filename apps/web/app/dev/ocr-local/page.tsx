import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OcrHarness } from "./harness";

export const metadata: Metadata = {
  title: "On-device OCR harness",
  robots: { index: false, follow: false },
};

/** Measures the on-device OCR spike. Not linked from anywhere, and a 404 in production builds. */
export default function OcrHarnessPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <OcrHarness />;
}
