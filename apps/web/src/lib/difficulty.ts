export type DifficultyLevel = "EASY" | "MEDIUM" | "HARD";

export const DIFFICULTY_RANK: Record<DifficultyLevel, number> = {
  EASY: 0,
  MEDIUM: 1,
  HARD: 2,
};

export const DIFFICULTY_LABELS: Record<DifficultyLevel, string> = {
  EASY: "Easy",
  MEDIUM: "Medium",
  HARD: "Hard",
};

export const DIFFICULTY_BADGE_CLASSES: Record<DifficultyLevel, string> = {
  EASY: "bg-emerald-500/10 text-emerald-400",
  MEDIUM: "bg-amber-500/10 text-amber-300",
  HARD: "bg-rose-500/10 text-rose-400",
};

export function normalizeDifficulty(value: string): DifficultyLevel {
  const upper = value.trim().toUpperCase();
  if (upper === "EASY" || upper === "MEDIUM" || upper === "HARD") {
    return upper;
  }
  return "MEDIUM";
}

export function getDifficultyBadge(value: string): {
  level: DifficultyLevel;
  label: string;
  className: string;
} {
  const level = normalizeDifficulty(value);
  return {
    level,
    label: DIFFICULTY_LABELS[level],
    className: DIFFICULTY_BADGE_CLASSES[level],
  };
}
