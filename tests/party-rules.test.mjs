import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const topicCode = html.match(/\/\/ The built-in bank[\s\S]*?(?=const markSeen)/)[0];
const blitzCode = html.match(/function blitzPool\([\s\S]*?(?=function blitz\()/)[0];
const placeCode = html.match(/const placeOf=[\s\S]*?(?=function board\()/)[0];
const question = (id,c,d,q,emo) => ({id,c,d,t:{kk:{q}},...(emo?{emo}:{})});
const peak1 = question(1,'kz',2,'Қазақстандағы ең биік шың?');
const peak2 = question(2,'tf',2,'Хан Тәңірі — Қазақстандағы ең биік шың.');
const setup = QS => new Function('BANK','S',`const shuffle = a=>a.slice();${topicCode}${blitzCode}${placeCode};return {partyPick,partyBlitzDecks,partyTopic,placeOf,podiumHeight};`)(QS,{seen:[]});
test('group question picker avoids alternate versions of a known repeated topic and year in buzzer',()=>{
 const other=question(3,'kz',2,'Басқа сұрақ?'),year=question(4,'yr',2,'Қай жылы?');
 const rules=setup([peak1,peak2,other,year]);
 assert.equal(rules.partyTopic(peak1),rules.partyTopic(peak2));
 assert.deepEqual(rules.partyPick(2,['kz','tf'],[2],false).map(q=>q.id),[1,3]);
 assert(rules.partyPick(3,['kz'],[2],false).every(q=>q.c!=='yr'));
 assert.notEqual(rules.partyTopic(question(5,'emo',1,'Кім?','a')),rules.partyTopic(question(6,'emo',1,'Кім?','b')));
});
test('Blitz gives each player distinct questions in equal topic/difficulty sequence',()=>{
 const bank=[peak1,peak2];let id=3;
 for(const c of ['kz','tf','bil'])for(const d of [1,2,3])for(let i=0;i<9;i++)bank.push(question(id++,c,d,`Question ${id}`));
 const rules=setup(bank),decks=rules.partyBlitzDecks(3,['kz','tf','bil'],[1,2,3]);
 assert(decks[0].length>=20);
 assert.deepEqual(decks.map(d=>d.length),[decks[0].length,decks[0].length,decks[0].length]);
 const signature=deck=>deck.map(q=>`${q.c}:${q.d}`);
 decks.forEach(deck=>assert.deepEqual(signature(deck),signature(decks[0])));
 assert.equal(new Set(decks.flat().map(q=>q.id)).size,decks.flat().length);
 assert.equal(new Set(decks.flat().map(rules.partyTopic)).size,decks.flat().length);
 const common=rules.partyBlitzDecks(3,['kz'],[2],[peak1,peak2]);
 assert.deepEqual(common[0],common[1]);assert.deepEqual(common[1],common[2]);
});
test('tied players receive the same competition rank and podium height',()=>{
 const rules=setup([]),s=[{score:1040},{score:900},{score:900},{score:800}];
 assert.deepEqual(s.map(p=>rules.placeOf(s,p)),[1,2,2,4]);
 assert.equal(rules.podiumHeight(rules.placeOf(s,s[1])),rules.podiumHeight(rules.placeOf(s,s[2])));
 assert.equal(rules.placeOf(s,null),0);
});
test('no level, free game or blitz start asks about one fact twice',()=>{
 const from=html.indexOf('const RAW='),to=html.indexOf('/* ============ ИНТЕРФЕЙС');
 const levels=html.match(/const LEVELS=(\[[\s\S]+?\]);/)[1];
 const pickCode=html.match(/const catOf=q=>[\s\S]*?(?=\/\/ The built-in bank)/)[0];
 const game=new Function(`const S={lang:'kk',seen:[]};const ALL=['muz','maq','emo','kz','sal','jum','bil','tf','yr'];
  const shuffle=(a,r=Math.random)=>{a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a};
  ${html.slice(from,to)}${pickCode}${topicCode}${blitzCode}
  const LEVELS=${levels};const markSeen=q=>{S.seen=S.seen.filter(x=>x!==q.id).concat(q.id).slice(-200)};
  return {LEVELS,ALL,BANK,pick,partyPick,partyTopic,blitzPool,markSeen,S};`)();
 const unique=(qs,name)=>assert.equal(new Set(qs.map(game.partyTopic)).size,qs.length,name);
 assert.equal(game.BANK.length,321);
 game.LEVELS.forEach((L,i)=>{for(let n=0;n<100;n++){const qs=game.pick(L.k,L.c,L.d);assert.equal(qs.length,L.k);unique(qs,'level '+(i+1));qs.forEach(game.markSeen)}});
 for(let n=0;n<100;n++){unique(game.pick(20,game.ALL,[1,2]),'free');unique(game.partyPick(20,game.ALL,[1,2,3]),'room');unique(game.blitzPool().slice(0,120),'blitz')}
});
