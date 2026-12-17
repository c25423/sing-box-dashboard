import { useId } from "react";

import { cn } from "@/lib/utils";

export interface SparklineProps {
  data: number[];
  height?: number;
  color?: string;
  capacity?: number;
  className?: string;
}

export function Sparkline({
  data,
  height = 48,
  color = "var(--primary)",
  capacity = 30,
  className,
}: SparklineProps) {
  const gradientId = useId();
  const width = 300;
  const visibleData =
    capacity <= 0 ? [] : data.length > capacity ? data.slice(-capacity) : data;
  const samples = visibleData.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const max = Math.max(...samples, 1);
  const stepX = width / Math.max(capacity - 1, 1);
  const offset = Math.max(0, capacity - samples.length);
  const points = samples.map((value, index) => {
    const x = (offset + index) * stepX;
    const y = height - 3 - (value / (max * 1.18)) * (height - 6);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
  });

  const polyline = points.map((point) => `${point.x},${point.y}`).join(" ");
  const area =
    points.length > 1
      ? `${points[0].x},${height} ${polyline} ${points[points.length - 1].x},${height}`
      : "";

  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("block overflow-visible", className)}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.22} />
          <stop offset="100%" stopColor={color} stopOpacity={0.01} />
        </linearGradient>
      </defs>
      {points.length > 1 ? (
        <>
          <polygon points={area} fill={`url(#${gradientId})`} />
          <polyline
            points={polyline}
            fill="none"
            stroke={color}
            strokeWidth={1.75}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </>
      ) : null}
    </svg>
  );
}
