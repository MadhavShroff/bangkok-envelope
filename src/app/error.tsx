"use client";

import { useEffect } from "react";

export default function StudioErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Studio runtime error:", error.message);
  }, [error]);

  return (
    <div className="min-h-screen bg-[#F4F3EE] text-[#0E0E0E] flex items-center justify-center p-6">
      <div className="max-w-lg w-full border-2 border-[#0E0E0E] bg-[#FAF9F5] shadow-[6px_6px_0px_#0E0E0E] p-6 space-y-4">
        <div className="flex items-center gap-3 border-b-2 border-[#0E0E0E] pb-3">
          <div className="w-3 h-7 bg-[#D92B2B] border-2 border-[#0E0E0E]" />
          <div>
            <p className="font-mono text-[10px] font-bold uppercase text-[#D92B2B] tracking-widest">
              BKK // 3D STUDIO RECOVERY
            </p>
            <h2 className="text-lg font-bold uppercase tracking-tight">
              VIEWPORT RENDERING INTERRUPTED
            </h2>
          </div>
        </div>
        <p className="text-sm text-[#57554F] leading-relaxed">
          The 3D studio hit an unexpected graphics or calculation error. Your browser WebGL context
          can recover cleanly without losing access to the app.
        </p>
        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="border-2 border-[#0E0E0E] bg-[#D92B2B] text-white px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider hover:bg-[#0E0E0E] transition-colors cursor-pointer"
          >
            RELOAD STUDIO
          </button>
          <a
            href="/review"
            className="border-2 border-[#0E0E0E] bg-[#FAF9F5] text-[#0E0E0E] px-4 py-2 font-mono text-xs font-bold uppercase tracking-wider hover:bg-[#E7E5DD] transition-colors"
          >
            OPEN REVIEW GALLERY
          </a>
        </div>
      </div>
    </div>
  );
}
