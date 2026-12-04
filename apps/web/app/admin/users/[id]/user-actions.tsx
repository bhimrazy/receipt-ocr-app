"use client";

import { settleAction } from "@/lib/api-request";
import { withStepUp } from "@/components/step-up/step-up";
import { clearSharedFiles } from "@/lib/share-target";
import type { PlanTable } from "@receipt-ocr/core/plans";
import { Button } from "@receipt-ocr/ui/components/button";
import { ConfirmDialog, type ConfirmDialogProps } from "@receipt-ocr/ui/components/confirm-dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@receipt-ocr/ui/components/select";
import { notify } from "@receipt-ocr/ui/components/toast";
import { Ban, KeyRound, LogIn, MailCheck, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { formatDateTime } from "@/lib/format";
import { allowance, allowanceOwner } from "@/lib/plan-copy";
import {
  banUserAction,
  deleteUserAction,
  impersonateUserAction,
  resendVerificationAction,
  resetTwoFactorAction,
  setPlanAction,
  setRoleAction,
  unbanUserAction,
  type ActionResult,
} from "../../actions";

export type ActionUser = {
  id: string;
  email: string;
  role: string;
  plan: string;
  banned: boolean;
  banExpires: string | null;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  passkeys: number;
  /** Workspaces only this user belongs to: deleted with them. */
  soloWorkspaces: number;
};

type Confirm = Omit<ConfirmDialogProps, "open" | "onOpenChange">;

const PLAN_ITEMS = [
  { value: "free", label: "Free" },
  { value: "pro", label: "Pro" },
];
const ROLE_ITEMS = [
  { value: "user", label: "User" },
  { value: "admin", label: "Admin" },
];
const BAN_LENGTHS = [
  { value: "1", label: "1 day" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "", label: "Until lifted" },
];

const n = (value: number) => value.toLocaleString("en-US");
const plural = (count: number, one: string) => `${n(count)} ${one}${count === 1 ? "" : "s"}`;

/**
 * Toast on success; the error string keeps a dialog open and shows inline. No `success` when the
 * action redirects out of the admin panel, where the toast would be lost.
 */
async function runAdminAction(
  call: () => Promise<ActionResult>,
  success?: string,
): Promise<string | void> {
  const result = await withStepUp(() => settleAction(call()));
  if (!result.ok) return result.error;
  if (success) notify.success(success);
}

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function AccountControls({
  user,
  plans,
  isSelf,
}: {
  user: ActionUser;
  plans: PlanTable;
  isSelf: boolean;
}) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [open, setOpen] = useState(false);
  const ask = (next: Confirm) => {
    setConfirm(next);
    setOpen(true);
  };
  const who = user.email;

  return (
    <>
      <div className="divide-y divide-border">
        <Row
          hint={`A comp, separate from any subscription: Pro here puts every workspace they own on Pro. ${plural(plans[user.plan as "free" | "pro"]?.workspaces ?? 0, "owned workspace")}.`}
          label="Plan"
        >
          <Select
            items={PLAN_ITEMS}
            onValueChange={(next) => {
              if (!next || next === user.plan) return;
              const limits = plans[next as "free" | "pro"];
              ask({
                title: `Move ${who} to the ${next === "pro" ? "Pro" : "Free"} plan?`,
                description:
                  next === "pro"
                    ? `Every workspace they own goes on Pro (${allowance(limits)}, ${allowanceOwner(limits)}) and they can own ${n(limits.workspaces)} ${limits.workspaces === 1 ? "workspace" : "workspaces"}. This applies to their next upload. Nobody is charged, and no webhook can undo it.`
                    : `Their workspaces go back to Free unless they have their own subscription: ${allowance(limits)}, ${allowanceOwner(limits)}, and ${n(limits.workspaces)} owned ${limits.workspaces === 1 ? "workspace" : "workspaces"}. Paid subscriptions aren't touched.`,
                confirmLabel: "Change plan",
                onConfirm: () =>
                  runAdminAction(
                    () => setPlanAction({ userId: user.id, plan: next }),
                    `Moved ${who} to ${next === "pro" ? "Pro" : "Free"}`,
                  ),
              });
            }}
            value={user.plan}
          >
            <SelectTrigger aria-label="Plan" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {PLAN_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>

        <Row
          hint={
            isSelf
              ? "You can't change your own role."
              : "Admins can see every account and use this panel."
          }
          label="Role"
        >
          <Select
            disabled={isSelf}
            items={ROLE_ITEMS}
            onValueChange={(next) => {
              if (!next || next === user.role) return;
              const toAdmin = next === "admin";
              ask({
                title: toAdmin ? `Make ${who} an admin?` : `Remove admin access for ${who}?`,
                description: toAdmin
                  ? "They can see every user and workspace, ban people, change limits and sign in as other users."
                  : "They lose access to this panel. Their account and receipts stay as they are.",
                confirmLabel: toAdmin ? "Make admin" : "Remove admin access",
                destructive: !toAdmin,
                onConfirm: () =>
                  runAdminAction(
                    () => setRoleAction({ userId: user.id, role: next as "user" | "admin" }),
                    toAdmin ? `Made ${who} an admin` : `Removed admin access for ${who}`,
                  ),
              });
            }}
            value={user.role === "admin" ? "admin" : "user"}
          >
            <SelectTrigger aria-label="Role" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              {ROLE_ITEMS.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Row>

        <Row
          hint={
            user.emailVerified
              ? "They confirmed their email address."
              : "They haven't opened the link in the verification email yet."
          }
          label={user.emailVerified ? "Email verified" : "Email not verified"}
        >
          {user.emailVerified ? (
            <MailCheck aria-hidden="true" className="size-5 text-primary" />
          ) : (
            <Button
              onClick={() =>
                ask({
                  title: `Send a new verification email to ${who}?`,
                  description: "The old link stops working. The new one is valid for one hour.",
                  confirmLabel: "Send email",
                  onConfirm: () =>
                    runAdminAction(
                      () => resendVerificationAction({ userId: user.id }),
                      `Sent a verification email to ${who}`,
                    ),
                })
              }
              size="sm"
              variant="outline"
            >
              Resend verification email
            </Button>
          )}
        </Row>
      </div>

      {confirm ? <ConfirmDialog onOpenChange={setOpen} open={open} {...confirm} /> : null}
    </>
  );
}

export function DangerZone({ user, isSelf }: { user: ActionUser; isSelf: boolean }) {
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [open, setOpen] = useState(false);
  const [banOpen, setBanOpen] = useState(false);
  const [banDays, setBanDays] = useState("7");
  const [impersonateOpen, setImpersonateOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const ask = (next: Confirm) => {
    setConfirm(next);
    setOpen(true);
  };
  const who = user.email;
  const blockedReason = isSelf
    ? "This is your own account."
    : user.role === "admin"
      ? "Remove their admin role first."
      : null;

  return (
    <>
      <div className="divide-y divide-border">
        <Row
          hint={
            blockedReason ??
            "See the app as they see it. Everything you do runs as them. Your reason is recorded."
          }
          label="Sign in as this user"
        >
          <Button
            disabled={Boolean(blockedReason) || user.banned}
            onClick={() => setImpersonateOpen(true)}
            size="sm"
            variant="outline"
          >
            <LogIn aria-hidden="true" />
            Sign in as user
          </Button>
        </Row>

        <Row
          hint={
            isSelf
              ? "Manage yours in Settings → Security in the app."
              : user.twoFactorEnabled || user.passkeys > 0
                ? `${[user.twoFactorEnabled ? "Authenticator app" : null, user.passkeys > 0 ? `${user.passkeys} passkey${user.passkeys === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ")}. Reset only after checking who is asking; it also signs them out everywhere.`
                : "Off for this user."
          }
          label="Two-step sign-in"
        >
          <Button
            disabled={isSelf || (!user.twoFactorEnabled && user.passkeys === 0)}
            onClick={() => setResetOpen(true)}
            size="sm"
            variant="outline"
          >
            <KeyRound aria-hidden="true" />
            Reset 2FA
          </Button>
        </Row>

        {user.banned ? (
          <Row
            hint={
              user.banExpires
                ? `Banned until ${formatDateTime(user.banExpires)}.`
                : "Banned until someone lifts the ban."
            }
            label="Lift the ban"
          >
            <Button
              onClick={() =>
                ask({
                  title: `Lift the ban on ${who}?`,
                  description: "They can sign in again straight away.",
                  confirmLabel: "Lift ban",
                  onConfirm: () =>
                    runAdminAction(
                      () => unbanUserAction({ userId: user.id }),
                      `Lifted the ban on ${who}`,
                    ),
                })
              }
              size="sm"
              variant="outline"
            >
              <ShieldCheck aria-hidden="true" />
              Lift ban
            </Button>
          </Row>
        ) : (
          <Row
            hint={blockedReason ?? "Signs them out now and blocks sign-in."}
            label="Ban this user"
          >
            <Button
              disabled={Boolean(blockedReason)}
              onClick={() => setBanOpen(true)}
              size="sm"
              variant="destructive"
            >
              <Ban aria-hidden="true" />
              Ban user
            </Button>
          </Row>
        )}

        <Row
          hint={
            isSelf
              ? "Delete your own account from Settings in the app."
              : (blockedReason ?? "Removes the account for good. You type their email to confirm.")
          }
          label="Delete this user"
        >
          <Button
            disabled={Boolean(blockedReason)}
            onClick={() =>
              ask({
                title: `Delete ${who}?`,
                description:
                  `This deletes their account and sessions` +
                  (user.soloWorkspaces > 0
                    ? `, and the ${user.soloWorkspaces === 1 ? "workspace" : `${user.soloWorkspaces} workspaces`} only they belong to, with every receipt and image in ${user.soloWorkspaces === 1 ? "it" : "them"}`
                    : "") +
                  ". Receipts they added to shared workspaces stay there. This can't be undone.",
                confirmLabel: "Delete user",
                confirmText: who,
                destructive: true,
                onConfirm: (typed) =>
                  runAdminAction(
                    () => deleteUserAction({ userId: user.id, confirm: typed }),
                    `Deleted ${who}`,
                  ),
              })
            }
            size="sm"
            variant="destructive"
          >
            <Trash2 aria-hidden="true" />
            Delete user
          </Button>
        </Row>
      </div>

      {confirm ? <ConfirmDialog onOpenChange={setOpen} open={open} {...confirm} /> : null}

      <ReasonDialog
        confirmLabel="Ban user"
        description="They're signed out on every device now and can't sign in until the ban ends or you lift it."
        destructive
        minLength={3}
        onOpenChange={setBanOpen}
        onSubmit={(reason) =>
          runAdminAction(
            () =>
              banUserAction({
                userId: user.id,
                reason,
                days: banDays ? (Number(banDays) as 1 | 7 | 30) : null,
              }),
            `Banned ${who}`,
          )
        }
        open={banOpen}
        reasonHint="Kept in the audit log. The user isn't shown this."
        reasonLabel="Reason"
        title={`Ban ${who}?`}
      >
        <fieldset>
          <legend className="mb-2 text-sm font-medium">How long</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {BAN_LENGTHS.map((length) => (
              <label className="relative" key={length.label}>
                <input
                  checked={banDays === length.value}
                  className="peer sr-only"
                  name="ban-length"
                  onChange={() => setBanDays(length.value)}
                  type="radio"
                  value={length.value}
                />
                <span className="flex min-h-11 cursor-pointer items-center justify-center rounded-lg border border-input px-2 text-sm transition peer-checked:border-primary peer-checked:bg-primary/10 peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring md:min-h-9">
                  {length.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </ReasonDialog>

      <ReasonDialog
        confirmLabel="Reset 2FA"
        description="Removes their authenticator app, passkeys and trusted devices, and signs them out everywhere. They're emailed, and can turn it on again after signing in with their password. You never see their codes."
        destructive
        minLength={10}
        onOpenChange={setResetOpen}
        onSubmit={(reason) =>
          runAdminAction(
            () => resetTwoFactorAction({ userId: user.id, reason }),
            `Reset two-step sign-in for ${who}`,
          )
        }
        open={resetOpen}
        reasonHint="Kept in the audit log. For example: the support request, and how you checked it was them."
        reasonLabel="Why are you resetting it?"
        title={`Reset two-step sign-in for ${who}?`}
      />

      <ReasonDialog
        confirmLabel="Sign in as user"
        description="You'll leave the admin panel and use the app as this user until you select Stop impersonating in the banner."
        minLength={10}
        onOpenChange={setImpersonateOpen}
        onSubmit={(reason) =>
          runAdminAction(() =>
            clearSharedFiles().then(() => impersonateUserAction({ userId: user.id, reason })),
          )
        }
        open={impersonateOpen}
        reasonHint="Kept in the audit log with the start and end time. For example: the support request you are answering."
        reasonLabel="Why do you need to sign in as them?"
        title={`Sign in as ${who}?`}
      />
    </>
  );
}
