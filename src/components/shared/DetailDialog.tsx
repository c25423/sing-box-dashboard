import { useCallback, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";

import { useI18n } from "@/app/i18n";
import { CopyButton } from "@/components/shared/CopyButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useViewport } from "@/hooks/useViewport";
import { cn } from "@/lib/utils";

export type DetailStatusTone = "good" | "medium" | "bad" | "info" | "neutral";

const STATUS_BADGE_CLASSES: Record<DetailStatusTone, string> = {
  good: "border-status-good/30 bg-status-good/12 text-status-good",
  medium: "border-status-medium/30 bg-status-medium/12 text-status-medium",
  bad: "border-status-bad/30 bg-status-bad/12 text-status-bad",
  info: "border-status-info/30 bg-status-info/12 text-status-info",
  neutral: "border-border bg-secondary text-secondary-foreground",
};

const STATUS_DOT_CLASSES: Record<DetailStatusTone, string> = {
  good: "bg-status-good",
  medium: "bg-status-medium",
  bad: "bg-status-bad",
  info: "bg-status-info",
  neutral: "bg-muted-foreground/50",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isShallowEqual<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (!isPlainObject(a) || !isPlainObject(b)) {
    return false;
  }
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !Object.is(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

/**
 * Retains the most recent non-null value in state so closing a Dialog never
 * flashes an empty shell while the exit transition animates out.
 */
export function useRetainedValue<T>(value: T | null | undefined): T | null {
  const current = value ?? null;
  const [retained, setRetained] = useState<T | null>(current);
  if (current !== null && !isShallowEqual(retained, current)) {
    setRetained(current);
  }
  return current ?? retained;
}

export interface DetailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: ReactNode;
  description?: string;
  badge?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  contentClassName?: string;
}

export function DetailDialog({
  open,
  onOpenChange,
  title,
  description,
  badge,
  footer,
  children,
  contentClassName,
}: DetailDialogProps) {
  const { t } = useI18n();
  const { isMobile } = useViewport();
  const accessibleDescription =
    description ?? (typeof title === "string" && title !== "" ? title : t("Details"));

  if (isMobile) {
    return (
      <Drawer open={open} onOpenChange={onOpenChange}>
        <DrawerContent
          className={cn(
            "flex flex-col gap-0 overflow-hidden p-0 data-closed:pointer-events-none",
            contentClassName,
          )}
        >
          <DrawerHeader className="flex shrink-0 flex-row items-center justify-between gap-2 border-b border-border/60 px-5 pt-2.5 pb-3">
            <div className="flex min-w-0 items-center gap-2">
              <DrawerTitle dir="auto" className="truncate">
                {title}
              </DrawerTitle>
              {badge}
            </div>
            <DrawerDescription className="sr-only">{accessibleDescription}</DrawerDescription>
            <DrawerClose
              render={<Button variant="ghost" size="icon-xs" className="shrink-0 bg-secondary" />}
            >
              <X className="size-3.5" />
              <span className="sr-only">{t("Close")}</span>
            </DrawerClose>
          </DrawerHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-5 py-4">
            {children}
          </div>

          <DrawerFooter>
            {footer}
            <DrawerClose render={<Button type="button" variant="outline" />}>
              {t("Close")}
            </DrawerClose>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className={cn(
          "flex max-h-[min(85dvh,680px,100%)] flex-col gap-0 overflow-hidden p-0 data-closed:pointer-events-none dark:shadow-2xl dark:shadow-black/50 sm:max-w-lg",
          contentClassName,
        )}
      >
        <DialogHeader className="flex shrink-0 flex-row items-center justify-between gap-2 border-b border-border/60 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle dir="auto" className="truncate">
              {title}
            </DialogTitle>
            {badge}
          </div>
          <DialogDescription className="sr-only">{accessibleDescription}</DialogDescription>
          <DialogClose
            render={<Button variant="ghost" size="icon-xs" className="shrink-0 bg-secondary" />}
          >
            <X className="size-3.5" />
            <span className="sr-only">{t("Close")}</span>
          </DialogClose>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-5 py-4">
          {children}
        </div>

        <DialogFooter className="shrink-0 border-t border-border/60 px-5 py-3.5">
          {footer}
          <DialogClose render={<Button type="button" variant="outline" />}>
            {t("Close")}
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DetailStatusBadge({
  tone = "neutral",
  children,
  className,
}: {
  tone?: DetailStatusTone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Badge
      variant="outline"
      className={cn("gap-1.5 border font-semibold", STATUS_BADGE_CLASSES[tone], className)}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT_CLASSES[tone])}
      />
      {children}
    </Badge>
  );
}

export interface DetailSectionProps {
  title: ReactNode;
  action?: ReactNode;
  as?: "div" | "dl";
  className?: string;
  surfaceClassName?: string;
  children: ReactNode;
}

export function DetailSection({
  title,
  action,
  as = "div",
  className,
  surfaceClassName,
  children,
}: DetailSectionProps) {
  const Surface = as;
  return (
    <section className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center justify-between gap-2 px-1">
        <h3 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          {title}
        </h3>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <Surface
        className={cn(
          "divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card/60",
          surfaceClassName,
        )}
      >
        {children}
      </Surface>
    </section>
  );
}

export interface DetailField {
  id?: string;
  label: string;
  value: string;
  copyable?: boolean;
  dir?: "ltr" | "auto";
}

export function DetailFieldSection({
  title,
  action,
  fields,
}: {
  title: ReactNode;
  action?: ReactNode;
  fields: DetailField[];
}) {
  if (fields.length === 0) {
    return null;
  }

  return (
    <DetailSection title={title} action={action} as="dl">
      {fields.map((field) => (
        <div
          key={field.id ?? field.label}
          className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs"
        >
          <dt className="shrink-0 text-muted-foreground">{field.label}</dt>
          <dd className="flex min-w-0 items-start justify-end gap-1.5">
            <span className="min-w-0 break-all text-end tabular-mono text-foreground">
              <bdi dir={field.dir ?? "auto"}>{field.value}</bdi>
            </span>
            {field.copyable ? (
              <CopyButton value={field.value} className="-my-1 shrink-0 text-muted-foreground" />
            ) : null}
          </dd>
        </div>
      ))}
    </DetailSection>
  );
}

export function DetailRow({
  label,
  value,
  copyValue,
  dir = "auto",
}: {
  label: ReactNode;
  value: ReactNode;
  copyValue?: string;
  dir?: "ltr" | "auto";
}) {
  return (
    <div className="flex items-start justify-between gap-3 px-3.5 py-2.5 text-xs">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className="flex min-w-0 items-start justify-end gap-1.5">
        <span className="min-w-0 break-all text-end tabular-mono text-foreground">
          <bdi dir={dir}>{value}</bdi>
        </span>
        {copyValue !== undefined && copyValue !== "" ? (
          <CopyButton value={copyValue} className="-my-1 shrink-0 text-muted-foreground" />
        ) : null}
      </span>
    </div>
  );
}

/**
 * Helper hook for scoping a detail selection to a route parameter (e.g. an
 * endpoint or server tag) so navigating to another tag clears selection
 * immediately on the first render without a stale-frame flash.
 */
export function useScopedDetailKey(scope: string): [string | null, (key: string | null) => void] {
  const [selection, setSelection] = useState<{ scope: string; key: string } | null>(null);
  const activeKey = selection?.scope === scope ? selection.key : null;

  useEffect(() => {
    setSelection((current) => (current !== null && current.scope !== scope ? null : current));
  }, [scope]);

  const setActiveKey = useCallback(
    (key: string | null) => {
      setSelection(key === null ? null : { scope, key });
    },
    [scope],
  );
  return [activeKey, setActiveKey];
}
