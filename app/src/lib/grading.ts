export type GradeTier = 'COPPER' | 'SILVER' | 'GOLD' | 'IRIDIUM';

export function gradeLabel(score: number): GradeTier {
  const value = Math.max(0, Math.min(100, score));
  if (value >= 95) return 'IRIDIUM';
  if (value >= 75) return 'GOLD';
  if (value >= 60) return 'SILVER';
  return 'COPPER';
}

export function gradeSymbol(score: number): string {
  return { COPPER: 'Cu', SILVER: 'Ag', GOLD: 'Au', IRIDIUM: 'Ir' }[gradeLabel(score)];
}
