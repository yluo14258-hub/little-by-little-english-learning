import {localDateKey, shiftDateKey} from './date';
import type {DashboardLearningSummary, LearningActivity, LearningModule} from './types';

const MODULES: LearningModule[] = ['learn','vocabulary','spelling','pronunciation','ipa','listening','speaking','review','exam'];

/**
 * Duration is only the explicitly recorded active duration; answers count as activities even when untimed.
 * A learning day has at least one such activity. A streak ends on today, or on yesterday while today is ongoing.
 * Item counts use distinct LearningItem IDs; accuracy is lifetime and kept separate per module.
 */
export function summarizeLearningActivities(
  activities: LearningActivity[],
  options: {now?: Date; timeZone: string},
): DashboardLearningSummary {
  const today = localDateKey(options.now ?? new Date(),options.timeZone);
  const unique = new Map<string,LearningActivity>();
  for (const activity of activities) if (!unique.has(activity.id)) unique.set(activity.id,activity);
  const rows = [...unique.values()];
  const todayRows = rows.filter(row=>row.localDate===today);
  const days = new Set(rows.filter(row=>(row.durationSeconds??0)>0||row.answer!==undefined).map(row=>row.localDate));
  const latestDay = days.has(today) ? today : shiftDateKey(today,-1);
  let streakDays = 0;
  if (days.has(latestDay)) {
    let cursor = latestDay;
    while (days.has(cursor)) { streakDays++; cursor=shiftDateKey(cursor,-1); }
  }
  const utcWeekday=new Date(`${today}T12:00:00.000Z`).getUTCDay();
  const mondayOffset=(utcWeekday+6)%7;
  const monday=shiftDateKey(today,-mondayOffset);
  const weekDates=Array.from({length:7},(_,index)=>shiftDateKey(monday,index));
  const durationByDayThisWeek=weekDates.map(date=>({
    date,
    durationSeconds:rows.filter(row=>row.localDate===date).reduce((sum,row)=>sum+(row.durationSeconds??0),0),
  }));
  const moduleActivityCounts:Partial<Record<LearningModule,number>>={};
  for(const row of todayRows) moduleActivityCounts[row.module]=(moduleActivityCounts[row.module]??0)+1;
  const answers=rows.filter(row=>row.answer!==undefined);
  const accuracyByModule:DashboardLearningSummary['accuracyByModule']={};
  for(const module of MODULES){
    const moduleAnswers=answers.filter(row=>row.module===module);
    const total=moduleAnswers.length;
    const moduleCorrect=moduleAnswers.filter(row=>row.answer?.correct).length;
    accuracyByModule[module]={
      status:total?'available':'no-attempts',
      correct:moduleCorrect,incorrect:total-moduleCorrect,total,
      percentage:total?Math.round(moduleCorrect/total*100):null,
    };
  }
  const learningItemsTouched=new Set(rows.flatMap(row=>row.learningItemId?[row.learningItemId]:[]));
  const entriesTouched=new Set(rows.flatMap(row=>row.entryId?[row.entryId]:[]));
  return {
    today:{
      activityCount:todayRows.length,
      durationSeconds:todayRows.reduce((sum,row)=>sum+(row.durationSeconds??0),0),
      learningItemCount:new Set(todayRows.flatMap(row=>row.learningItemId?[row.learningItemId]:[])).size,
      entryCount:new Set(todayRows.flatMap(row=>row.entryId?[row.entryId]:[])).size,
      moduleActivityCounts,
    },
    streakDays,
    activeDaysThisWeek:weekDates.filter(date=>days.has(date)),
    durationByDayThisWeek,
    learningItemsTouched:learningItemsTouched.size,
    entriesTouched:entriesTouched.size,
    accuracyByModule,
    review:accuracyByModule.review!,
    mastery:{status:'not-connected'},
  };
}
