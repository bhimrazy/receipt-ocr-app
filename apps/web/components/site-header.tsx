import { buttonVariants } from "@receipt-ocr/ui/components/button";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { SiteHeaderBar } from "@/components/site-header-bar";

export type NavLink = { href: string; label: string };

/**
 * The marketing nav. On the home page the section links scroll in place; elsewhere they go to
 * the home page's sections, and Pricing goes to its own page.
 */
export function marketingLinks({ home = false }: { home?: boolean } = {}): NavLink[] {
  const section = (id: string) => (home ? `#${id}` : `/#${id}`);
  return [
    { href: section("how"), label: "How it works" },
    { href: "/use-cases", label: "Use cases" },
    { href: "/guides", label: "Guides" },
    { href: home ? "#pricing" : "/pricing", label: "Pricing" },
    { href: section("faq"), label: "FAQ" },
  ];
}

/** Marketing header. Server-side so the button classes are resolved here, not in the browser. */
export function SiteHeader({ links = marketingLinks() }: { links?: NavLink[] }) {
  return (
    <SiteHeaderBar
      ghostClass={cn(
        buttonVariants({ variant: "ghost" }),
        "h-11 min-w-11 px-2.5 focus-visible:ring-offset-card sm:px-4 lg:h-10 lg:pointer-coarse:h-11",
      )}
      links={links}
      primaryClass={cn(
        buttonVariants(),
        "h-11 px-3.5 shadow-none hover:shadow-none focus-visible:ring-offset-card sm:px-4 lg:h-10 lg:pointer-coarse:h-11",
      )}
    />
  );
}
