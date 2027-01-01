"use client";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@receipt-ocr/ui/components/dropdown-menu";
import {
  Drawer,
  DrawerAction,
  DrawerContent,
  DrawerDescription,
  DrawerGroup,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@receipt-ocr/ui/components/drawer";
import { notify } from "@receipt-ocr/ui/components/toast";
import { cn } from "@receipt-ocr/ui/lib/utils";
import {
  ChevronsUpDown,
  CircleHelp,
  Cookie,
  Loader2,
  LogOut,
  Settings,
  ShieldCheck,
  SunMoon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { InstallAppMenuItem, InstallAppSheetAction } from "@/components/install-offer";
import { useInstallAction } from "@/components/use-install-action";
import { useSignOut } from "@/components/use-sign-out";
import { ThemeMenuRow } from "@/components/theme-menu-row";
import { ThemeToggle } from "@/components/theme-toggle";
import { CreateWorkspaceDialog, WorkspaceList } from "@/components/workspace-switcher";
import { OPEN_UPGRADE } from "@/components/upgrade/upgrade-trigger";
import { avatarUrl } from "@/lib/avatar";
import { openConsentSettingsFrom } from "@/lib/consent/store";
import { openSupportWidget } from "@/lib/support-widget";
import type { WorkspaceOption } from "@/lib/workspaces";

export type MenuUser = { name: string | null; email: string; image: string | null };

function Avatar({ user, className }: { user: MenuUser; className?: string }) {
  const initial = (user.name?.trim() || user.email || "?").charAt(0).toUpperCase();
  const image = avatarUrl(user.image);
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary/15 font-mono text-sm font-semibold text-primary",
        className,
      )}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small avatar on the provider's CDN
        <img alt="" className="size-full object-cover" src={image} />
      ) : (
        initial
      )}
    </span>
  );
}

function SignOutIcon({ pending }: { pending: boolean }) {
  return pending ? (
    <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
  ) : (
    <LogOut aria-hidden="true" />
  );
}

/** A one-tap action with no form, so its failure is an error toast. */
const signOutFailed = (message: string) =>
  notify.error("Couldn't sign out", { description: message, id: "sign-out" });

/** After the menu or sheet has closed, so it doesn't take focus back from the form. */
const openHelp = (returnFocus: HTMLElement | null) =>
  setTimeout(() => openSupportWidget("getting-started", { returnFocus }), 0);

/**
 * Desktop account menu at the foot of the sidebar. The server layout passes the user, so
 * there's no loading flash. Pro is offered by the meter above it, never here. `showHelp` needs
 * `SupportWidget` on the page.
 */
