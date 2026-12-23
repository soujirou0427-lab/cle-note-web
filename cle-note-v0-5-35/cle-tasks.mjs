import {cleUrl,dateOk,editRecords,hashId,timeOk} from './model.mjs';

import {officialCompletion} from './task-groups.mjs';

export function applyCleTasks(records, course, items) {
 const courseId=cleUrl(course.data.url)?.pathname.match(/^\/ultra\/courses\/([\w-]+)(?:\/|$)/)?.[1];
 if(!courseId||!Array.isArray(items))return records;
 const changes=[];
 for(const item of items.slice(0,300)){
  if(item?.course!==courseId||!/^(?:_\d+_\d+|post-_\d+_\d+)$/.test(item.key))continue;
  // The Blackboard assessment ID survives a title or deadline change.
  const id='cle-'+hashId(courseId+':'+item.key);
  if(item.submitted===true||item.submitted==='true')changes.push(...officialCompletion(records,id));
  if(typeof item.title!=='string'||!item.title.trim()||item.title.length>240||!dateOk(item.date)||!timeOk(item.time))continue;
  const {title,date,time}=item;
  changes.push({kind:'task',id,data:{title,course:course.id,date,time,url:'',source:'cle',removed:false}});
 }
 // A partial or unsuccessful read cannot establish that an old task was deleted.
 return changes.length?editRecords(records,changes):records;
}
