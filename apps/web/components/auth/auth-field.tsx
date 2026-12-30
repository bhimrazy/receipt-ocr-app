import { Input } from "@receipt-ocr/ui/components/input";
import { cn } from "@receipt-ocr/ui/lib/utils";
import { CircleAlert, CircleCheck, Info } from "lucide-react";

// Server-safe on purpose: AuthLayout and the server pages import these constants and components.

/** A card from `sm` up; below it the form fills the screen like a native sign-in screen. */
export const authCardClass =
  "w-full min-w-0 sm:rounded-2xl sm:bg-card/85 sm:px-8 sm:py-7 sm:shadow-2xl sm:shadow-black/40 sm:light:shadow-float sm:ring-1 sm:ring-border sm:backdrop-blur-xl";

/** The "New here? / Already have an account?" row closing a card; its 44px link sets the padding. */
export const authFooterClass =
  "mt-3 border-t border-border pt-2 text-center text-sm text-muted-foreground sm:mt-5";

export const authLinkClass =
  "rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function AuthHeading({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="text-center sm:text-left">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children ? (
        <p className="mt-2 text-balance text-sm leading-6 text-muted-foreground sm:text-pretty">
          {children}
        </p>
      ) : null}
    </div>
  );
}

export type AuthFieldProps = React.ComponentProps<"input"> & {
  ref?: React.Ref<HTMLInputElement>;
  id: string;
  label: string;
  hint?: React.ReactNode;
  aside?: React.ReactNode;
  /** What is wrong with this field, shown under it. */
  error?: React.ReactNode;
};

export function FieldShell({
  id,
  label,
  hint,
  aside,
  children,
}: Pick<AuthFieldProps, "id" | "hint" | "aside"> & {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label className="text-sm font-medium text-foreground" htmlFor={id}>
          {label}
        </label>
        {aside}
      </div>
      {children}
      {hint ? (
        <div className="text-xs leading-5 text-muted-foreground" id={`${id}-hint`}>
          {hint}
        </div>
      ) : null}
    </div>
  );
}

export function AuthField({ id, label, hint, aside, error, className, ...props }: AuthFieldProps) {
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <FieldShell aside={aside} hint={hint} id={id} label={label}>
      <Input
        aria-describedby={describedBy || undefined}
        aria-invalid={error ? true : undefined}
        className={cn("h-11", className)}
        id={id}
        {...props}
      />
      {error ? <AuthError id={`${id}-error`}>{error}</AuthError> : null}
    </FieldShell>
  );
}

/** Email input with the attributes phones and password managers need. */
export function EmailField(props: Omit<AuthFieldProps, "type">) {
  return (
    <AuthField
      autoCapitalize="none"
      autoComplete="email"
      inputMode="email"
      spellCheck={false}
      type="email"
      {...props}
    />
  );
}

export function AuthError({
  children,
  className,
  id,
}: {
  children: React.ReactNode;
  className?: string;
  /** For a field's `aria-describedby`. */
  id?: string;
}) {
  return (
    <div
      id={id}
      className={cn(
        "flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-left text-sm leading-5 text-destructive ring-1 ring-inset ring-destructive/30",
        className,
      )}
      role="alert"
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/** Ends a refusal that can be wrong. Empty without a support address to write to. */
export function MistakeHelp({ supportEmail }: { supportEmail?: string }) {
  if (!supportEmail) return null;
  return (
    <>
      Is this a mistake?{" "}
      <a
        className={cn(authLinkClass, "text-destructive underline")}
        href={`mailto:${supportEmail}`}
      >
        Contact support
      </a>
      .
    </>
  );
}

/** `success` confirms something that just happened; `info` explains what this page is for. */
export function AuthNotice({
  children,
  className,
  kind = "success",
}: {
  children: React.ReactNode;
  className?: string;
  kind?: "success" | "info";
}) {
  const Icon = kind === "success" ? CircleCheck : Info;
  return (
    <div
      className={cn(
        "flex items-start gap-2 rounded-lg px-3 py-2 text-left text-sm leading-5 ring-1 ring-inset",
        kind === "success"
          ? "bg-primary/10 text-primary ring-primary/30"
          : "bg-secondary text-foreground ring-border [&>svg]:text-primary",
        className,
      )}
      role="status"
    >
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

/** "or" rule between the provider buttons and the email form. */
export function AuthDivider({ children }: { children: React.ReactNode }) {
  return (
    <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground short:my-3">
      <span aria-hidden className="h-px flex-1 bg-border" />
      {children}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </div>
  );
}

/**
 * Card for a single message with one or two actions: check your email, link expired, invite
 * cannot be used. `tone` picks the icon badge colour.
 */
export function AuthMessage({
  icon: Icon,
  tone = "primary",
  title,
  children,
  actions,
  footer,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  tone?: "primary" | "warning" | "destructive";
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  /** The card's closing row (`authFooterClass`). */
  footer?: React.ReactNode;
}) {
  return (
    <div className={authCardClass}>
      <span
        className={cn(
          "mb-5 flex size-11 items-center justify-center rounded-xl ring-1 ring-inset",
          tone === "primary" && "bg-primary/10 text-primary ring-primary/25",
          tone === "warning" && "bg-warning/10 text-warning ring-warning/25",
          tone === "destructive" && "bg-destructive/10 text-destructive ring-destructive/25",
        )}
      >
        <Icon aria-hidden className="size-5" />
      </span>
      <h1 className="text-2xl font-semibold tracking-tight focus:outline-none" tabIndex={-1}>
        {title}
      </h1>
      <div className="mt-3 flex flex-col gap-3 text-pretty text-sm leading-6 text-muted-foreground">
        {children}
      </div>
      {actions ? <div className="mt-6 flex flex-col gap-2.5">{actions}</div> : null}
      {footer}
    </div>
  );
}
