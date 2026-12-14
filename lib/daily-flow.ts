import { localDateKey } from './learning-state/date';
import type { KeyValueStorage } from './learning-state/types';

export const DAILY_FLOW_STORAGE_KEY = 'little-by-little.daily-flow.v1';
export const DAILY_STEPS = [
  { id: 'pronunciation', label: '发音', targetMinutes: 5, href: '/pronunciation', available: true },
  { id: 'vocabulary', label: '词汇与拼写', targetMinutes: 15, href: '/vocabulary', available: true },
  { id: 'listening', label: '听力', targetMinutes: 10, href: '/listening', available: true },
  { id: 'speaking', label: '口语', targetMinutes: 10, href: '/speaking', available: true },
  { id: 'review', label: '复习', targetMinutes: 10, href: '/review', available: true },
] as const;
export type DailyStepId = (typeof DAILY_STEPS)[number]['id'];
export type PracticeMode = 'pronunciation' | 'vocabulary' | 'spelling' | 'listening' | 'speaking-shadowing' | 'speaking-recall' | 'review';
export interface DailyFlowProgress {
  schemaVersion: 1;
  localDate: string;
  activeStepId?: DailyStepId;
  completedStepIds: DailyStepId[];
  resume?: { stepId: DailyStepId; mode: PracticeMode; index: number; sessionId: string };
  reviewDisposition?: { localDate: string; outcome: 'completed' | 'no-items' };
}
export type DailyFlowState =
  | { status: 'available'; progress: DailyFlowProgress }
  | { status: 'unavailable' }
  | { status: 'invalid-data' };

export const emptyDailyFlowProgress = (localDate: string): DailyFlowProgress => ({
  schemaVersion: 1, localDate, completedStepIds: [],
});

export function readDailyFlowProgress(storage: KeyValueStorage | undefined, localDate: string): DailyFlowState {
  if (!storage) return { status: 'unavailable' };
  let value: string | null;
  try {
    value = storage.getItem(DAILY_FLOW_STORAGE_KEY);
  } catch { return { status: 'unavailable' }; }
  if (!value) return { status: 'available', progress: emptyDailyFlowProgress(localDate) };
  let parsed: unknown;
  try { parsed = JSON.parse(value); }
  catch { return { status: 'invalid-data' }; }
  try {
    if (!parsed || typeof parsed !== 'object') return { status: 'invalid-data' };
    const p = parsed as Partial<DailyFlowProgress>;
    if (p.schemaVersion !== 1 || typeof p.localDate !== 'string' || !Array.isArray(p.completedStepIds)) return { status: 'invalid-data' };
    if (p.localDate !== localDate) return { status: 'available', progress: emptyDailyFlowProgress(localDate) };
    const known = new Set<string>(DAILY_STEPS.map(step => step.id));
    if (p.completedStepIds.some(id => typeof id !== 'string' || !known.has(id)) ||
        (p.activeStepId !== undefined && !['pronunciation', 'vocabulary', 'listening', 'speaking', 'review'].includes(p.activeStepId))) return { status: 'invalid-data' };
    if (p.reviewDisposition && (!/^\d{4}-\d{2}-\d{2}$/.test(p.reviewDisposition.localDate) || !['completed', 'no-items'].includes(p.reviewDisposition.outcome))) return { status: 'invalid-data' };
    if (p.resume && (!['pronunciation', 'vocabulary', 'listening', 'speaking', 'review'].includes(p.resume.stepId) || !['pronunciation', 'vocabulary', 'spelling', 'listening', 'speaking-shadowing', 'speaking-recall', 'review'].includes(p.resume.mode) ||
        !Number.isInteger(p.resume.index) || p.resume.index < 0 || typeof p.resume.sessionId !== 'string')) return { status: 'invalid-data' };
    return { status: 'available', progress: p as DailyFlowProgress };
  } catch { return { status: 'invalid-data' }; }
}

export type DailyStepStatus = 'not-started' | 'in-progress' | 'completed' | 'locked' | 'unavailable';
export function dailyStepStatus(progress: DailyFlowProgress | undefined, stepId: DailyStepId): DailyStepStatus {
  if (!progress) return 'unavailable';
  const index = DAILY_STEPS.findIndex(step => step.id === stepId);
  const step = DAILY_STEPS[index];
  if (!step.available) return 'unavailable';
  if (progress.completedStepIds.includes(stepId)) return 'completed';
  if (DAILY_STEPS.slice(0, index).some(previous => !progress.completedStepIds.includes(previous.id))) return 'locked';
  if (progress.activeStepId === stepId) return 'in-progress';
  return 'not-started';
}

export function saveDailyFlowProgress(storage: KeyValueStorage | undefined, progress: DailyFlowProgress): DailyFlowState {
  if (!storage) return { status: 'unavailable' };
  try {
    storage.setItem(DAILY_FLOW_STORAGE_KEY, JSON.stringify(progress));
    return { status: 'available', progress };
  } catch { return { status: 'unavailable' }; }
}

export function readBrowserDailyFlowProgress(localDate = browserLocalDate()): DailyFlowState {
  try { return typeof window === 'undefined' ? { status: 'unavailable' } : readDailyFlowProgress(window.localStorage, localDate); }
  catch { return { status: 'unavailable' }; }
}

export function saveBrowserDailyFlowProgress(progress: DailyFlowProgress): DailyFlowState {
  try { return typeof window === 'undefined' ? { status: 'unavailable' } : saveDailyFlowProgress(window.localStorage, progress); }
  catch { return { status: 'unavailable' }; }
}

export function browserLocalDate(now = new Date()): string {
  return localDateKey(now, Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
}