export function UserMenu({
  user,
  showAdmin,
  showHelp = false,
}: {
  user: MenuUser;
  showAdmin: boolean;
  showHelp?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const signOut = useSignOut(signOutFailed, () => setOpen(false));
  const triggerRef = useRef<HTMLButtonElement>(null);
  const install = useInstallAction("menu", null);

  return (
    <>
      <DropdownMenu onOpenChange={setOpen} open={open}>
        <DropdownMenuTrigger
          ref={triggerRef}
          aria-label="Account menu"
          className="flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition outline-none hover:bg-wash focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-wash"
        >
          <Avatar className="size-8" user={user} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {user.name || "Your account"}
            </span>
            <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60 max-w-[calc(100vw-2rem)]" side="top">
          <div className="px-2.5 py-2">
            <p className="truncate text-sm font-medium">{user.name || "Your account"}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem render={<Link href="/app/settings" />}>
            <Settings aria-hidden="true" />
            Settings
          </DropdownMenuItem>
          {showAdmin ? (
            <DropdownMenuItem render={<Link href="/admin" />}>
              <ShieldCheck aria-hidden="true" />
              Admin
            </DropdownMenuItem>
          ) : null}
          {install.path ? <InstallAppMenuItem onSelect={install.start} /> : null}
          <ThemeMenuRow />
          <DropdownMenuItem onClick={() => openConsentSettingsFrom(triggerRef.current)}>
            <Cookie aria-hidden="true" />
            Cookie settings
          </DropdownMenuItem>
          {showHelp ? (
            <DropdownMenuItem onClick={() => openHelp(triggerRef.current)}>
              <CircleHelp aria-hidden="true" />
              Help and feedback
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            closeOnClick={false}
            disabled={signOut.pending}
            onClick={signOut.signOut}
          >
            <SignOutIcon pending={signOut.pending} />
            {signOut.pending ? "Signing out…" : "Sign out"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {install.guide}
    </>
  );
}

const OPEN_ACCOUNT_SHEET = "account-sheet:open";

/** The workspace name in the phone app bar; opens the account sheet, which lists the workspaces. */
export function WorkspaceNameButton({ children }: { children: React.ReactNode }) {
  return (
    <button
      aria-haspopup="dialog"
      className="max-w-full truncate rounded-md px-1 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      onClick={() => window.dispatchEvent(new Event(OPEN_ACCOUNT_SHEET))}
      type="button"
    >
      {children}
    </button>
  );
}

/**
 * The phone account sheet behind the avatar in the top bar: who's signed in, the workspace
 * (switch or create), today's usage, Admin for platform admins, and sign out. A sheet rather
 * than a dropdown so every row is a full-width thumb target.
 */
export function AccountSheet({
  user,
  showAdmin,
  showHelp = false,
  workspace,
  usage,
}: {
  user: MenuUser;
  showAdmin: boolean;
  /** Needs `SupportWidget` on the page. */
  showHelp?: boolean;
  /** Omitted in the admin shell, which has no active workspace of its own. */
  workspace?: {
    activeId: string;
    canCreate: boolean;
    planNote: string;
    comparePlans: boolean;
    workspaces: WorkspaceOption[];
  };
  /** The usage meter, rendered by the server layout. */
  usage?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const close = () => setOpen(false);
  const signOut = useSignOut(signOutFailed, close);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const install = useInstallAction("menu", null);
  const themeLabel = useId();

  // The meter's upgrade button sits in this sheet: close it and leave focus to the modal.
  const handingOff = useRef(false);
  useEffect(() => {
    const openSheet = () => setOpen(true);
    const handOff = () => {
      handingOff.current = true;
      setOpen(false);
    };
    window.addEventListener(OPEN_ACCOUNT_SHEET, openSheet);
    window.addEventListener(OPEN_UPGRADE, handOff);
    return () => {
      window.removeEventListener(OPEN_ACCOUNT_SHEET, openSheet);
      window.removeEventListener(OPEN_UPGRADE, handOff);
    };
  }, []);

  return (
    <>
      <Drawer
        onOpenChange={(next) => {
          if (next) handingOff.current = false;
          setOpen(next);
        }}
        open={open}
      >
        <DrawerTrigger
          ref={triggerRef}
          aria-label="Account and workspace"
          className="flex size-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:opacity-80"
        >
          <Avatar className="size-9 border border-border" user={user} />
        </DrawerTrigger>
        <DrawerContent finalFocus={() => !handingOff.current}>
          <DrawerHeader className="flex-row items-center gap-3">
            <Avatar className="size-10" user={user} />
            <div className="min-w-0">
              <DrawerTitle className="truncate">{user.name || "Your account"}</DrawerTitle>
              <DrawerDescription className="truncate">{user.email}</DrawerDescription>
            </div>
          </DrawerHeader>
          {workspace ? (
            <WorkspaceList
              {...workspace}
              onCreate={() => {
                close();
                setCreateOpen(true);
              }}
              onSwitched={close}
            />
          ) : null}
          {usage ? (
            <div
              className="border-t border-border px-4 py-3"
              onClick={(event) => {
                // The page may hold the link (`LeaveGuard`), and the sheet would still cover it.
                if (event.target instanceof Element && event.target.closest("a")) close();
              }}
            >
              {usage}
            </div>
          ) : null}
          <DrawerGroup>
            {showAdmin ? (
              <DrawerAction onClick={close} render={<Link href="/admin" />}>
                <ShieldCheck aria-hidden="true" />
                Admin
              </DrawerAction>
            ) : null}
            {install.path ? (
              <InstallAppSheetAction
                onSelect={() => {
                  close();
                  void install.start();
                }}
              />
            ) : null}
            <div className="flex min-h-12 items-center gap-3 pr-1 pl-3 text-sm font-medium">
              <SunMoon aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
              <span className="flex-1" id={themeLabel}>
                Theme
              </span>
              <ThemeToggle aria-labelledby={themeLabel} />
            </div>
            <DrawerAction
              onClick={() => {
                close();
                openConsentSettingsFrom(triggerRef.current);
              }}
            >
              <Cookie aria-hidden="true" />
              Cookie settings
            </DrawerAction>
            {showHelp ? (
              <DrawerAction
                onClick={() => {
                  close();
                  openHelp(triggerRef.current);
                }}
              >
                <CircleHelp aria-hidden="true" />
                Help and feedback
              </DrawerAction>
            ) : null}
            <DrawerAction disabled={signOut.pending} onClick={signOut.signOut}>
              <SignOutIcon pending={signOut.pending} />
              {signOut.pending ? "Signing out…" : "Sign out"}
            </DrawerAction>
          </DrawerGroup>
        </DrawerContent>
      </Drawer>
      {workspace ? <CreateWorkspaceDialog onOpenChange={setCreateOpen} open={createOpen} /> : null}
      {install.guide}
    </>
  );
}
