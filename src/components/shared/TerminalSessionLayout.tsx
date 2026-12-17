import { Loader2 } from "lucide-react";
import type { CSSProperties, ReactNode, RefObject } from "react";

import { TerminalSymbolBar } from "@/components/shared/TerminalSymbolBar";
import type { ModKey, Modifiers, TerminalKey } from "@/lib/terminalKeys";

const BANNER_URL_REGEX = /https?:\/\/[^\s]+/g;

function linkifyBanner(text: string): ReactNode[] {
  const content: ReactNode[] = [];
  let plainTextStart = 0;
  for (const match of text.matchAll(BANNER_URL_REGEX)) {
    const offset = match.index;
    if (offset > plainTextStart) {
      content.push(text.slice(plainTextStart, offset));
    }
    const url = match[0];
    content.push(
      <a
        key={`${offset}:${url}`}
        href={url}
        target="_blank"
        rel="noreferrer"
        className="text-primary underline underline-offset-3"
      >
        {url}
      </a>,
    );
    plainTextStart = offset + url.length;
  }
  if (plainTextStart < text.length) {
    content.push(text.slice(plainTextStart));
  }
  return content;
}

export function TerminalSessionLayout({
  active,
  hostRef,
  wrapStyle,
  connecting,
  banner,
  connectingLabel,
  barVisible,
  barFloating,
  keyboardInset,
  modifiers,
  onModifier,
  onKey,
  onPaste,
}: {
  active: boolean;
  hostRef: RefObject<HTMLDivElement | null>;
  wrapStyle?: CSSProperties;
  connecting: boolean;
  banner: string | null;
  connectingLabel: string;
  barVisible: boolean;
  barFloating: boolean;
  keyboardInset: number;
  modifiers: Modifiers;
  onModifier: (modifier: ModKey) => void;
  onKey: (key: TerminalKey) => void;
  onPaste: () => void;
}) {
  return (
    <>
      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border p-2"
        style={active ? wrapStyle : { ...wrapStyle, display: "none" }}
      >
        <div ref={hostRef} className="min-h-0 w-full flex-1" />
        {active && (connecting || banner) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6">
            {connecting && (
              <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden="true" />
            )}
            {banner ? (
              <div className="pointer-events-auto max-w-md rounded-2xl border border-border bg-popover/95 p-4 text-xs leading-5 whitespace-pre-wrap text-popover-foreground shadow-lg">
                {linkifyBanner(banner)}
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{connectingLabel}</span>
            )}
          </div>
        )}
      </div>
      {barVisible && (
        <TerminalSymbolBar
          modifiers={modifiers}
          onModifier={onModifier}
          onKey={onKey}
          onPaste={onPaste}
          floating={barFloating}
          keyboardInset={keyboardInset}
        />
      )}
    </>
  );
}
