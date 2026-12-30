"use client";

import { cn } from "@receipt-ocr/ui/lib/utils";
import { useEffect, useState } from "react";

/** The desktop "On this page" rail; it marks the section being read. */
export function GuideRail({ entries }: { entries: Array<{ id: string; label: string }> }) {
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    const sections = entries.flatMap(({ id }) => {
      const section = document.getElementById(id)?.closest("section");
      return section ? [{ id, section }] : [];
    });
    // The root is everything above a line 30% down the screen, so a section changes state whenever its
    // top passes the line, even when a fast scroll jumps right over it. The current section is then
    // the last to start above the line.
    const observer = new IntersectionObserver(
      () => {
        const line = window.innerHeight * 0.3;
        const started = sections.filter(
          ({ section }) => section.getBoundingClientRect().top <= line,
        );
        setCurrent(started.at(-1)?.id ?? null);
      },
      { rootMargin: "1000000px 0px -70% 0px" },
    );
    for (const { section } of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [entries]);

  return (
    <nav aria-label="On this page" className="sticky top-24">
      <p className="font-mono text-xs uppercase tracking-[0.22em] text-muted-foreground">
        On this page
      </p>
      <ol className="mt-3 flex flex-col border-l border-border">
        {entries.map(({ id, label }) => {
          const active = id === current;
          return (
            <li key={id}>
              <a
                aria-current={active ? "location" : undefined}
                className={cn(
                  "-ml-px flex min-h-8 items-center rounded-r-sm border-l-2 px-3 py-1 text-sm leading-5 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
                  active
                    ? "border-primary font-medium text-foreground"
                    : "border-transparent text-muted-foreground",
                )}
                href={`#${id}`}
              >
                {label}
              </a>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
