import Image from "next/image";

interface BuildGridLogoProps {
  size?: "sm" | "md" | "lg";
  showText?: boolean;
}

export function BuildGridLogo({ size = "md", showText = true }: BuildGridLogoProps) {
  const px = size === "sm" ? 20 : size === "lg" ? 34 : 26;
  const textClass =
    size === "sm"
      ? "text-xs font-semibold tracking-tight text-zinc-100"
      : size === "lg"
        ? "text-lg font-semibold tracking-tight text-zinc-50"
        : "text-[15px] font-semibold tracking-tight text-zinc-50";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <Image
        src="/buildgrid-logo.png"
        alt="BuildGrid"
        width={px}
        height={px}
        priority
        className="shrink-0 object-contain"
      />
      {showText ? <span className={textClass}>BuildGrid</span> : null}
    </span>
  );
}
