import { useMemo } from "react";
import { encode as encodeQR } from "uqr";

import { cn } from "@/lib/utils";

export interface QRCodeProps {
  value: string;
  size?: number;
  className?: string;
}

export function QRCode({ value, size = 192, className }: QRCodeProps) {
  const qr = useMemo(() => encodeQR(value, { border: 2 }), [value]);
  const path = useMemo(() => {
    const parts: string[] = [];
    qr.data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) {
          parts.push(`M${x} ${y}h1v1h-1z`);
        }
      }),
    );
    return parts.join("");
  }, [qr]);

  return (
    <div
      className={cn(
        "inline-flex items-center justify-center rounded-2xl border border-border bg-white p-2",
        className,
      )}
    >
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${qr.size} ${qr.size}`}
        role="img"
        aria-label={value}
        className="block"
      >
        <path d={path} fill="#000000" shapeRendering="crispEdges" />
      </svg>
    </div>
  );
}
