"use client";

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";
import {
  isBaseUIHandlerPrevented,
  isSelectNavigationKey,
  isStationaryOpenMouseMove,
  shouldShowHighlightOnOpen,
  type PointerPosition,
  type SelectOpenIntent,
  type SelectWidth,
} from "./selectModel";

const TRIGGER_OPEN_KEYS = new Set(["ArrowDown", "ArrowUp", "Enter", " "]);

interface SelectContextValue {
  width: SelectWidth;
  highlightVisible: boolean;
  onTriggerKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onTriggerBlur: () => void;
  onTriggerPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onTriggerPointerCancel: () => void;
  onPopupKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  onPopupPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onPopupPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onPopupPointerLeave: (event: React.PointerEvent<HTMLElement>) => void;
  onItemPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
  onItemPointerMove: (event: React.PointerEvent<HTMLElement>) => void;
  onItemMouseMove: (event: React.MouseEvent<HTMLElement>) => void;
}

const SelectContext = React.createContext<SelectContextValue | null>(null);

function collectSelectItems(
  children: React.ReactNode,
  map: Record<string, React.ReactNode>,
): void {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement<{ value?: unknown; children?: React.ReactNode }>(child)) {
      return;
    }
    if (child.type === SelectItem && typeof child.props.value === "string") {
      map[child.props.value] = child.props.children;
      return;
    }
    if (child.props.children !== undefined) {
      collectSelectItems(child.props.children, map);
    }
  });
}

type SelectProps = Omit<
  React.ComponentProps<typeof SelectPrimitive.Root<string>>,
  "onValueChange"
> & {
  width?: SelectWidth;
  onValueChange?: (
    value: string,
    eventDetails: SelectPrimitive.Root.ChangeEventDetails,
  ) => void;
};

