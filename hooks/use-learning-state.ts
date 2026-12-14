'use client';
import {useEffect,useMemo,useState} from 'react';
import {createBrowserLearningStateRepository} from '@/lib/learning-state/repository';
import {summarizeLearningActivities} from '@/lib/learning-state/stats';
import {LEARNING_STATE_STORAGE_KEY} from '@/lib/learning-state/types';
import type {DashboardLearningSummary,LearningStateReadResult} from '@/lib/learning-state/types';

export function useLearningState(): {
  state: LearningStateReadResult | {status:'loading'};
  summary?: DashboardLearningSummary;
  now?: Date;
  timeZone: string;
} {
  const [state,setState]=useState<LearningStateReadResult|{status:'loading'}>({status:'loading'});
  const [now,setNow]=useState<Date>();
  const [timeZone,setTimeZone]=useState('UTC');
  useEffect(()=>{
    const repository=createBrowserLearningStateRepository();
    const refresh=()=>{
      setState(repository.load());
      setTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
      setNow(new Date());
    };
    refresh();
    const onVisibility=()=>{if(document.visibilityState==='visible')refresh()};
    const onLocalWrite=()=>refresh();
    const onCrossTabWrite=(event:StorageEvent)=>{if(event.key===null||event.key===LEARNING_STATE_STORAGE_KEY)refresh()};
    document.addEventListener('visibilitychange',onVisibility);
    window.addEventListener('little-by-little:learning-state-change',onLocalWrite);
    window.addEventListener('storage',onCrossTabWrite);
    const clock=window.setInterval(()=>setNow(new Date()),60_000);
    return ()=>{document.removeEventListener('visibilitychange',onVisibility);window.removeEventListener('little-by-little:learning-state-change',onLocalWrite);window.removeEventListener('storage',onCrossTabWrite);window.clearInterval(clock)};
  },[]);
  const summary=useMemo(()=>state.status==='available'&&now
    ?summarizeLearningActivities(state.document.activities,{now,timeZone})
    :undefined,[state,now,timeZone]);
  return {state,summary,now,timeZone};
}
