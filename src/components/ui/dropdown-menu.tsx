"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronRightIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";
import { isBaseUIHandlerPrevented, isMenuNavigationKey } from "./selectModel";

interface DropdownMenuContextValue {
  suppressTouchHighlight: boolean;
  onTriggerPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onTriggerPointerCancel: () => void;
  onTriggerBlur: () => void;
  onTriggerKeyDown: () => void;
  onPopupPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPopupPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onPopupKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
}

const DropdownMenuContext = React.createContext<DropdownMenuContextValue | null>(null);

function DropdownMenu({
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Root>) {
  const [suppressTouchHighlight, setSuppressTouchHighlight] = React.useState(false);
  const triggerPointerTypeRef = React.useRef<string>("");

  const onTriggerPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    triggerPointerTypeRef.current = event.pointerType;
  }, []);

  const clearTriggerPointerType = React.useCallback(() => {
    triggerPointerTypeRef.current = "";
  }, []);

  const onPopupPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    setSuppressTouchHighlight(event.pointerType === "touch");
  }, []);

  const onPopupPointerMove = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType !== "touch") {
      setSuppressTouchHighlight(false);
    }
  }, []);

  const onPopupKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (isMenuNavigationKey(event)) {
      setSuppressTouchHighlight(false);
    }
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: MenuPrimitive.Root.ChangeEventDetails) => {
      onOpenChange?.(nextOpen, eventDetails);
      if (nextOpen) {
        const wasTouchTrigger =
          triggerPointerTypeRef.current === "touch" && eventDetails.reason === "trigger-press";
        triggerPointerTypeRef.current = "";
        if (!eventDetails.isCanceled) {
          const isKeyboardOpen =
            eventDetails.reason === "list-navigation" ||
            (typeof KeyboardEvent !== "undefined" && eventDetails.event instanceof KeyboardEvent);
          setSuppressTouchHighlight(!isKeyboardOpen && wasTouchTrigger);
        }
      } else {
        triggerPointerTypeRef.current = "";
      }
    },
    [onOpenChange],
  );

  const handleOpenChangeComplete = React.useCallback(
    (nextOpen: boolean) => {
      onOpenChangeComplete?.(nextOpen);
      if (!nextOpen) {
        setSuppressTouchHighlight(false);
        triggerPointerTypeRef.current = "";
      }
    },
    [onOpenChangeComplete],
  );

  const contextValue = React.useMemo<DropdownMenuContextValue>(
    () => ({
      suppressTouchHighlight,
      onTriggerPointerDown,
      onTriggerPointerCancel: clearTriggerPointerType,
      onTriggerBlur: clearTriggerPointerType,
      onTriggerKeyDown: clearTriggerPointerType,
      onPopupPointerDown,
      onPopupPointerMove,
      onPopupKeyDown,
    }),
    [
      suppressTouchHighlight,
      onTriggerPointerDown,
      clearTriggerPointerType,
      onPopupPointerDown,
      onPopupPointerMove,
      onPopupKeyDown,
    ],
  );

  return (
    <DropdownMenuContext.Provider value={contextValue}>
      <MenuPrimitive.Root
        data-slot="dropdown-menu"
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={handleOpenChangeComplete}
        {...props}
      />
    </DropdownMenuContext.Provider>
  );
}

function DropdownMenuPortal({ ...props }: React.ComponentProps<typeof MenuPrimitive.Portal>) {
  return <MenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />;
}

function DropdownMenuTrigger({
  onPointerDown,
  onPointerCancel,
  onBlur,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Trigger>) {
  const ctx = React.useContext(DropdownMenuContext);

  return (
    <MenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerPointerDown(event);
        }
      }}
      onPointerCancel={(event) => {
        onPointerCancel?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerPointerCancel();
        }
      }}
      onBlur={(event) => {
        onBlur?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerBlur();
        }
      }}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerKeyDown();
        }
      }}
      {...props}
    />
  );
}

type DropdownMenuPositionerProps = Pick<
  React.ComponentProps<typeof MenuPrimitive.Positioner>,
  "side" | "sideOffset" | "align" | "alignOffset" | "collisionPadding"
>;

