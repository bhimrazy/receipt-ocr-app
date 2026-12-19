import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GuidePageView } from "@/components/content/guide-page";
import { contentMetadata } from "@/lib/content";
import { guidePages } from "@/lib/content/guides";

// Only the slugs in lib/content are pages; anything else is a 404 at build time.
export const dynamicParams = false;

export function generateStaticParams() {
  return guidePages.map((guide) => ({ slug: guide.slug }));
}

const guideFor = async (params: Promise<{ slug: string }>) => {
  const { slug } = await params;
  return guidePages.find((guide) => guide.slug === slug);
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const guide = await guideFor(params);
  return guide ? contentMetadata(guide) : {};
}

export default async function GuideRoute({ params }: { params: Promise<{ slug: string }> }) {
  const guide = await guideFor(params);
  if (!guide) notFound();
  return <GuidePageView guide={guide} />;
}
