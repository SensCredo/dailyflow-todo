import React, { useEffect, useRef } from "react";
import {
  Camera,
  Clipboard,
  Image as ImageIcon,
  Plus,
  Target,
  Trash2,
  Upload,
} from "lucide-react";
import type { AiExtractedTodo, CaptureHistoryItem } from "../types";

interface CaptureHistoryViewProps {
  history: CaptureHistoryItem[];
  shortcutLabel: string;
  onStartCapture: () => void;
  onAnalyzeUploadedImage: (dataUrl: string) => void;
  onQuickAddTodo: (todo: AiExtractedTodo) => Promise<void>;
  onQuickAddLongTerm: (todo: AiExtractedTodo) => Promise<void>;
  onDeleteHistory: (id: string) => Promise<void>;
}

export const CaptureHistoryView: React.FC<CaptureHistoryViewProps> = ({
  history,
  shortcutLabel,
  onStartCapture,
  onAnalyzeUploadedImage,
  onQuickAddTodo,
  onQuickAddLongTerm,
  onDeleteHistory,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const readImageFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        onAnalyzeUploadedImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            readImageFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <header className="px-6 py-5 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Camera className="w-5 h-5 text-violet-600" />
            AI 截图识别提取
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            随时按全局快捷键{" "}
            <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono text-slate-700">
              {shortcutLabel || "Alt+Shift+S"}
            </kbd>{" "}
            框选屏幕文字，也可直接粘贴剪贴板图片（Ctrl+V）或上传本地截图。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) readImageFile(f);
              e.target.value = "";
            }}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition"
          >
            <Upload className="w-3.5 h-3.5 text-slate-500" />
            上传图片识别
          </button>
          <button
            onClick={onStartCapture}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-violet-600 hover:bg-violet-700 text-white shadow-sm transition"
          >
            <Camera className="w-3.5 h-3.5" />
            立即框选屏幕
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-5">
        {/* Drop / Paste Tip Card */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f && f.type.startsWith("image/")) {
              readImageFile(f);
            }
          }}
          className="rounded-2xl border-2 border-dashed border-violet-200 bg-violet-50/40 px-6 py-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-violet-100 text-violet-600 flex items-center justify-center shrink-0">
              <Clipboard className="w-5 h-5" />
            </div>
            <div>
              <div className="text-sm font-semibold text-slate-800">
                支持全局快捷键截图、拖拽图片或 Ctrl+V 粘贴截图
              </div>
              <div className="text-xs text-slate-500 mt-0.5">
                AI 会自动 OCR 识别文字内容，筛选出聊天记录、邮件或文档中需要完成的事项，支持投递到每日清单或长期任务。
              </div>
            </div>
          </div>
          <button
            onClick={onStartCapture}
            className="px-4 py-2 rounded-lg text-xs font-semibold bg-white border border-violet-200 text-violet-700 hover:bg-violet-100 transition"
          >
            开始框选 ({shortcutLabel || "Alt+Shift+S"})
          </button>
        </div>

        {/* History List */}
        <div>
          <h2 className="text-xs font-bold text-slate-600 uppercase tracking-wider mb-3">
            最近识别记录 ({history.length})
          </h2>

          {history.length === 0 ? (
            <div className="bg-white rounded-xl border border-slate-200/80 py-14 text-center">
              <ImageIcon className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-600">
                还没有截图识别记录
              </p>
              <p className="text-xs text-slate-400 mt-1">
                按下 {shortcutLabel || "Alt+Shift+S"} 试试框选一段聊天或文档文字吧！
              </p>
            </div>
          ) : (
            <div className="space-y-3 max-w-5xl">
              {history.map((item) => (
                <div
                  key={item.id}
                  className="bg-white rounded-xl border border-slate-200/80 p-4 flex flex-col md:flex-row gap-4"
                >
                  <div className="w-full md:w-52 shrink-0">
                    <div className="rounded-lg border border-slate-200 bg-slate-50 overflow-hidden h-32 flex items-center justify-center">
                      <img
                        src={item.image_preview}
                        alt="历史截图"
                        className="max-w-full max-h-32 object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between mt-2 text-[11px] text-slate-400">
                      <span>{item.date}</span>
                      <span>已导入 {item.added_count} 项</span>
                    </div>
                  </div>

                  <div className="flex-1 min-w-0 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-xs font-bold text-slate-800">
                          {item.brief_summary || "截图识别记录"}
                        </div>
                        <div className="text-[11px] text-slate-400">
                          {new Date(item.created_at).toLocaleString("zh-CN")}
                        </div>
                      </div>
                      <button
                        onClick={() => onDeleteHistory(item.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                        title="删除记录"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {item.recognized_text && (
                      <div className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5 max-h-24 overflow-y-auto whitespace-pre-wrap">
                        {item.recognized_text}
                      </div>
                    )}

                    {item.extracted_todos.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-semibold text-slate-500">
                          提取出的待办事项：
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {item.extracted_todos.map((todo, idx) => (
                            <div
                              key={idx}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-violet-50 border border-violet-100 text-xs text-violet-900"
                            >
                              <span>{todo.title}</span>
                              <button
                                onClick={() => onQuickAddTodo(todo)}
                                className="p-0.5 rounded hover:bg-violet-200 text-violet-700"
                                title="再次添加到今日清单"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                              <button
                                onClick={() => onQuickAddLongTerm(todo)}
                                className="p-0.5 rounded hover:bg-teal-200 text-teal-700"
                                title="添加到长期任务"
                              >
                                <Target className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
