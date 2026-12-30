import { GUIDE_OG_IMAGE_ID } from "@/lib/content";
import { guidePages } from "@/lib/content/guides";
import { ogSize, renderOgImage } from "@/lib/og-image";

// One image per guide, under a fixed id so the Article JSON-LD can name its URL.
export function generateImageMetadata({ params }: { params: { slug: string } }) {
  const guide = guidePages.find((g) => g.slug === params.slug);
  return guide
    ? [{ id: GUIDE_OG_IMAGE_ID, alt: guide.h1, size: ogSize, contentType: "image/png" }]
    : [];
}

export default async function OpengraphImage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const guide = guidePages.find((g) => g.slug === slug);
  if (!guide) throw new Error(`Unknown guide: ${slug}`);
  return renderOgImage(guide.og);
}
