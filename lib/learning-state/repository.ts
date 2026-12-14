import {localDateKey} from './date';
import {isLearningActivity, isLearningStateDocument} from './validation';
import {
  LEARNING_STATE_SCHEMA_VERSION, LEARNING_STATE_STORAGE_KEY,
} from './types';
import type {
  KeyValueStorage, LearningActivity, LearningStateDocument, LearningStateReadResult,
  LearningStateRepository, LearningStateWriteResult, NewLearningActivity,
} from './types';

export function createLearningActivity(
  input: NewLearningActivity,
  options: {id?: string; now?: Date; timeZone?: string} = {},
): LearningActivity {
  const occurredAt = new Date(input.occurredAt ?? (options.now ?? new Date()).toISOString()).toISOString();
  const timeZone = input.timeZone ?? options.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const activity: LearningActivity = {
    ...input,
    id: options.id ?? globalThis.crypto?.randomUUID?.() ?? `activity-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    occurredAt,
    localDate: localDateKey(new Date(occurredAt), timeZone),
    timeZone,
  };
  if (!isLearningActivity(activity)) throw new TypeError('Invalid learning activity');
  return activity;
}

export function createLearningStateRepository(
  storage: KeyValueStorage | undefined,
  key = LEARNING_STATE_STORAGE_KEY,
): LearningStateRepository {
  function load(): LearningStateReadResult {
    if (!storage) return {status:'unavailable',reason:'storage-unavailable'};
    let serialized: string | null;
    try { serialized = storage.getItem(key); }
    catch { return {status:'unavailable',reason:'read-failed'}; }
    if (serialized === null) return {
      status:'available', hasStoredData:false,
      document:{schemaVersion:LEARNING_STATE_SCHEMA_VERSION,activities:[]},
    };
    let parsed: unknown;
    try { parsed = JSON.parse(serialized); }
    catch { return {status:'invalid-data'}; }
    if (parsed && typeof parsed === 'object' && 'schemaVersion' in parsed &&
        (parsed as {schemaVersion:unknown}).schemaVersion !== LEARNING_STATE_SCHEMA_VERSION &&
        typeof (parsed as {schemaVersion:unknown}).schemaVersion === 'number') {
      return {status:'unsupported-version',version:(parsed as {schemaVersion:number}).schemaVersion};
    }
    if (!isLearningStateDocument(parsed)) return {status:'invalid-data'};
    return {status:'available',hasStoredData:true,document:parsed};
  }

  function append(activity: LearningActivity): LearningStateWriteResult {
    if (!storage) return {status:'unavailable',reason:'storage-unavailable'};
    if (!isLearningActivity(activity)) return {status:'invalid-data'};
    const current = load();
    if (current.status !== 'available') return current;
    const existing = current.document.activities.find(row=>row.id===activity.id);
    if (existing) return {status:'saved',duplicate:true};
    const document: LearningStateDocument = {
      schemaVersion:LEARNING_STATE_SCHEMA_VERSION,
      activities:[...current.document.activities,activity],
    };
    try { storage.setItem(key,JSON.stringify(document)); }
    catch { return {status:'unavailable',reason:'write-failed'}; }
    return {status:'saved',duplicate:false};
  }
  return {load,append};
}

export function createBrowserLearningStateRepository(): LearningStateRepository {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return createLearningStateRepository(undefined);
    const repository=createLearningStateRepository(window.localStorage);
    return {
      load:repository.load,
      append(activity){
        const result=repository.append(activity);
        if(result.status==='saved'&&!result.duplicate)window.dispatchEvent(new Event('little-by-little:learning-state-change'));
        return result;
      },
    };
  } catch { return createLearningStateRepository(undefined); }
}