function DropdownMenuContent({
  className,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 6,
  collisionPadding = 12,
  onPointerDown,
  onPointerMove,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Popup> & DropdownMenuPositionerProps) {
  const ctx = React.useContext(DropdownMenuContext);

  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        data-slot="dropdown-menu-positioner"
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className="z-50"
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          data-touch-modality={ctx?.suppressTouchHighlight ? "" : undefined}
          className={cn(
            "group/dropdown-menu-content z-50 max-h-(--available-height) w-max min-w-(--anchor-width) max-w-[calc(100vw-1.5rem)] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-3xl border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 dark:shadow-xl dark:shadow-black/35 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          onPointerDown={(event) => {
            onPointerDown?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupPointerDown(event);
            }
          }}
          onPointerMove={(event) => {
            onPointerMove?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupPointerMove(event);
            }
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupKeyDown(event);
            }
          }}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof MenuPrimitive.Group>) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset || undefined}
      data-variant={variant}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-2xl px-2.5 py-2 text-left text-sm leading-5 font-normal outline-hidden select-none rtl:text-right group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:bg-popover-accent group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:text-popover-foreground data-inset:ps-8.5 data-[variant=destructive]:text-destructive group-not-data-[touch-modality]/dropdown-menu-content:data-[variant=destructive]:data-highlighted:bg-destructive/10 group-not-data-[touch-modality]/dropdown-menu-content:data-[variant=destructive]:data-highlighted:text-destructive dark:group-not-data-[touch-modality]/dropdown-menu-content:data-[variant=destructive]:data-highlighted:bg-destructive/20 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 data-[variant=destructive]:*:[svg]:text-destructive",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.CheckboxItem> & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      data-inset={inset || undefined}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-2xl px-2.5 py-2 text-left text-sm leading-5 font-normal outline-hidden select-none rtl:text-right group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:bg-popover-accent group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:text-popover-foreground data-inset:ps-8.5 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      checked={checked}
      {...props}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      <span
        className="pointer-events-none flex size-4 shrink-0 items-center justify-center"
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <MenuPrimitive.CheckboxItemIndicator>
          <CheckIcon className="size-4" />
        </MenuPrimitive.CheckboxItemIndicator>
      </span>
    </MenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof MenuPrimitive.RadioGroup>) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.RadioItem> & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      data-inset={inset || undefined}
      className={cn(
        "group/dropdown-menu-item relative flex cursor-default items-center gap-2 rounded-2xl px-2.5 py-2 text-left text-sm leading-5 font-normal outline-hidden select-none rtl:text-right group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:bg-popover-accent group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:text-popover-foreground data-inset:ps-8.5 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      <span
        className="pointer-events-none flex size-4 shrink-0 items-center justify-center"
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon className="size-4" />
        </MenuPrimitive.RadioItemIndicator>
      </span>
    </MenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.GroupLabel> & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.GroupLabel
      data-slot="dropdown-menu-label"
      data-inset={inset || undefined}
      className={cn(
        "px-2.5 py-1.5 text-left text-xs font-semibold tracking-wider text-muted-foreground uppercase rtl:text-right data-inset:ps-8.5",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Separator>) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border/60", className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "ms-auto text-xs tracking-widest text-muted-foreground group-not-data-[touch-modality]/dropdown-menu-content:group-data-highlighted/dropdown-menu-item:text-popover-foreground",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof MenuPrimitive.SubmenuRoot>) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.SubmenuTrigger> & {
  inset?: boolean;
}) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset || undefined}
      className={cn(
        "flex cursor-default items-center gap-2 rounded-2xl px-2.5 py-2 text-left text-sm leading-5 font-normal outline-hidden select-none rtl:text-right group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:bg-popover-accent group-not-data-[touch-modality]/dropdown-menu-content:data-highlighted:text-popover-foreground data-inset:ps-8.5 data-popup-open:bg-popover-accent data-popup-open:text-popover-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ms-auto rtl:rotate-180" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  onPointerDown,
  onPointerMove,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof MenuPrimitive.Popup>) {
  const ctx = React.useContext(DropdownMenuContext);

  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner sideOffset={4} collisionPadding={12} className="z-50">
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-sub-content"
          data-touch-modality={ctx?.suppressTouchHighlight ? "" : undefined}
          className={cn(
            "group/dropdown-menu-content z-50 max-h-(--available-height) w-max max-w-[calc(100vw-1.5rem)] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-3xl border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none duration-100 dark:shadow-xl dark:shadow-black/35 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-closed:overflow-hidden data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
            className,
          )}
          onPointerDown={(event) => {
            onPointerDown?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupPointerDown(event);
            }
          }}
          onPointerMove={(event) => {
            onPointerMove?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupPointerMove(event);
            }
          }}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupKeyDown(event);
            }
          }}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export {
  DropdownMenu,
  DropdownMenuPortal,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
};
