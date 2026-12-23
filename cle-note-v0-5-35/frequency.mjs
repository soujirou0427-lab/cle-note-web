// Per-device per-operation limit. Automated work: first attempt only. An explicit retry: at most a second attempt.
export function dayCount(report,kind,today){
 if(report[kind+'Day']!==today)return 0;
 const n=report[kind+'Count'];
 return Number.isSafeInteger(n)&&n>=1?n:1;
}
export function reserveDay(report,kind,today,manual=false){
 const n=dayCount(report,kind,today);
 if(n>=(manual?2:1))return null;
 return {[kind+'Day']:today,[kind+'Count']:n+1};
}


export function reserveRefresh(report,kind,today,manual=false){
 const count=dayCount(report,kind,today);
 if(!manual&&count>0)return null;
 return {[kind+'Day']:today,[kind+'Count']:count+1};
}
