"use client";

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import * as React from "react";

import { createTouchSafeInitialFocus, useMergedPopupRef } from "@/components/ui/modalFocus";
import { cn } from "@/lib/utils";

type DrawerDirection = "bottom" | "top" | "left" | "right";

interface DrawerContextValue {
  direction: DrawerDirection;
}

const DrawerContext = React.createContext<DrawerContextValue>({
  direction: "bottom",
});

interface VisualViewportMetrics {
  vvHeight?: number;
  bottomOffset: number;
}

function readVisualViewportMetrics(): VisualViewportMetrics {
  if (typeof window === "undefined" || !window.visualViewport) {
    return { bottomOffset: 0 };
  }
  const vv = window.visualViewport;
  const vvHeight = Math.max(0, Math.floor(vv.height));
  const keyboardInset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
  return {
    vvHeight,
    bottomOffset: keyboardInset > 1 ? keyboardInset : 0,
  };
}

/**
 * Tracks iOS/Android virtual keyboard and browser toolbar overlap via visualViewport
 * so open bottom sheets stay anchored above the software keyboard without overflowing.
 */
function useVisualViewportMetrics(enabled: boolean): VisualViewportMetrics {
  const [metrics, setMetrics] = React.useState<VisualViewportMetrics>(() =>
    enabled ? readVisualViewportMetrics() : { bottomOffset: 0 },
  );

  React.useEffect(() => {
    if (!enabled || typeof window === "undefined") {
      return;
    }
    const vv = window.visualViewport;
    if (!vv) {
      return;
    }

    const update = () => {
      const next = readVisualViewportMetrics();
      setMetrics((prev) =>
        prev.vvHeight === next.vvHeight && prev.bottomOffset === next.bottomOffset ? prev : next,
      );
    };

    const frame = requestAnimationFrame(update);
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [enabled]);

  return enabled ? metrics : { bottomOffset: 0 };
}

function Drawer({
  direction = "bottom",
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root> & {
  direction?: DrawerDirection;
}) {
  const ctxValue = React.useMemo(() => ({ direction }), [direction]);

  return (
    <DrawerContext.Provider value={ctxValue}>
      <DialogPrimitive.Root data-slot="drawer" {...props} />
    </DrawerContext.Provider>
  );
}

function DrawerTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

function DrawerPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="drawer-portal" {...props} />;
}

function DrawerClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="drawer-close" {...props} />;
}

function DrawerOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Backdrop>) {
  return (
    // Paint dim, blur, and fade animations on ::before so the fixed backdrop
    // stays transparent (avoiding iOS/iPadOS 26 WebKit bug 300965 edge tinting)
    // and never becomes a Backdrop Root during transitions.
    <DialogPrimitive.Backdrop
      data-slot="drawer-overlay"
      className={cn(
        "fixed inset-0 z-50 before:pointer-events-none before:absolute before:inset-0 before:bg-black/30 before:content-[''] before:duration-150 supports-backdrop-filter:before:backdrop-blur-sm data-open:before:animate-in data-open:before:fade-in-0 data-closed:before:animate-out data-closed:before:fade-out-0 data-closed:before:fill-mode-forwards",
        className,
      )}
      {...props}
    />
  );
}

function DrawerPopup({
  className,
  children,
  style,
  initialFocus,
  showHandle = true,
  ref,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Popup> & {
  showHandle?: boolean;
}) {
  const { direction } = React.useContext(DrawerContext);
  const vv = useVisualViewportMetrics(direction === "bottom");
  const { popupRef, mergedRef } = useMergedPopupRef(ref);
  const defaultInitialFocus = React.useMemo(
    () => createTouchSafeInitialFocus(popupRef),
    [popupRef],
  );
  const resolvedInitialFocus = initialFocus ?? defaultInitialFocus;

  const vvStyle: React.CSSProperties | undefined =
    direction === "bottom" && (vv.vvHeight !== undefined || vv.bottomOffset > 0)
      ? {
          maxHeight:
            vv.vvHeight !== undefined
              ? `min(88dvh, calc(${vv.vvHeight}px - max(1rem, env(safe-area-inset-top, 0px))))`
              : undefined,
          bottom: vv.bottomOffset > 0 ? `${vv.bottomOffset}px` : undefined,
        }
      : undefined;

  const mergedStyle: React.ComponentProps<typeof DialogPrimitive.Popup>["style"] =
    vvStyle === undefined
      ? style
      : typeof style === "function"
        ? (state) => ({ ...vvStyle, ...style(state) })
        : { ...vvStyle, ...style };

  return (
    <DialogPrimitive.Popup
      ref={mergedRef}
      data-slot="drawer-content"
      data-direction={direction}
      data-keyboard-open={vv.bottomOffset > 0 ? "" : undefined}
      initialFocus={resolvedInitialFocus}
      style={mergedStyle}
      className={cn(
        "group/drawer-content fixed z-50 flex flex-col border-border bg-popover text-sm text-popover-foreground shadow-lg outline-none duration-150",
        direction === "bottom" &&
          "inset-x-0 bottom-0 max-h-[88dvh] rounded-t-4xl border-t pl-safe pr-safe data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-bottom-8 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-bottom-8",
        direction === "top" &&
          "inset-x-0 top-0 max-h-[88dvh] rounded-b-4xl border-b data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-8 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-top-8",
        direction === "left" &&
          "inset-y-0 start-0 w-3/4 border-e sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-start-8 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-start-8",
        direction === "right" &&
          "inset-y-0 end-0 w-3/4 border-s sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-end-8 data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-end-8",
        className,
      )}
      {...props}
    >
      {showHandle && direction === "bottom" && (
        <div
          aria-hidden="true"
          className="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-border"
        />
      )}
      {children}
    </DialogPrimitive.Popup>
  );
}

function DrawerContent(
  props: React.ComponentProps<typeof DialogPrimitive.Popup> & {
    showHandle?: boolean;
  },
) {
  return (
    <DrawerPortal>
      <DrawerOverlay />
      <DrawerPopup {...props} />
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn("flex shrink-0 flex-col gap-1 px-5 pt-3 pb-3 text-start", className)}
      {...props}
    />
  );
}

function DrawerFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-footer"
      className={cn(
        "mt-auto flex w-full shrink-0 flex-col gap-2 border-t border-border/60 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom,0px))] group-data-[keyboard-open]/drawer-content:pb-4 [&_a]:w-full [&_button]:w-full",
        className,
      )}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="drawer-title"
      className={cn(
        "text-xl leading-[26px] font-semibold tracking-[-0.015em] text-foreground",
        className,
      )}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="drawer-description"
      className={cn("text-sm leading-5 text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerPortal,
  DrawerOverlay,
  DrawerTrigger,
  DrawerClose,
  DrawerContent,
  DrawerHeader,
  DrawerFooter,
  DrawerTitle,
  DrawerDescription,
};
