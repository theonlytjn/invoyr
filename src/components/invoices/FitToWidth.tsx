"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

/**
 * Shows a fixed-size document (the A4 invoice/estimate templates are 794px
 * wide) scaled so the whole page fits the screen height, within the column's
 * width, and right-aligned so it sits next to the sidebar rather than leaving
 * a gap between them. The frame shrinks to the document, so there's no empty
 * grey area around it. CSS transforms don't affect layout, so the box is sized
 * from the scaled dimensions.
 */
export default function FitToWidth({
  width = 794,
  frameClassName = "",
  children,
}: {
  width?: number;
  frameClassName?: string;
  children: ReactNode;
}) {
  const column = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0.8, height: 1123 });

  useLayoutEffect(() => {
    const col = column.current;
    const doc = inner.current;
    if (!col || !doc) return;
    const FRAME = 34; // frame padding + border, both sides
    const update = () => {
      const top = col.getBoundingClientRect().top + window.scrollY;
      const availH = window.innerHeight - top - 24 - FRAME;
      const availW = col.clientWidth - FRAME;
      const h = doc.offsetHeight;
      const scale = Math.max(0.4, Math.min(availW / width, availH / h));
      setSize({ scale, height: h });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(col);
    ro.observe(doc);
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [width]);

  return (
    <div ref={column} className="w-full flex justify-end items-start">
      <div className={frameClassName}>
        <div className="overflow-hidden" style={{ width: width * size.scale, height: size.height * size.scale }}>
          <div ref={inner} style={{ width, transform: `scale(${size.scale})`, transformOrigin: "top left" }}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
