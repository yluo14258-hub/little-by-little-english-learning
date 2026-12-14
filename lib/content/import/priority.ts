/** Pilot-only mapping. Revisit after reviewing the full frequency distributions. */
export const PILOT_PRIORITY_VERSION = 'pilot-log2-v1';

function rankScore(rank: number): number {
  return Math.max(0, Math.min(100, Math.round(100 - Math.log2(rank) * 8)));
}

export function pilotPriority(generalRank?: number, spokenRank?: number): number {
  if (generalRank && spokenRank) return Math.round((rankScore(generalRank) + rankScore(spokenRank)) / 2);
  if (generalRank) return rankScore(generalRank);
  if (spokenRank) return rankScore(spokenRank);
  return 50;
}
