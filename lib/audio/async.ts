import { AudioError, cancelled } from './errors';
import type { MaybePromise } from './types';

export function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return !!value && typeof (value as Promise<T>).then === 'function';
}
/** Keep synchronous misses synchronous so Phase 1 fallback retains the tap gesture. */
export function bounded<T>(value: MaybePromise<T>, signal: AbortSignal, ms = 8000): MaybePromise<T> {
  if (!isPromise(value)) return value;
  return new Promise<T>((resolve, reject) => {
    const finish = (error?: unknown, result?: T) => {
      clearTimeout(timer); signal.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(result as T);
    };
    const abort = () => finish(cancelled());
    const timer = setTimeout(() => finish(new AudioError('source-timeout', '语音来源暂时没有响应。')), ms);
    signal.addEventListener('abort', abort, { once: true });
    value.then(result => finish(undefined, result), error => finish(error));
    if (signal.aborted) abort();
  });
}
