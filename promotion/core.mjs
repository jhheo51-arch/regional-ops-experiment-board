export const KEY = 'regional-promotion-review-v1';
export const CHOICES = { proceed:'예정대로 집행', reduce:'규모 축소', hold:'보류' };
const copy = value => JSON.parse(JSON.stringify(value));
const zones = [{id:'goyang',name:'고양 대화동 / 킨텍스'}, {id:'daegu',name:'대구 상인 / 월배 / 진천'}];
const sample = (zone, total, cancelled, delayed, note='') => ({...zone, complete:total!==null,total,cancelled,delivered:total===null?null:total-cancelled,delayed,note});
export function fixtures() {
  return [
    {id:'r1',name:'1회차',period:'2026-11-16 ~ 2026-11-22',target:'2026-11-23',zones:[sample(zones[0],240,12,24),sample(zones[1],180,18,36)]},
    {id:'r2',name:'2회차',period:'2026-11-23 ~ 2026-11-29',target:'2026-11-30',zones:[sample(zones[0],300,9,15),sample(zones[1],null,null,null,'취소 결과가 도착하지 않아 집계가 완료되지 않았습니다.')]},
    {id:'r3',name:'3회차',period:'2026-11-30 ~ 2026-12-06',target:'2026-12-07',zones:[sample(zones[0],200,20,18),sample(zones[1],0,0,0,'관찰 기간의 가상 주문이 없습니다.')]}
  ];
}
export function seed() {return {schema:1,revision:0,active:0,rounds:fixtures().map(r=>({...r,closedAt:null})),decisions:[]};}
export function metrics(z) {
  const n=v=>Number.isSafeInteger(v)&&v>=0;
  if(!z.complete) return {known:false,reason:z.note||'자료 집계 미완료',delay:null,cancel:null};
  if(![z.total,z.cancelled,z.delivered,z.delayed].every(n)||z.total!==z.cancelled+z.delivered||z.delayed>z.delivered) return {known:false,reason:'주문 건수 또는 분모가 맞지 않습니다.',delay:null,cancel:null};
  if(z.total===0||z.delivered===0) return {known:false,reason:'비율을 판단할 배달 완료 표본이 없습니다.',delay:null,cancel:z.total?z.cancelled/z.total*100:null};
  return {known:true,reason:'기간 내 집계 완료',delay:z.delayed/z.delivered*100,cancel:z.cancelled/z.total*100};
}
export const latest=(s,rid,zid)=>s.decisions.filter(d=>d.roundId===rid&&d.zoneId===zid).at(-1);
const validDate=d=>typeof d==='string'&&Number.isFinite(Date.parse(d));
export function validate(s) {
  const fail=()=>{throw new Error('저장 형식이 올바르지 않습니다. 원본 백업 후 확인해 주세요.');};
  if(!s||s.schema!==1||!Number.isSafeInteger(s.revision)||s.revision<0||!Number.isInteger(s.active)||s.active<0||s.active>2||!Array.isArray(s.rounds)||s.rounds.length!==3||!Array.isArray(s.decisions))fail();
  for(const [i,f] of fixtures().entries()) {
    const r=s.rounds[i];if(!r||r.id!==f.id||r.name!==f.name||r.period!==f.period||r.target!==f.target||JSON.stringify(r.zones)!==JSON.stringify(f.zones)||(i<s.active?!validDate(r.closedAt):r.closedAt!==null))fail();
  }
  const ids=new Set();
  for(const d of s.decisions) {
    const index=s.rounds.findIndex(r=>r.id===d?.roundId),r=s.rounds[index],z=r?.zones.find(z=>z.id===d.zoneId);
    if(!d||index>s.active||!z||!Object.hasOwn(CHOICES,d.choice)||typeof d.reason!=='string'||!d.reason.trim()||d.reason.length>1000||!validDate(d.savedAt)||typeof d.id!=='string'||ids.has(d.id)||JSON.stringify(d.snapshot)!==JSON.stringify({period:r.period,target:r.target,zone:z})||(!metrics(z).known&&d.choice!=='hold'))fail();
    ids.add(d.id);
  }
  for(let i=0;i<s.active;i++)if(s.rounds[i].zones.some(z=>!latest(s,s.rounds[i].id,z.id)))fail();
  return s;
}
export function read(storage) {
  let raw;try{raw=storage.getItem(KEY);}catch{throw new Error('브라우저 저장소에 접근할 수 없습니다. 저장 권한을 확인해 주세요.');}
  if(raw===null)return seed();
  try{return validate(JSON.parse(raw));}catch{throw new Error('저장 기록을 읽을 수 없어 변경을 잠갔습니다. 자동 초기화하지 않습니다. 전체 기록 백업으로 원본을 보관해 주세요.');}
}
export function reduce(state,action,at=new Date().toISOString()) {
  validate(state);if(!validDate(at))throw new Error('기록 시각이 올바르지 않습니다.');
  const s=copy(state),r=s.rounds[s.active];
  if(action.roundId!==r.id)throw new Error('지난 회차는 조회만 가능합니다. 현재 검토 회차를 선택해 주세요.');
  if(action.type==='save') {
    const z=r.zones.find(z=>z.id===action.zoneId);
    if(!z||!Object.hasOwn(CHOICES,action.choice))throw new Error('권역과 집행 판단을 선택해 주세요.');
    if(typeof action.reason!=='string'||!action.reason.trim()||action.reason.length>1000)throw new Error('판단 이유를 1~1,000자로 입력해 주세요.');
    if(!metrics(z).known&&action.choice!=='hold')throw new Error('자료가 미완료이거나 표본이 없으면 보류만 저장할 수 있습니다.');
    const previous=latest(s,r.id,z.id),reason=action.reason.trim();
    if(previous?.choice===action.choice&&previous.reason===reason)throw new Error('같은 판단과 이유가 이미 저장돼 있습니다.');
    s.decisions.push({id:`decision-${s.decisions.length+1}`,roundId:r.id,zoneId:z.id,choice:action.choice,reason,savedAt:at,snapshot:copy({period:r.period,target:r.target,zone:z})});
  }else if(action.type==='next') {
    if(r.zones.some(z=>!latest(s,r.id,z.id)))throw new Error('두 권역의 판단과 이유를 모두 저장한 뒤 다음 회차를 여세요.');
    if(s.active===s.rounds.length-1)throw new Error('준비된 가상 회차는 3회차까지입니다.');
    r.closedAt=at;s.active++;
  }else throw new Error('지원하지 않는 작업입니다.');
  s.revision++;return validate(s);
}
export function commit(storage,action,revision,at) {
  const current=read(storage);if(current.revision!==revision)throw new Error('다른 탭에서 기록이 바뀌었습니다. 작성한 이유는 유지했습니다. 최신 기록을 불러온 뒤 다시 확인하세요.');
  const next=reduce(current,action,at);
  try{storage.setItem(KEY,JSON.stringify(next));}catch{throw new Error('저장에 실패했습니다. 작성한 이유는 유지했습니다. 저장 공간과 권한을 확인해 주세요.');}
  return next;
}
