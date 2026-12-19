import type { Metadata } from "next";
import { GuidesHubView } from "@/components/content/guide-page";
import { collectionMetadata } from "@/lib/content";
import { guidesCollection } from "@/lib/content/guides";

export const metadata: Metadata = collectionMetadata(guidesCollection);

export default function GuidesPage() {
  return <GuidesHubView collection={guidesCollection} />;
}
