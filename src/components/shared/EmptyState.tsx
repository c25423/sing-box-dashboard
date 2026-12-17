import { isValidElement, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  icon?: LucideIcon | ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}

const REACT_FORWARD_REF = Symbol.for("react.forward_ref");
const REACT_MEMO = Symbol.for("react.memo");

function isComponentType(value: unknown): value is LucideIcon {
  if (typeof value === "function") {
    return true;
  }
  if (typeof value === "object" && value !== null && "$$typeof" in value) {
    const tag = (value as { $$typeof: unknown }).$$typeof;
    return tag === REACT_FORWARD_REF || tag === REACT_MEMO;
  }
  return false;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  children,
  className,
}: EmptyStateProps) {
  let renderedIcon: ReactNode = null;
  if (icon !== undefined && icon !== null && typeof icon !== "boolean") {
    if (isValidElement(icon) || typeof icon === "string" || typeof icon === "number") {
      renderedIcon = icon;
    } else if (isComponentType(icon)) {
      const IconComp = icon;
      renderedIcon = <IconComp className="size-5" />;
    }
  }

  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-12 text-center text-muted-foreground",
        className,
      )}
    >
      {renderedIcon ? (
        <div className="flex size-10 items-center justify-center rounded-[14px] bg-muted text-muted-foreground">
          {renderedIcon}
        </div>
      ) : null}
      {title ? (
        <div className="text-base leading-[22px] font-semibold tracking-[-0.01em] text-foreground">
          {title}
        </div>
      ) : null}
      {description ? (
        <p className="max-w-sm text-xs leading-4 text-muted-foreground">{description}</p>
      ) : null}
      {children ? <div className="text-xs leading-4 text-muted-foreground">{children}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
