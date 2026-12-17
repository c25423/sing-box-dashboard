import { ClipboardPaste } from "lucide-react";
import type { ReactNode } from "react";

import { useI18n, type MessageKey } from "@/app/i18n";
import {
  DEFAULT_KEYS,
  type ModKey,
  type Modifiers,
  type SpecialKeyId,
  type TerminalKey,
} from "@/lib/terminalKeys";
import { cn } from "@/lib/utils";

export const SYMBOL_BAR_HEIGHT = 46;

const SPECIAL_ARIA: Record<SpecialKeyId, MessageKey> = {
  esc: "Escape",
  tab: "Tab",
  up: "Arrow up",
  down: "Arrow down",
  left: "Arrow left",
  right: "Arrow right",
};

export function TerminalSymbolBar(props: {
  modifiers: Modifiers;
  onModifier: (mod: ModKey) => void;
  onKey: (key: TerminalKey) => void;
  onPaste: () => void;
  floating: boolean;
  keyboardInset: number;
}) {
  const { t } = useI18n();

  return (
    <div
      dir="ltr"
      role="toolbar"
      aria-label={t("Terminal keys")}
      style={props.floating ? { bottom: props.keyboardInset } : undefined}
      className={cn(
        "no-scrollbar flex h-[46px] shrink-0 items-center gap-1.5 overflow-x-auto bg-popover/95 backdrop-blur-md",
        props.floating
          ? "fixed inset-x-0 z-50 border-t border-border pl-[max(0.625rem,env(safe-area-inset-left,0px))] pr-[max(0.625rem,env(safe-area-inset-right,0px))]"
          : "rounded-2xl border border-border px-2.5",
      )}
    >
      {DEFAULT_KEYS.map((key) => {
        if (key.kind === "divider") {
          return <span key={key.key} className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />;
        }
        if (key.kind === "modifier") {
          const state = props.modifiers[key.mod];
          return (
            <SymbolButton
              key={key.key}
              className={cn(
                state === "armed" && "border-primary bg-primary/15 text-primary",
                state === "locked" && "border-primary bg-primary text-primary-foreground",
              )}
              ariaLabel={key.mod === "ctrl" ? t("Control") : t("Option")}
              ariaPressed={state !== "off"}
              onPress={() => props.onModifier(key.mod)}
            >
              {key.label}
            </SymbolButton>
          );
        }
        if (key.kind === "paste") {
          return (
            <SymbolButton key={key.key} ariaLabel={t("Paste")} onPress={props.onPaste}>
              <ClipboardPaste className="size-4" />
            </SymbolButton>
          );
        }
        if (key.kind === "text") {
          return (
            <SymbolButton
              key={key.key}
              className="font-mono"
              ariaLabel={key.char}
              onPress={() => props.onKey(key)}
            >
              {key.char}
            </SymbolButton>
          );
        }
        return (
          <SymbolButton
            key={key.key}
            ariaLabel={t(SPECIAL_ARIA[key.id])}
            onPress={() => props.onKey(key)}
          >
            {key.label}
          </SymbolButton>
        );
      })}
    </div>
  );
}

function SymbolButton(props: {
  className?: string;
  ariaLabel: string;
  ariaPressed?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={cn(
        "inline-flex h-8 min-w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-border/80 bg-secondary/80 px-2 text-xs font-semibold text-foreground transition-colors outline-none select-none hover:bg-muted active:bg-accent focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40",
        props.className,
      )}
      aria-label={props.ariaLabel}
      aria-pressed={props.ariaPressed}
      onPointerDown={(event) => event.preventDefault()}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  );
}
