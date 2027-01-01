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
    <div className="overflow-hidden rounded-lg border border-zinc-800/90 bg-[#09090b] transition-colors duration-200 group-hover:border-zinc-700">
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#080a0d]">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={imgSrc}
          alt={`${title} preview`}
          onError={() => {
            if (!didFallback && initialSrc !== fallbackSrc) {
              setDidFallback(true);
            }
          }}
          className="h-full w-full object-cover object-top"
        />
      </div>
    </div>
  );
}
