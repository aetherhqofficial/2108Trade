"use client";

import { useEffect, useRef } from "react";
import { missingCandles, type ReplayCandle } from "@/lib/forex-replay";

const HEIGHT = 240;
const RIGHT_MARGIN = 64;
const TOP_MARGIN = 12;
const BOTTOM_MARGIN = 20;

function drawChart(canvas: HTMLCanvasElement, candles: readonly ReplayCandle[]) {
  const width = canvas.clientWidth;
  if (width <= RIGHT_MARGIN || candles.length === 0) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(HEIGHT * scale);

  const context = canvas.getContext("2d");
  if (!context) return;
  context.scale(scale, scale);

  const low = Math.min(...candles.map((candle) => candle.low));
  const high = Math.max(...candles.map((candle) => candle.high));
  const padding = Math.max((high - low) * 0.08, 0.001);
  const bottom = HEIGHT - BOTTOM_MARGIN;
  const chartWidth = width - RIGHT_MARGIN;
  const position = (price: number) =>
    bottom - ((price - low + padding) / (high - low + 2 * padding)) * (bottom - TOP_MARGIN);

  context.font = "11px ui-monospace, monospace";
  for (let line = 0; line <= 4; line += 1) {
    const price = low - padding + (line * (high - low + 2 * padding)) / 4;
    const y = position(price);
    context.strokeStyle = "#27272a";
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(chartWidth, y);
    context.stroke();
    context.fillStyle = "#a1a1aa";
    context.textBaseline = "middle";
    context.fillText(price.toFixed(3), chartWidth + 8, y);
  }

  const slotWidth = Math.min(44, chartWidth / candles.length);
  const firstX = chartWidth - slotWidth * candles.length;
  const bodyWidth = Math.max(2, slotWidth * 0.55);
  candles.forEach((candle, index) => {
    const slotX = firstX + index * slotWidth;
    const x = slotX + slotWidth / 2;
    if (missingCandles(candles[index - 1], candle)) {
      context.strokeStyle = "#fbbf24";
      context.setLineDash([4, 4]);
      context.beginPath();
      context.moveTo(slotX, TOP_MARGIN);
      context.lineTo(slotX, bottom);
      context.stroke();
      context.setLineDash([]);
    }
    const color = candle.close >= candle.open ? "#34d399" : "#fb7185";
    context.strokeStyle = color;
    context.beginPath();
    context.moveTo(x, position(candle.high));
    context.lineTo(x, position(candle.low));
    context.stroke();
    context.fillStyle = color;
    const open = position(candle.open);
    const close = position(candle.close);
    context.fillRect(x - bodyWidth / 2, Math.min(open, close), bodyWidth, Math.max(1, Math.abs(close - open)));
  });
}

export function ReplayCandleChart({ candles }: { candles: readonly ReplayCandle[] }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvas.current) return;
    const element = canvas.current;
    const redraw = () => drawChart(element, candles);
    const observer = new ResizeObserver(redraw);
    observer.observe(element);
    redraw();
    return () => observer.disconnect();
  }, [candles]);

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={`Candlestick chart showing the last ${candles.length} revealed candles. Amber markers show data gaps.`}
      className="block h-60 w-full"
    />
  );
}
