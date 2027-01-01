/** First tab stop in the app shells and content pages: jumps past the sidebar and header to <main id="main-content">. */
export function SkipLink({
  href = "#main-content",
  children = "Skip to content",
}: {
  href?: string;
  children?: string;
}) {
  return (
    <a
      className="sr-only rounded-md bg-primary text-sm font-medium text-primary-foreground outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:px-4 focus:py-2 focus-visible:ring-2 focus-visible:ring-ring"
      href={href}
    >
      {children}
    </a>
  );
}
