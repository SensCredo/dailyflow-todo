import React, { useEffect, useRef, useState } from "react";
import { Check, RotateCcw, Sparkles, X } from "lucide-react";
import { api } from "./api";
import type { CaptureSessionPayload } from "./types";

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const ScreenshotOverlay: React.FC = () => {
  const [session, setSession] = useState<CaptureSessionPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [rect, setRect] = useState<Rect | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const startRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    api
      .getCaptureSession()
      .then((data) => setSession(data))
      .catch((err) => setError(String(err)));
  }, []);

  const handleCancel = async () => {
    try {
      await api.cancelScreenshotCapture();
    } catch {
      window.close();
    }
  };

  const handleConfirm = async () => {
    if (!rect || rect.w < 8 || rect.h < 8 || submitting) return;
    setSubmitting(true);
    try {
      await api.confirmScreenshotCrop({
        x: rect.x,
        y: rect.y,
        width: rect.w,
        height: rect.h,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
    } catch (err) {
      setError(String(err));
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleCancel();
      } else if (e.key === "Enter" && rect && rect.w >= 8 && rect.h >= 8) {
        e.preventDefault();
        handleConfirm();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rect, submitting]);

  const onMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      handleCancel();
      return;
    }
    if (e.button !== 0) return;
    // Don't start new drag when clicking toolbar buttons
    if ((e.target as HTMLElement).closest("[data-toolbar='true']")) return;

    startRef.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
    setRect({ x: e.clientX, y: e.clientY, w: 0, h: 0 });
  };

  const onMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragging || !startRef.current) return;
    const sx = startRef.current.x;
    const sy = startRef.current.y;
    const x = Math.min(sx, e.clientX);
    const y = Math.min(sy, e.clientY);
    const w = Math.abs(e.clientX - sx);
    const h = Math.abs(e.clientY - sy);
    setRect({ x, y, w, h });
  };

  const onMouseUp = () => {
    if (!dragging) return;
    setDragging(false);
    if (rect && (rect.w < 10 || rect.h < 10)) {
      setRect(null);
    }
  };

  const hasSelection = rect !== null && rect.w >= 10 && rect.h >= 10;

  // Calculate floating toolbar position so it always stays inside screen bounds
  const toolbarStyle: React.CSSProperties = hasSelection
    ? {
        left: Math.min(
          Math.max(12, rect.x + rect.w - 280),
          window.innerWidth - 300
        ),
        top:
          rect.y + rect.h + 56 < window.innerHeight
            ? rect.y + rect.h + 10
            : Math.max(12, rect.y - 48),
      }
    : {};

  return (
    <div
      className="fixed inset-0 w-screen h-screen overflow-hidden select-none cursor-crosshair bg-black"
      onMouseDown={onMouseDown}
      onMouseMove={onMouseMove}
      onMouseUp={onMouseUp}
      onContextMenu={(e) => {
        e.preventDefault();
        handleCancel();
      }}
    >
      {/* Frozen Fullscreen Background */}
      {session && (
        <img
          src={session.image_data_url}
          alt="screen"
          draggable={false}
          className="fixed inset-0 w-full h-full object-fill pointer-events-none"
        />
      )}

      {/* Dimmed Backdrop (4 panels around selection so selected area stays 100% crisp) */}
      {hasSelection ? (
        <>
          <div
            className="fixed left-0 top-0 right-0 bg-slate-950/50 pointer-events-none"
            style={{ height: rect.y }}
          />
          <div
            className="fixed left-0 right-0 bottom-0 bg-slate-950/50 pointer-events-none"
            style={{ top: rect.y + rect.h }}
          />
          <div
            className="fixed left-0 bg-slate-950/50 pointer-events-none"
            style={{ top: rect.y, height: rect.h, width: rect.x }}
          />
          <div
            className="fixed right-0 bg-slate-950/50 pointer-events-none"
            style={{
              top: rect.y,
              height: rect.h,
              left: rect.x + rect.w,
            }}
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-slate-950/45 pointer-events-none" />
      )}

      {/* Top Hint Banner */}
      <div className="fixed top-4 left-1/2 -translate-x-1/2 z-30 pointer-events-none">
        <div className="px-4 py-2 rounded-full bg-slate-900/85 text-white text-xs font-medium shadow-lg border border-white/15 flex items-center gap-2 backdrop-blur-md">
          <Sparkles className="w-3.5 h-3.5 text-violet-400" />
          <span>
            按住左键拖动框选包含文字的区域，由 AI 自动识别并整理待办事项 ·{" "}
            <strong className="text-violet-300">Esc</strong> 或右键取消
          </span>
        </div>
      </div>

      {error && (
        <div className="fixed top-16 left-1/2 -translate-x-1/2 z-40 px-4 py-2 rounded-lg bg-rose-600 text-white text-xs shadow-lg">
          {error}
        </div>
      )}

      {/* Selection Border & Dimension Badge */}
      {hasSelection && (
        <div
          onDoubleClick={handleConfirm}
          className="fixed border-2 border-indigo-400 shadow-[0_0_0_1px_rgba(255,255,255,0.65)] pointer-events-auto"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
          }}
        >
          {/* Size Indicator */}
          <div
            className="absolute -top-7 left-0 px-2 py-0.5 rounded bg-slate-900/85 text-white text-[11px] font-mono whitespace-nowrap pointer-events-none"
          >
            {Math.round(rect.w)} × {Math.round(rect.h)}
          </div>

          {/* Corner Handles */}
          <span className="absolute -top-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-indigo-500 rounded-xs" />
          <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-indigo-500 rounded-xs" />
          <span className="absolute -bottom-1 -left-1 w-2.5 h-2.5 bg-white border-2 border-indigo-500 rounded-xs" />
          <span className="absolute -bottom-1 -right-1 w-2.5 h-2.5 bg-white border-2 border-indigo-500 rounded-xs" />
        </div>
      )}

      {/* Action Toolbar */}
      {hasSelection && !dragging && (
        <div
          data-toolbar="true"
          style={toolbarStyle}
          className="fixed z-40 flex items-center gap-1.5 px-2 py-1.5 rounded-xl bg-slate-900/92 border border-white/15 shadow-2xl backdrop-blur-md cursor-default"
        >
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
          >
            <Check className="w-3.5 h-3.5" />
            {submitting ? "处理中..." : "AI 识别提取 TODO"}
          </button>
          <button
            type="button"
            onClick={() => setRect(null)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/10 text-xs transition"
            title="重新框选"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            重选
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-rose-300 hover:bg-rose-500/20 text-xs transition"
            title="取消 (Esc)"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
