import { ogSize, renderOgImage } from "@/lib/og-image";

export const alt = "ReceiptOCR guides";
export const size = ogSize;
export const contentType = "image/png";

export default function OpengraphImage() {
  return renderOgImage({
    headline: "ReceiptOCR",
    accent: "Guides",
    caption: "How receipt readers work, and how to check their data",
  });
}