function Select({
  children,
  items,
  width = "fit",
  onValueChange,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: SelectProps) {
  const [highlightVisible, setHighlightVisible] = React.useState(false);
  const openIntentRef = React.useRef<SelectOpenIntent | null>(null);
  const lastPointerTypeRef = React.useRef<string>("");
  const pendingOpenPointerPosRef = React.useRef<PointerPosition | null>(null);
  const openPointerPosRef = React.useRef<PointerPosition | null>(null);

  const resolvedItems = React.useMemo(() => {
    if (items !== undefined) {
      return items;
    }
    const collected = Object.create(null) as Record<string, React.ReactNode>;
    collectSelectItems(children, collected);
    return Object.keys(collected).length > 0 ? collected : undefined;
  }, [items, children]);

  const onTriggerKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      TRIGGER_OPEN_KEYS.has(event.key)
    ) {
      openIntentRef.current = "keyboard";
      pendingOpenPointerPosRef.current = null;
    }
  }, []);

  const onTriggerBlur = React.useCallback(() => {
    openIntentRef.current = null;
    pendingOpenPointerPosRef.current = null;
  }, []);

  const onTriggerPointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) {
      return;
    }
    openIntentRef.current = "pointer";
    lastPointerTypeRef.current = event.pointerType;
    pendingOpenPointerPosRef.current = { x: event.clientX, y: event.clientY };
  }, []);

  const onTriggerPointerCancel = React.useCallback(() => {
    openIntentRef.current = null;
    pendingOpenPointerPosRef.current = null;
  }, []);

  const onPopupKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLElement>) => {
    if (isSelectNavigationKey(event)) {
      setHighlightVisible(true);
    }
  }, []);

  const handlePointerDown = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    lastPointerTypeRef.current = event.pointerType;
    if (event.pointerType === "touch") {
      setHighlightVisible(false);
    }
  }, []);

  const recordPointerType = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    lastPointerTypeRef.current = event.pointerType;
  }, []);

  const onPopupPointerLeave = React.useCallback((event: React.PointerEvent<HTMLElement>) => {
    openPointerPosRef.current = null;
    if (event.pointerType !== "touch") {
      setHighlightVisible(false);
    }
  }, []);

  const onItemMouseMove = React.useCallback((event: React.MouseEvent<HTMLElement>) => {
    if (lastPointerTypeRef.current === "touch") {
      return;
    }
    if (
      isStationaryOpenMouseMove(
        { x: event.clientX, y: event.clientY },
        openPointerPosRef.current,
      )
    ) {
      return;
    }
    openPointerPosRef.current = null;
    setHighlightVisible(true);
  }, []);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean, eventDetails: SelectPrimitive.Root.OpenChangeEventDetails) => {
      onOpenChange?.(nextOpen, eventDetails);
      if (eventDetails.isCanceled) {
        if (nextOpen) {
          openIntentRef.current = null;
          pendingOpenPointerPosRef.current = null;
        }
        return;
      }
      if (nextOpen) {
        const show = shouldShowHighlightOnOpen({
          reason: eventDetails.reason,
          isKeyboardEvent:
            typeof KeyboardEvent !== "undefined" && eventDetails.event instanceof KeyboardEvent,
          openIntent: openIntentRef.current,
        });
        setHighlightVisible(show);
        const pendingPos = pendingOpenPointerPosRef.current;
        openIntentRef.current = null;
        pendingOpenPointerPosRef.current = null;
        if (show) {
          openPointerPosRef.current = null;
        } else if (pendingPos !== null) {
          openPointerPosRef.current = pendingPos;
        } else {
          const rawEvent = eventDetails.event;
          if (
            rawEvent &&
            typeof (rawEvent as MouseEvent).clientX === "number" &&
            typeof (rawEvent as MouseEvent).clientY === "number"
          ) {
            openPointerPosRef.current = {
              x: (rawEvent as MouseEvent).clientX,
              y: (rawEvent as MouseEvent).clientY,
            };
          } else {
            openPointerPosRef.current = null;
          }
        }
      } else {
        openIntentRef.current = null;
        pendingOpenPointerPosRef.current = null;
        openPointerPosRef.current = null;
      }
    },
    [onOpenChange],
  );

  const handleOpenChangeComplete = React.useCallback(
    (nextOpen: boolean) => {
      onOpenChangeComplete?.(nextOpen);
      if (!nextOpen) {
        setHighlightVisible(false);
        openIntentRef.current = null;
        pendingOpenPointerPosRef.current = null;
        openPointerPosRef.current = null;
      }
    },
    [onOpenChangeComplete],
  );

  const contextValue = React.useMemo<SelectContextValue>(
    () => ({
      width,
      highlightVisible,
      onTriggerKeyDown,
      onTriggerBlur,
      onTriggerPointerDown,
      onTriggerPointerCancel,
      onPopupKeyDown,
      onPopupPointerDown: handlePointerDown,
      onPopupPointerMove: recordPointerType,
      onPopupPointerLeave,
      onItemPointerDown: handlePointerDown,
      onItemPointerMove: recordPointerType,
      onItemMouseMove,
    }),
    [
      width,
      highlightVisible,
      onTriggerKeyDown,
      onTriggerBlur,
      onTriggerPointerDown,
      onTriggerPointerCancel,
      onPopupKeyDown,
      handlePointerDown,
      recordPointerType,
      onPopupPointerLeave,
      onItemMouseMove,
    ],
  );

  return (
    <SelectContext.Provider value={contextValue}>
      <SelectPrimitive.Root
        data-slot="select"
        items={resolvedItems}
        onValueChange={(value, eventDetails) => {
          if (value !== null && onValueChange) {
            onValueChange(value, eventDetails);
          }
        }}
        onOpenChange={handleOpenChange}
        onOpenChangeComplete={handleOpenChangeComplete}
        {...props}
      >
        {children}
      </SelectPrimitive.Root>
    </SelectContext.Provider>
  );
}

function SelectGroup({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn("scroll-my-1", className)}
      {...props}
    />
  );
}

function SelectValue({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return (
    <SelectPrimitive.Value
      data-slot="select-value"
      className={cn("block min-w-0 flex-auto truncate text-left rtl:text-right", className)}
      {...props}
    />
  );
}

function SelectTrigger({
  className,
  children,
  onKeyDown,
  onBlur,
  onPointerDown,
  onPointerCancel,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  const ctx = React.useContext(SelectContext);
  const width = ctx?.width ?? "fit";

  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-9 cursor-pointer items-center justify-between gap-2 rounded-full border border-transparent bg-input/50 px-3.5 py-1.5 text-sm leading-5 font-normal whitespace-nowrap transition-[color,background-color,box-shadow,border-color] outline-none select-none enabled:hover:bg-input/80 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-[3px] aria-invalid:ring-destructive/20 data-[placeholder]:text-muted-foreground dark:bg-input/80 dark:enabled:hover:bg-input dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        width === "full" ? "w-full min-w-0" : "w-fit max-w-full min-w-0",
        className,
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerKeyDown(event);
        }
      }}
      onBlur={(event) => {
        onBlur?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onTriggerBlur();
        }
      }}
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
      {...props}
    >
      {children}
      <SelectPrimitive.Icon className="flex size-4 shrink-0 items-center justify-center">
        <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

