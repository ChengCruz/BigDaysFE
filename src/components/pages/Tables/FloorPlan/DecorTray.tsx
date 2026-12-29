import { useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { Sample } from "./decor";
import { library, isDecoration, type Entry } from "./decorLibrary";
type Point = { x: number; y: number; left: number; top: number };
export function DecorTray({
  place,
  zoom,
  snap,
  start,
}: {
  place: (r: Entry, p: Point) => void;
  zoom: number;
  snap: number;
  start: () => void;
}) {
  const [open, toggle] = useState(false),
    [row, pick] = useState<Entry | null>(null),
    [pt, point] = useState<Point | null>(null),
    [repeat, again] = useState(false),
    press = useRef<{ x: number; y: number; moving?: boolean } | null>(null);
  const cancel = () => {
    press.current = null;
    toggle(false);
    pick(null);
    point(null);
  };
  const position = (e: { clientX: number; clientY: number }) => {
    const el = document.getElementById("floor-canvas-content");
    if (!el?.parentElement) return null;
    const b = el.getBoundingClientRect(),
      c = el.parentElement!.getBoundingClientRect();
    if (e.clientX < c.left || e.clientX > c.right || e.clientY < c.top || e.clientY > c.bottom) return null;
    const unit = (v: number) => (snap ? Math.round(v / snap) * snap : v),
      x = unit((e.clientX - b.left) / zoom),
      y = unit((e.clientY - b.top) / zoom);
    return { x, y, left: b.left + x * zoom, top: b.top + y * zoom };
  };
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!row) return;
      const d = press.current;
      if (d && !d.moving) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
        d.moving = true;
        toggle(false);
      }
      point(position(e));
    };
    const up = (e: PointerEvent) => {
      const d = press.current;
      if (!d || !row) return;
      press.current = null;
      if (e.pointerType === "touch" && !d.moving) return;
      toggle(false);
      if (d.moving) {
        const p = position(e);
        if (p) place(row, p);
        if ((!repeat && !e.shiftKey) || !p) cancel();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
    };
    const outside = (e: PointerEvent) => {
      if ((open || row) && !(e.target as Element)?.closest(".tray,.traybtn,.stamp,.placing")) cancel();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", outside, true);
    };
  });
  const c = document.querySelector(".floor-canvas")?.getBoundingClientRect();
  return (
    <>
      <button
        title="Add decoration"
        className="traybtn"
        onClick={() => {
          if (open || row) cancel();
          else {
            start();
            toggle(true);
          }
        }}
      >
        <span>✿</span> Décor & venue ▾
      </button>
      {createPortal(
        <div className="fp-studio">
          {open && (
            <section className="tray">
              <div>
                <b>Décor & venue</b>
                <button onClick={cancel}>✕</button>
              </div>
              <p>Drag onto the plan or tap an item, then tap the room.</p>
              {["Wedding décor", "Room features"].map((name, k) => (
                <div key={k}>
                  <h4>{name}</h4>
                  <div className="tiles">
                    {library
                      .filter((r) => isDecoration(r) === !k)
                      .map((r) => (
                        <button
                          key={r[0]}
                          data-piece={r[0]}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            if (e.pointerType !== "touch") e.preventDefault();
                            press.current = { x: e.clientX, y: e.clientY };
                            pick(r);
                          }}
                          onClick={() => {
                            pick(r);
                            toggle(false);
                          }}
                        >
                          <i
                            style={{
                              width: Math.min(60, (42 * r[2]) / r[3]),
                              height: Math.min(42, (60 * r[3]) / r[2]),
                            }}
                          >
                            <Sample row={r} />
                          </i>
                          {r[1]}
                        </button>
                      ))}
                  </div>
                </div>
              ))}
              <label>
                <input type="checkbox" checked={repeat} onChange={(e) => again(e.target.checked)} /> Place multiple
                copies
              </label>
            </section>
          )}
          {row && !open && c && (
            <>
              <div
                className="stamp"
                style={{ position: "fixed", top: c.top, left: c.left, width: c.width, height: c.height }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  if (e.pointerType === "touch") {
                    const block = (ev: TouchEvent) => ev.preventDefault();
                    document.addEventListener("touchend", block, { once: true, passive: false });
                  }
                  const p = position(e);
                  if (p) place(row, p);
                  if (!repeat && !e.shiftKey) cancel();
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  cancel();
                }}
                onPointerLeave={() => point(null)}
              />
              {pt && (
                <div
                  className="ghost"
                  style={{ left: pt.left, top: pt.top, width: row[2] * zoom, height: row[3] * zoom }}
                >
                  <Sample row={row} />
                </div>
              )}
              <div className="placing" style={{ left: c.left + c.width / 2, top: c.top + 8 }}>
                {row[1]} · {repeat ? "Tap to repeat" : "Tap to place"}
                <button onClick={cancel}>Cancel ×</button>
              </div>
            </>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}
