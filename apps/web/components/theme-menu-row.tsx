"use client";

import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from "@receipt-ocr/ui/components/dropdown-menu";
import { THEME_OPTIONS, themeGroupClass, useThemePreference } from "@/components/theme-toggle";
import { setThemePreference, type ThemePreference } from "@/lib/theme";

/**
 * The Theme row of the desktop account menu. Menu radio items, so the menu's own arrow-key
 * navigation reaches them; choosing one keeps the menu open. Its own file, so the public pages'
 * footer toggle doesn't ship the menu code.
 */
export function ThemeMenuRow() {
  const preference = useThemePreference();
  return (
    <div className="flex items-center gap-2 py-1 pr-1 pl-2.5">
      <span aria-hidden="true" className="flex-1 text-sm">
        Theme
      </span>
      <DropdownMenuRadioGroup
        aria-label="Theme"
        className={themeGroupClass}
        onValueChange={(value) => setThemePreference(value as ThemePreference)}
        value={preference ?? "system"}
      >
        {THEME_OPTIONS.map(({ value, label, Icon }) => (
          <DropdownMenuRadioItem
            aria-label={label}
            className="size-8 min-h-0 justify-center rounded-md p-0 pr-0 text-muted-foreground data-checked:bg-background data-checked:text-foreground data-checked:inset-ring data-checked:inset-ring-border data-checked:[&_svg]:text-primary max-md:min-h-0 [&_[data-slot=dropdown-menu-radio-item-indicator]]:hidden"
            key={value}
            title={label}
            value={value}
          >
            <Icon aria-hidden="true" />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </div>
  );
}
