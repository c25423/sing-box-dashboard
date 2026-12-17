import { useEffect, useRef, useState, type MouseEvent } from "react";
import { Check, Copy } from "lucide-react";

import { showError } from "@/app/errorStore";
import { useI18n } from "@/app/i18n";
import { Button } from "@/components/ui/button";
import { copyText } from "@/lib/clipboard";
import { cn } from "@/lib/utils";

export interface CopyButtonProps {
  value: string;
  label?: string;
  size?: "icon-xs" | "icon" | "xs" | "default";
  variant?: "ghost" | "outline" | "secondary";
  showLabel?: boolean;
  className?: string;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
}

export function CopyButton({
  value,
  label,
  size = "icon-xs",
  variant = "ghost",
  showLabel = false,
  className,
  onClick,
}: CopyButtonProps) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const buttonLabel = label ?? t("Copy");

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (event.defaultPrevented) {
      return;
    }
    void copyText(value)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          setCopied(false);
        }, 1500);
      })
      .catch(showError);
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={showLabel ? (size.startsWith("icon") ? "default" : size) : size}
      className={cn(copied && "text-status-good", className)}
      title={buttonLabel}
      aria-label={buttonLabel}
      onClick={handleClick}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {showLabel ? <span>{buttonLabel}</span> : null}
    </Button>
  );
}
