import Link from "next/link";

/** For a sentence in an `Alert`, in its color. */
export function PlanAndBillingLink() {
  return (
    <Link
      className="rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      href="/app/settings/billing"
    >
      Plan and billing
    </Link>
  );
}
