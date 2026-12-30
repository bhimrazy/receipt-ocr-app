import { Card } from "@receipt-ocr/ui/components/card";
import { ScrollRegion } from "@/components/content/scroll-region";

/** Text, JSON or CSV under a file-name bar; long lines scroll inside the card, never the page. */
export function CodeBlock({
  label,
  code,
  className,
}: {
  label: string;
  code: string;
  /** For the scrolling box, such as a max height. */
  className?: string;
}) {
  return (
    <Card className="overflow-hidden">
      <p className="border-b border-border px-5 py-3 font-mono text-xs text-muted-foreground">
        {label}
      </p>
      <ScrollRegion className={className} label={label}>
        <pre className="w-max min-w-full p-5 font-mono text-xs leading-6 text-foreground">
          {code}
        </pre>
      </ScrollRegion>
    </Card>
  );
}
