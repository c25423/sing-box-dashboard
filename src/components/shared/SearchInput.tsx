import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { Search, X } from "lucide-react";

import { useI18n } from "@/app/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  trailing?: ReactNode;
}

export function SearchInput({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
  inputClassName,
  autoFocus,
  disabled,
  trailing,
}: SearchInputProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const effectivePlaceholder = placeholder ?? t("Search");

  const handleClear = () => {
    onChange("");
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && !event.nativeEvent.isComposing && value !== "") {
      event.preventDefault();
      event.stopPropagation();
      // Stop the native event too so Base UI overlay Escape dismissal does not trigger while clearing.
      event.nativeEvent.stopPropagation();
      onChange("");
    }
  };

  const hasClear = value !== "" && !disabled;

  return (
    <div className={cn("relative flex items-center", className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute start-3 size-4 text-muted-foreground"
      />
      <Input
        ref={inputRef}
        type="text"
        value={value}
        placeholder={effectivePlaceholder}
        aria-label={ariaLabel ?? effectivePlaceholder}
        autoFocus={autoFocus}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={handleKeyDown}
        className={cn(
          "h-9 ps-9 text-sm",
          hasClear && trailing ? "pe-16" : hasClear || trailing ? "pe-9" : "pe-3",
          inputClassName,
        )}
      />
      {(hasClear || trailing) ? (
        <div className="absolute end-1.5 flex items-center gap-0.5">
          {hasClear ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t("Clear")}
              title={t("Clear")}
              onClick={handleClear}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </Button>
          ) : null}
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