type SelectPositionerProps = Pick<
  React.ComponentProps<typeof SelectPrimitive.Positioner>,
  "align" | "alignOffset" | "side" | "sideOffset" | "collisionPadding" | "alignItemWithTrigger"
>;

function SelectContent({
  className,
  children,
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 6,
  collisionPadding = 12,
  alignItemWithTrigger = true,
  onKeyDown,
  onPointerDown,
  onPointerMove,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Popup> & SelectPositionerProps) {
  const ctx = React.useContext(SelectContext);
  const width = ctx?.width ?? "fit";

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner
        data-slot="select-positioner"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        alignItemWithTrigger={alignItemWithTrigger}
        className="z-50 data-[side=none]:my-3"
      >
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-highlight-visible={ctx?.highlightVisible ? "" : undefined}
          className={cn(
            "group/select-content relative z-50 flex max-w-[calc(100vw-1.5rem)] origin-(--transform-origin) flex-col rounded-3xl text-popover-foreground shadow-md outline-none duration-100 not-data-[side=none]:max-h-(--available-height) dark:shadow-xl dark:shadow-black/35 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-start-2 data-[side=inline-start]:slide-in-from-end-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 not-data-[side=none]:data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 not-data-[side=none]:data-closed:zoom-out-95",
            width === "full"
              ? "w-(--anchor-width)"
              : "w-max min-w-(--anchor-width)",
            className,
          )}
          onKeyDown={(event) => {
            onKeyDown?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupKeyDown(event);
            }
          }}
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
          onPointerLeave={(event) => {
            onPointerLeave?.(event);
            if (!isBaseUIHandlerPrevented(event)) {
              ctx?.onPopupPointerLeave(event);
            }
          }}
          {...props}
        >
          {/* Base UI's alignItemWithTrigger adds popup borderBottomWidth to idealHeight, which would shift aligned text up by 1px. */}
          <div
            data-slot="select-surface"
            className="relative flex min-h-0 w-full flex-auto flex-col overflow-hidden rounded-[inherit] border border-border bg-popover"
          >
            <SelectScrollUpButton />
            <SelectPrimitive.List
              data-slot="select-list"
              className="no-scrollbar relative min-h-0 w-full overflow-x-hidden overflow-y-auto p-1 group-data-[highlight-visible]/select-content:scroll-py-7"
            >
              {children}
            </SelectPrimitive.List>
            <SelectScrollDownButton />
          </div>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.GroupLabel>) {
  return (
    <SelectPrimitive.GroupLabel
      data-slot="select-label"
      className={cn(
        "px-2.5 py-1.5 text-left text-xs font-semibold tracking-wider text-muted-foreground uppercase rtl:text-right",
        className,
      )}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  onPointerDown,
  onPointerMove,
  onMouseMove,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  const ctx = React.useContext(SelectContext);

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full min-w-0 cursor-default items-center gap-2 rounded-2xl px-2.5 py-2 text-sm leading-5 font-normal outline-hidden select-none group-data-[highlight-visible]/select-content:data-highlighted:bg-popover-accent group-data-[highlight-visible]/select-content:data-highlighted:text-popover-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      onPointerDown={(event) => {
        onPointerDown?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onItemPointerDown(event);
        }
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onItemPointerMove(event);
        }
      }}
      onMouseMove={(event) => {
        onMouseMove?.(event);
        if (!isBaseUIHandlerPrevented(event)) {
          ctx?.onItemMouseMove(event);
        }
      }}
      {...props}
    >
      <SelectPrimitive.ItemText className="block min-w-0 flex-auto truncate text-left rtl:text-right">
        {children}
      </SelectPrimitive.ItemText>
      <span className="pointer-events-none flex size-4 shrink-0 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="pointer-events-none size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border/60", className)}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpArrow>) {
  return (
    <SelectPrimitive.ScrollUpArrow
      data-slot="select-scroll-up-button"
      className={cn(
        "absolute inset-x-0 top-0 z-10 flex h-7 w-full cursor-default items-center justify-center bg-linear-to-b from-popover from-65% to-transparent pb-0.5 text-muted-foreground select-none [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpArrow>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownArrow>) {
  return (
    <SelectPrimitive.ScrollDownArrow
      data-slot="select-scroll-down-button"
      className={cn(
        "absolute inset-x-0 bottom-0 z-10 flex h-7 w-full cursor-default items-center justify-center bg-linear-to-t from-popover from-65% to-transparent pt-0.5 text-muted-foreground select-none [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownArrow>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
