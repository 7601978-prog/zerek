import { QS, PACK_QS, LEVELS } from './rank-questions.js';

const BANK = QS.concat(PACK_QS);
const byId = new Map(BANK.map(q=>[q.id,q]));
const catOf = q => q.cat || q.c;
// Nobody reads a question and answers it faster than this.
const FASTEST_ANSWER = 700, FEEDBACK = 300;

// The page cached by an installed copy may still use the older plan built from the built-in questions only.
export const dailyQuestions = day => dailyPlan(day, BANK, (x,z)=>x===z||!!x.topic&&x.topic===z.topic, catOf);
export const olderDailyQuestions = day => dailyPlan(day, QS, (x,z)=>x===z, q=>q.c);
function dailyPlan(day, bank, same, cat) {
  const seed = 'bilgir'+day;
  let h = 1779033703 ^ seed.length;
  for (let i=0;i<seed.length;i++) { h=Math.imul(h^seed.charCodeAt(i),3432918353); h=h<<13|h>>>19; }
  const rng = () => { h=Math.imul(h^h>>>16,2246822507); h=Math.imul(h^h>>>13,3266489909); return ((h^=h>>>16)>>>0)/4294967296; };
  const shuffled = [...bank];
  for (let i=shuffled.length-1;i>0;i--) { const j=Math.floor(rng()*(i+1)); [shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]]; }
  const out=[];
  for (const d of [1,1,2,2,2,3,3]) {
    const q=shuffled.find(x=>x.d===d&&!out.some(z=>same(x,z))&&out.filter(z=>cat(z)===cat(x)).length<2);
    if(q) out.push(q);
  }
  return out.map(q=>q.id);
}
const question = id => byId.get(id);
export function validPlan(mode, level, day, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > BANK.length || new Set(ids).size !== ids.length || !ids.every(question)) return false;
  if (mode === 'daily') return [dailyQuestions,olderDailyQuestions].some(plan=>JSON.stringify(ids)===JSON.stringify(plan(day)));
  if (mode === 'blitz') return ids.length >= 25 && ids.every(id=>question(id).c !== 'yr');
  const cfg = Number.isInteger(level) && LEVELS[level];
  if (mode !== 'level' || !cfg || ids.length !== cfg.k) return false;
  const primary=BANK.filter(q=>cfg.c.includes(catOf(q))&&cfg.d.includes(q.d));
  const secondary=BANK.filter(q=>cfg.c.includes(catOf(q)));
  const group = primary.length>=cfg.k ? primary : secondary.length>=cfg.k ? secondary : BANK;
  return ids.every(id=>group.includes(question(id))) && ids.every((id,index)=>index===0||question(ids[index-1]).d<=question(id).d);
}
function correct(q, answer) {
  if (answer === null) return false;
  if (q.c==='tf') return typeof answer==='boolean' && q.ok===answer;
  return Number.isInteger(answer) && answer===0;
}
export function verifyProof(run, proof, elapsedMs, melody) {
  if (!Array.isArray(proof) || proof.length > 240 || elapsedMs < 0) return null;
  const ids = JSON.parse(run.plan);
  let score=0, streak=0, right=0, extraTime=false, skipped=false, minimumMs=0;
  if (run.mode === 'blitz') {
    if (elapsedMs < 57000 || !proof.length) return null;
    for (let i=0;i<proof.length;i++) {
      const a=proof[i], q=question(ids[i%ids.length]);
      if (!a || !q || a.id!==q.id || (q.c==='tf' ? typeof a.a!=='boolean' : !Number.isInteger(a.a)||a.a<0||a.a>3)) return null;
      if (correct(q,a.a)) { score+=100+25*Math.min(streak,8); streak++; right++; minimumMs+=FASTEST_ANSWER+250; }
      else { streak=0; minimumMs+=FASTEST_ANSWER+650; }
    }
    if (minimumMs > 60000+650) return null;
    return {score,stars:0};
  }
  if (proof.length!==ids.length) return null;
  const finalIds=proof.map(a=>a&&a.id);
  if (new Set(finalIds).size!==ids.length) return null;
  for (let i=0;i<proof.length;i++) {
    const a=proof[i], q=a&&question(a.id);
    if (!q) return null;
    if (a.id!==ids[i]) {
      const cats=run.mode==='daily'?null:LEVELS[run.level].c;
      if (skipped || ids.includes(a.id) || (cats&&!cats.includes(catOf(q)))) return null;
      skipped=true;
    }
    const base=q.c==='tf'?12:(q.c==='yr'||q.d===3?25:20);
    if (a.extra) { if(extraTime) return null; extraTime=true; }
    const T=base+(a.extra?10:0);
    if(!Number.isFinite(a.left)||a.left<0||a.left>T||(!a.extra&&a.extra!==false))return null;
    if(a.a!==null&&(T-a.left)*1000<FASTEST_ANSWER-1)return null;
    minimumMs += (T-a.left)*1000+(i?FEEDBACK:0);
    let ok=false,pts=0;
    if(q.c==='yr'){
      if(a.a!==null){if(!Number.isInteger(a.a)||a.a<q.min||a.a>q.max)return null;const df=Math.abs(a.a-q.y),ratio=Math.max(0,1-df/q.tol);pts=Math.round(1000*ratio/10)*10+(df===0?200:0);ok=ratio>=.5;}
    } else {
      if(a.a!==null&&(q.c==='tf'?typeof a.a!=='boolean':!Number.isInteger(a.a)||a.a<0||a.a>3)) return null;
      ok=correct(q,a.a);pts=ok?Math.round((500+500*a.left/T)/10)*10:0;
    }
    const bet=a.bet;
    if (!Number.isInteger(bet)||bet<0||(bet!==0&&(i!==proof.length-1||score<100||![.1,.25,.5].some(x=>Math.max(10,Math.round(score*x/10)*10)===bet)))) return null;
    if(ok){streak++;right++;pts+=Math.min(streak-1,5)*100;}else streak=0;
    score=Math.max(0,score+pts+(ok?bet:-bet));
  }
  if (run.mode==='level' && LEVELS[run.level]?.mel) {
    if(!Array.isArray(melody)||melody.length<1||melody.length>64)return null;
    let previous=[];
    for(let i=0;i<melody.length;i++){
      const round=melody[i], last=i===melody.length-1;
      if(!round||!Array.isArray(round.notes)||!Array.isArray(round.answers)||round.notes.length!==i+1||!round.notes.every(n=>Number.isInteger(n)&&n>=0&&n<5)||!round.answers.every(n=>Number.isInteger(n)&&n>=0&&n<5)||round.answers.length>round.notes.length||round.notes.slice(0,-1).some((n,j)=>n!==previous[j]))return null;
      const mismatch=round.answers.findIndex((n,j)=>n!==round.notes[j]);
      if(last ? mismatch!==round.answers.length-1||mismatch<0 : mismatch>=0||round.answers.length!==round.notes.length)return null;
      minimumMs+=400+round.notes.length*Math.max(280,560-round.notes.length*25);
      previous=round.notes;
    }
    score+=Math.max(0,melody.length-2)*150;
  } else if(melody!==undefined)return null;
  if(minimumMs>elapsedMs+3500)return null;
  const pc=right/proof.length;
  return {score,stars:pc>=.95?3:pc>=.75?2:pc>=.5?1:0};
}
