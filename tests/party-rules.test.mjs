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
const setup = QS => new Function('QS','S',`const shuffle = a=>a.slice();${topicCode}${blitzCode}${placeCode};return {partyPick,partyBlitzDecks,partyTopic,placeOf,podiumHeight};`)(QS,{seen:[]});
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
