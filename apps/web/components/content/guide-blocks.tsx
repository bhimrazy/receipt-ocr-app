import {
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@receipt-ocr/ui/components/table";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { Button } from "@receipt-ocr/ui/components/button";
import { ArrowRight, Check, ChevronDown, Info, TriangleAlert } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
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
            className="rounded-sm border border-hairline bg-wash px-1 font-mono text-[0.9em] whitespace-nowrap"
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

/** A native disclosure: its content stays in the HTML, and it needs no client JavaScript. */
export function Disclosure({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="group/more rounded-lg border border-border">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-open/more:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

type TableBlock = Extract<GuideBlock, { kind: "table" }>;

function DataTable({ block, id }: { block: TableBlock; id: string }) {
  const lines = block.mobile === "lines";
  const stack = block.mobile === "stack" || lines;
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
                className={cn(
                  "hover:bg-transparent",
                  stack && "max-sm:block max-sm:py-3",
                  lines && "max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-x-4",
                )}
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
                      lines &&
                        (index < 2
                          ? "max-sm:p-0 max-sm:text-base max-sm:leading-6 max-sm:font-semibold"
                          : "max-sm:col-span-full max-sm:p-0 max-sm:pt-1 max-sm:leading-5 max-sm:whitespace-normal max-sm:text-muted-foreground"),
                      block.mobile === "stack" &&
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

/** Numbered steps: a 3 by 2 grid from `sm`; below it a vertical track that ends at the last step. */
function PipelineSteps({ block }: { block: PipelineBlock }) {
  return (
    <ol aria-label={block.label} className="grid sm:grid-cols-3 sm:gap-3" role="list">
      {block.steps.map((step, index) => {
        const number = index + 1;
        return (
          <li
            className="relative max-sm:pl-11 max-sm:not-last:pb-4 max-sm:not-last:before:absolute max-sm:not-last:before:top-7 max-sm:not-last:before:bottom-0 max-sm:not-last:before:left-[13px] max-sm:not-last:before:w-[1.5px] max-sm:not-last:before:bg-border sm:rounded-lg sm:border sm:border-border sm:bg-card sm:p-4"
            key={step.name}
          >
            <span
              aria-hidden
              className="absolute top-0 left-0 flex size-7 items-center justify-center rounded-full border border-border bg-card font-mono text-xs font-semibold tabular-nums sm:hidden"
            >
              {number}
            </span>
            <p className="flex min-h-7 items-center font-mono text-xs font-semibold sm:min-h-0">
              <span aria-hidden className="mr-2 max-sm:hidden">
                {number}
              </span>
              {step.name}
            </p>
            <p className="text-sm leading-5 sm:mt-1">{step.text}</p>
          </li>
        );
      })}
    </ol>
  );
}

type ChecklistBlock = Extract<GuideBlock, { kind: "checklist" }>;

function Checklist({ block, id }: { block: ChecklistBlock; id: string }) {
  return (
    <figure>
      <ul
        aria-labelledby={id}
        className="divide-y divide-border rounded-lg border border-border bg-card px-4"
        role="list"
      >
        {block.items.map((item) => (
          <li className="flex gap-3 py-3 text-sm leading-5" key={item.check}>
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Check aria-hidden className="size-3" strokeWidth={3} />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-0.5 sm:flex-row sm:justify-between">
              <p>
                {item.check} <span className="sr-only">passes</span>
              </p>
              <p className="font-mono text-xs leading-5 text-muted-foreground tabular-nums">
                {item.numbers}
              </p>
            </div>
          </li>
        ))}
      </ul>
      <figcaption className="mt-3 text-sm leading-5 text-muted-foreground" id={id}>
        {block.caption}
      </figcaption>
    </figure>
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
      return (
        <h3 className="-mb-2.5 pt-4 text-lg leading-7 font-semibold md:text-xl">{block.text}</h3>
      );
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
        <div className="flex gap-3 rounded-lg border border-hairline bg-wash p-4 text-base leading-7">
          <Icon
            aria-hidden
            className={cn(
              "mt-1.5 size-4 shrink-0",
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
      return block.collapsed ? (
        <Disclosure
          summary={
            <>
              {block.collapsed}
              <span className="sr-only">: {block.caption}</span>
            </>
          }
        >
          <DataTable block={block} id={id} />
        </Disclosure>
      ) : (
        <DataTable block={block} id={id} />
      );
    case "checklist":
      return <Checklist block={block} id={id} />;
    case "action":
      return (
        <p>
          <Button asChild size="lg">
            <Link href={block.href}>
              {block.label} <ArrowRight aria-hidden className="size-4" />
            </Link>
          </Button>
        </p>
      );
    case "code":
      return block.collapsed ? (
        <Disclosure summary={block.collapsed}>
          <CodeBlock code={block.code} label={block.label} />
        </Disclosure>
      ) : (
        <CodeBlock code={block.code} label={block.label} />
      );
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
