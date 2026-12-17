import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

import { useI18n } from "@/app/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SecretInputProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  className?: string;
  "aria-invalid"?: boolean;
}

/**
 * Neutral 36px password/secret pill input with a 28px embedded visibility toggle.
 * Never tints red at rest; validation errors use aria-invalid.
 */
export function SecretInput({
  id,
  value,
  onChange,
  placeholder,
  autoFocus,
  disabled,
  className,
  "aria-invalid": ariaInvalid,
}: SecretInputProps) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);

  const label = visible ? t("Hide secret") : t("Show secret");

  return (
    <div dir="ltr" className="relative flex w-full items-center">
      <Input
        id={id}
        type={visible ? "text" : "password"}
        autoComplete="off"
        autoFocus={autoFocus}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={ariaInvalid}
        onChange={(event) => onChange(event.target.value)}
        className={cn("pe-10 font-mono", className)}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        disabled={disabled}
        onClick={() => setVisible((prev) => !prev)}
        aria-label={label}
        title={label}
        aria-pressed={visible}
        className="absolute end-1 text-muted-foreground hover:text-foreground"
      >
        {visible ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </Button>
    </div>
  );
}
