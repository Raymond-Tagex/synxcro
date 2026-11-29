"use client";

import { useEffect, useRef, useState } from "react";

/** A finger or mouse signature box. Writes a PNG data URL into a hidden input called `signature`. */
export function SignaturePad() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [value, setValue] = useState("");
  const drawing = useRef(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ratio = window.devicePixelRatio || 1;
    c.width = c.offsetWidth * ratio;
    c.height = c.offsetHeight * ratio;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#0E1626";
  }, []);

  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  return (
    <div className="stack" style={{ gap: 8 }}>
      <canvas
        ref={canvas}
        className="sig"
        aria-label="Signature box: sign with your finger or mouse"
        onPointerDown={(e: React.PointerEvent<HTMLCanvasElement>) => {
          drawing.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          const ctx = e.currentTarget.getContext("2d");
          const p = point(e);
          ctx?.beginPath();
          ctx?.moveTo(p.x, p.y);
        }}
        onPointerMove={(e: React.PointerEvent<HTMLCanvasElement>) => {
          if (!drawing.current) return;
          const ctx = e.currentTarget.getContext("2d");
          const p = point(e);
          ctx?.lineTo(p.x, p.y);
          ctx?.stroke();
        }}
        onPointerUp={(e: React.PointerEvent<HTMLCanvasElement>) => {
          drawing.current = false;
          setValue(e.currentTarget.toDataURL("image/png"));
        }}
      />
      <input type="hidden" name="signature" value={value} />
      <div className="row">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => {
            const c = canvas.current;
            c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
            setValue("");
          }}
        >
          Clear signature
        </button>
        <span className="small muted">{value ? "Signature captured" : "Sign in the box above"}</span>
      </div>
    </div>
  );
}
