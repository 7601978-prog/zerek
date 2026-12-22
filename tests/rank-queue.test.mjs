import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const code=html.match(/(const RANK_QUEUE=[\s\S]*?)(?=async function flushRankQueue)/)[1];
const now=Date.now();
const row=(n,other={})=>({run:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),proof:[{id:1,a:0}],at:now,...other});
function setup(initial){
 let raw=JSON.stringify(initial);
 let blocked=false;
 const storage={getItem:()=>{if(blocked)throw Error('blocked');return raw;},setItem:(_,value)=>{if(blocked)throw Error('blocked');raw=value;}};
 const queue=new Function('localStorage',code+';return {pendingRanks,saveRanks};')(storage);
 return {...queue,otherTab:rows=>{raw=JSON.stringify(rows);},read:()=>JSON.parse(raw),block:()=>{blocked=true;}};
}
test('queue reads the newest storage before removing a completed score or adding another one',()=>{
 const q=setup([row(1)]);
 assert.deepEqual(q.pendingRanks(),[row(1)]);
 q.otherTab([row(1),row(2)]);
 q.saveRanks(q.pendingRanks().filter(r=>r.run!==row(1).run));
 assert.deepEqual(q.read(),[row(2)]);
 q.otherTab([row(2),row(3)]);
 q.saveRanks(q.pendingRanks().concat(row(4)));
 assert.deepEqual(q.read(),[row(2),row(3),row(4)]);
});
test('another tab clearing ranking queue is respected',()=>{
 const q=setup([row(1)]);
 assert.equal(q.pendingRanks().length,1);
 q.otherTab([]);
 assert.deepEqual(q.pendingRanks(),[]);
});
test('invalid, expired, future or oversized rows do not block a valid score',()=>{
 const q=setup([row(1),row(2,{at:now-86400001}),row(3,{at:now+1000000}),row(4,{run:'bad'}),
   row(5,{proof:Array(241).fill({id:1,a:0})}),null,row(6),row(6)]);
 assert.deepEqual(q.pendingRanks(),[row(1),row(6)]);
});
test('blocked localStorage keeps pending rows in memory during the visit',()=>{
 const q=setup([row(1)]);
 q.pendingRanks();q.block();
 q.saveRanks(q.pendingRanks().concat(row(2)));
 assert.deepEqual(q.pendingRanks(),[row(1),row(2)]);
});
