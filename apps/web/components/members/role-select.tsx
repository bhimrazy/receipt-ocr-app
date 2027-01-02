"use client";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@receipt-ocr/ui/components/select";
import { notify } from "@receipt-ocr/ui/components/toast";
import { useState } from "react";
import { rolesFor, type Role } from "./roles";

export function inviteUrl(id: string) {
  return `${window.location.origin}/accept-invitation/${id}`;
}

/**
 * Copies a link and remembers which one for two seconds, for a "Copied" label (render it in an
 * `aria-live` span so it is announced). A refused copy says so; the label alone would just not change.
 */
export function useCopyLink() {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  async function copy(key: string, link: string) {
    try {
      await navigator.clipboard.writeText(link);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
    } catch {
      setCopiedKey(null);
      notify.error("Couldn't copy the link", {
        description: "Your browser didn't allow it. Try again, or select the link and copy it.",
        id: "copy-link",
      });
    }
  }
  return { copiedKey, copy };
}

export function RoleSelect({
  viewer,
  value,
  onChange,
  disabled,
  ariaLabel,
  id,
}: {
  /** Whoever is choosing: the list holds the roles they may give. */
  viewer: Role;
  value: Role;
  onChange: (role: Role) => void;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
}) {
  const roles = rolesFor(viewer);
  return (
    <Select
      disabled={disabled}
      items={roles}
      onValueChange={(next) => next && onChange(next as Role)}
      value={value}
    >
      <SelectTrigger aria-label={ariaLabel} className="w-32" id={id}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent
        align="end"
        alignItemWithTrigger={false}
        className="w-72 max-w-[calc(100vw-2rem)]"
      >
        {roles.map((role) => (
          <SelectItem key={role.value} value={role.value}>
            <span className="flex flex-col gap-0.5 whitespace-normal">
              <span className="font-medium">{role.label}</span>
              <span className="text-xs text-muted-foreground">{role.description}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
