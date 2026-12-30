import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@receipt-ocr/ui/components/table";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Info, TriangleAlert } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { CodeBlock } from "@/components/content/code-block";
import { GuideFigure } from "@/components/content/guide-figures";
import { ScrollRegion } from "@/components/content/scroll-region";
import { parseInline } from "@/lib/content/guide-text";
import type { GuideBlock } from "@/lib/content/types";
import { formatLegalDate } from "@/lib/seo";

/** Visited links keep the primary underline, so visited and unvisited differ by more than shade. */
export const proseLink =
  "rounded-sm text-primary underline decoration-primary decoration-1 underline-offset-[3px] hover:decoration-2 visited:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Outbound links pass no ranking signal; internal links stay followed. */
export const OUTBOUND_REL = "nofollow";

/** Guide text with its marks; `/` links stay in the app, others are plain links in the same tab. */
export function Inline({ text }: { text: string }) {
  return parseInline(text).map((node, index) => {
    switch (node.kind) {
      case "text":
        return node.text;
      case "bold":
        return (
          <strong className="font-semibold" key={index}>
            {node.text}
          </strong>
        );
      case "code":
        return (
          <code
            className="rounded-sm border border-hairline bg-wash px-1 font-mono text-[0.9em]"
            key={index}
          >
            {node.text}
          </code>
        );
      case "link":
        return node.href.startsWith("/") ? (
          <Link className={proseLink} href={node.href} key={index}>
            {node.text}
          </Link>
        ) : (
          <a className={proseLink} href={node.href} key={index} rel={OUTBOUND_REL}>
            {node.text}
          </a>
        );
    }
  });
}

type TableBlock = Extract<GuideBlock, { kind: "table" }>;

function DataTable({ block, id }: { block: TableBlock; id: string }) {
  const stack = block.mobile === "stack";
  const caption = block.checked
    ? `${block.caption} Checked on ${formatLegalDate(block.checked)}.`
    : block.caption;
  const edge = (index: number) =>
    cn(index === 0 && "pl-0", index === block.columns.length - 1 && "pr-0");
  return (
    <figure>
      <ScrollRegion label={caption}>
        {/* Stacked rows change `display`, which drops table semantics in Safari; the roles restore them. */}
        <table
          aria-labelledby={id}
          className={cn("w-full text-sm", stack && "max-sm:block")}
          role={stack ? "table" : undefined}
        >
          <TableHeader className={cn(stack && "max-sm:sr-only")}>
            <TableRow className="hover:bg-transparent" role={stack ? "row" : undefined}>
              {block.columns.map((column, index) => (
                <TableHead
                  className={cn(
                    "h-auto px-3 py-2 align-bottom font-sans text-xs leading-5 font-semibold tracking-normal whitespace-normal normal-case",
                    column.numeric && "text-right",
                    edge(index),
                  )}
                  key={column.header}
                  role={stack ? "columnheader" : undefined}
                  scope="col"
                >
                  {column.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className={cn(stack && "max-sm:block")}>
            {block.rows.map((row) => (
              <TableRow
                className={cn("hover:bg-transparent", stack && "max-sm:block max-sm:py-3")}
                key={row[0]}
                role={stack ? "row" : undefined}
              >
                {row.map((cell, index) => (
                  <TableCell
                    className={cn(
                      "px-3 py-2.5 align-top leading-6",
                      block.columns[index]?.numeric &&
                        "text-right font-mono whitespace-nowrap tabular-nums",
                      edge(index),
                      stack &&
                        (index === 0
                          ? "max-sm:block max-sm:p-0 max-sm:pb-1 max-sm:text-base max-sm:font-semibold"
                          : "max-sm:block max-sm:p-0 max-sm:pt-2 max-sm:text-left max-sm:whitespace-normal max-sm:before:mb-0.5 max-sm:before:block max-sm:before:font-sans max-sm:before:text-xs max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]"),
                    )}
                    data-label={block.columns[index]?.header}
                    key={index}
                    role={stack ? "cell" : undefined}
                  >
                    <Inline text={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </table>
      </ScrollRegion>
      <figcaption className="mt-3 text-sm leading-5 text-muted-foreground" id={id}>
        {caption}
      </figcaption>
    </figure>
  );
}

type PipelineBlock = Extract<GuideBlock, { kind: "pipeline" }>;

/** Numbered steps: a 3 by 2 grid from `sm`, a vertical track below it. */
function PipelineSteps({ block }: { block: PipelineBlock }) {
  return (
    <ol
      aria-label={block.label}
      className="relative grid gap-5 max-sm:before:absolute max-sm:before:top-3 max-sm:before:bottom-3 max-sm:before:left-[13px] max-sm:before:w-[1.5px] max-sm:before:bg-border sm:grid-cols-3 sm:gap-3"
      role="list"
    >
      {block.steps.map((step, index) => {
        const number = index + 1;
        const key = number === block.highlight;
        return (
          <li
            className={cn(
              "relative max-sm:pl-11 sm:rounded-lg sm:border sm:bg-card sm:p-4",
              key ? "sm:border-primary" : "sm:border-border",
            )}
            key={step.name}
          >
            <span
              aria-hidden
              className={cn(
                "absolute top-0 left-0 flex size-7 items-center justify-center rounded-full border bg-card font-mono text-xs font-semibold tabular-nums sm:hidden",
                key ? "border-primary text-primary" : "border-border",
              )}
            >
              {number}
            </span>
            <p className="flex min-h-7 items-center font-mono text-xs font-semibold sm:min-h-0">
              <span aria-hidden className={cn("mr-2 max-sm:hidden", key && "text-primary")}>
                {number}
              </span>
              {step.name}
            </p>
            <p className="mt-1 text-sm leading-5">{step.text}</p>
          </li>
        );
      })}
    </ol>
  );
}

/** One body block; `id` is unique on the page. */
export function GuideBlockView({ block, id }: { block: GuideBlock; id: string }) {
  switch (block.kind) {
    case "p":
      return (
        <p>
          <Inline text={block.text} />
        </p>
      );
    case "h3":
      return <h3 className="pt-3 text-lg leading-7 font-semibold md:text-xl">{block.text}</h3>;
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List
          className={cn(
            "flex flex-col gap-2 pl-[1.5em] marker:text-muted-foreground",
            block.ordered ? "list-decimal" : "list-disc",
          )}
        >
          {block.items.map((item) => (
            <li className="pl-1" key={item}>
              <Inline text={item} />
            </li>
          ))}
        </List>
      );
    }
    case "callout": {
      const Icon = block.tone === "caution" ? TriangleAlert : Info;
      return (
        <div className="flex gap-3 rounded-lg border border-hairline bg-wash p-4 text-sm leading-6">
          <Icon
            aria-hidden
            className={cn(
              "mt-1 size-4 shrink-0",
              block.tone === "caution" ? "text-warning" : "text-primary",
            )}
          />
          <p>
            {block.title ? <strong className="font-semibold">{block.title} </strong> : null}
            <Inline text={block.text} />
          </p>
        </div>
      );
    }
    case "table":
      return <DataTable block={block} id={id} />;
    case "code":
      return <CodeBlock code={block.code} label={block.label} />;
    case "pipeline":
      return <PipelineSteps block={block} />;
    case "figure":
      return <GuideFigure block={block} caption={<Inline text={block.caption} />} />;
    case "image":
      return (
        <Image
          alt={block.alt}
          className="h-auto max-w-full rounded-lg border border-border bg-card"
          height={block.height}
          src={block.src}
          width={block.width}
        />
      );
  }
}
