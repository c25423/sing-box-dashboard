import type * as React from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export interface ActionTooltipProps {
  label: string;
  side?: React.ComponentProps<typeof TooltipContent>["side"];
  disabled?: boolean;
  children: React.ReactNode;
}

/**
 * Wraps an icon-only action control in a Base UI tooltip whose trigger is a
 * non-focusable `<span>`, so pointer hover still reveals the label when the
 * inner `<Button>` is disabled (`pointer-events-none`).
 *
 * When used with `<DropdownMenu>` or `<AlertDialog>`, place `<ActionTooltip>`
 * inside the root wrapping only the trigger, and pass `disabled={menuOpen}` for
 * dropdown menus to avoid covering the open popup or triggering on `FocusGuard`s.
 */
export function ActionTooltip({
  label,
  side = "bottom",
  disabled,
  children,
}: ActionTooltipProps) {
  return (
    <Tooltip disabled={disabled}>
      <TooltipTrigger render={<span className="inline-flex shrink-0" />}>
        {children}
      </TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  );
}
