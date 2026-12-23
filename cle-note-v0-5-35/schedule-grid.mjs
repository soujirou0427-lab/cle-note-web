import {shiftDay,weekday} from './model.mjs';

export function timetableCells(courses, slotsFor){
 const cells=new Map(),unplaced=[];
 let days=5,periods=6;
 for(const course of courses){
  const assigned=slotsFor(course);
  if(!assigned.length)unplaced.push(course);
  for(const slot of assigned){
   const [day,period]=slot.split('-').map(Number);
   days=Math.max(days,day+1);
   periods=Math.max(periods,period);
   const list=cells.get(slot)||[];
   list.push(course);
   cells.set(slot,list);
  }
 }
 return {cells,unplaced,days,periods};
}

export function nearestClassDate(day,range,today){
 if(!range)return today;
 const previous=today<range.end?today:shiftDay(range.end,-1);
 const last=shiftDay(previous,-((weekday(previous)-day+7)%7));
 if(last>=range.start)return last;
 const first=shiftDay(range.start,(day-weekday(range.start)+7)%7);
 return first<range.end?first:'';
}

export function calendarWeekStart(date,range){
 const target=!range?date:date<range.start?range.start:date>=range.end?shiftDay(range.end,-1):date;
 return shiftDay(target,-weekday(target));
}
