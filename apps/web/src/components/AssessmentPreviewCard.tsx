"use client";

import { useState } from "react";
import { API_URL } from "@/lib/api";

interface AssessmentPreviewCardProps {
  slug: string;
  title: string;
  previewImageUrl?: string | null;
  hasPreviewSupport?: boolean;
}

export function AssessmentPreviewCard({
  slug,
  title,
  previewImageUrl,
  hasPreviewSupport,
}: AssessmentPreviewCardProps) {
  const fallbackSrc = `${API_URL}/api/assessments/${encodeURIComponent(slug)}/preview-snapshot`;
  const initialSrc = previewImageUrl
    ? previewImageUrl.startsWith("/api/")
      ? `${API_URL}${previewImageUrl}`
      : previewImageUrl
    : fallbackSrc;

  const [didFallback, setDidFallback] = useState(false);
  const imgSrc = didFallback ? fallbackSrc : initialSrc;

  return (
    <div className="overflow-hidden rounded-lg border border-[#232730] bg-[#0b0d11] shadow-[0_14px_34px_-18px_rgba(0,0,0,0.9)] transition duration-200 group-hover:border-emerald-500/35">
      {/* Mini Browser Window Bar */}
      <div className="flex items-center justify-between gap-2 border-b border-[#1c2027] bg-[#13161c] px-3 py-1.5">
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#ff5f56]" />
          <span className="h-2 w-2 rounded-full bg-[#ffbd2e]" />
          <span className="h-2 w-2 rounded-full bg-[#27c93f]" />
        </div>

        <div className="min-w-0 flex-1 truncate rounded border border-[#20242c] bg-[#090b0e] px-2.5 py-0.5 text-center font-mono text-[10px] text-zinc-400">
          {slug}.buildgrid.app
        </div>

        <span className="flex shrink-0 items-center gap-1 font-mono text-[10px] text-zinc-500">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              hasPreviewSupport ? "bg-emerald-400" : "bg-zinc-500"
            }`}
          />
          {hasPreviewSupport ? "Live" : "Preview"}
        </span>
      </div>

      {/* Frontend Preview Viewport */}
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#080b0e]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imgSrc}
          alt={`${title} frontend preview`}
          onError={() => {
            if (!didFallback && initialSrc !== fallbackSrc) {
              setDidFallback(true);
            }
          }}
          className="h-full w-full object-cover object-top transition duration-300 group-hover:scale-[1.02]"
        />
      </div>
    </div>
  );
}
