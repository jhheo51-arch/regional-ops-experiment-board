import test from 'node:test';
import assert from 'node:assert/strict';
import {KEY,seed,metrics,read,reduce,commit,latest,validate} from './core.mjs';

const at = '2026-12-08T03:00:00.000Z';
const save = (s,zoneId='goyang',choice='proceed',reason='주문 표본과 지연율을 확인했습니다.') => reduce(s,{type:'save',roundId:s.rounds[s.active].id,zoneId,choice,reason},at);
const next = s => reduce(s,{type:'next',roundId:s.rounds[s.active].id},at);
const closeReady = () => save(save(seed()),'daegu','reduce','지연율이 높아 대상을 절반으로 줄입니다.');
const store = (initial={}) => {const data = new Map(Object.entries(initial));return {data,getItem:k=>data.has(k)?data.get(k):null,setItem:(k,v)=>data.set(k,v)};};

test('지연율은 완료 주문, 취소율은 전체 주문을 분모로 사용한다',()=>{
  const m=metrics(seed().rounds[0].zones[0]);
  assert.equal(m.delay,24/228*100);assert.equal(m.cancel,5);assert.equal(m.known,true);
});
test('미집계, 무주문, 전량 취소는 정상 0%로 바꾸지 않는다',()=>{
  const s=seed();assert.deepEqual(metrics(s.rounds[1].zones[1]),{known:false,reason:s.rounds[1].zones[1].note,delay:null,cancel:null});
  assert.equal(metrics(s.rounds[2].zones[1]).delay,null);assert.equal(metrics(s.rounds[2].zones[1]).cancel,null);
  const m=metrics({...s.rounds[0].zones[0],total:12,delivered:0,cancelled:12,delayed:0});assert.equal(m.known,false);assert.equal(m.cancel,100);
});
test('음수, 소수, 불일치 건수와 완료보다 많은 지연은 유효하지 않다',()=>{
  const z=seed().rounds[0].zones[0];for(const patch of [{total:-1},{total:2.5},{delayed:229},{delivered:200},{delayed:NaN}])assert.equal(metrics({...z,...patch}).known,false);
});
test('세 가지 판단과 이유를 저장하고 과거 수정 이력을 보존한다',()=>{
  let s=save(seed());s=save(s,'goyang','reduce','지연 부담 때문에 규모를 50%로 조정합니다.');s=save(s,'goyang','hold','취소 원인을 확인한 뒤 재개합니다.');
  assert.equal(s.decisions.length,3);assert.equal(latest(s,'r1','goyang').choice,'hold');assert.equal(s.decisions[0].choice,'proceed');
});
test('미선택, 공백 이유, 초과 길이, 잘못된 권역은 거절한다',()=>{
  for(const [zone,choice,reason] of [['goyang','','사유'],['goyang','hold','  '],['goyang','hold','가'.repeat(1001)],['unknown','hold','사유']])assert.throws(()=>save(seed(),zone,choice,reason));
});
test('동일 판단과 이유의 연속 저장은 중복 생성하지 않는다',()=>{
  const s=save(seed(),'goyang','hold','이유');assert.throws(()=>save(s,'goyang','hold',' 이유 '),/이미 저장/);assert.equal(s.decisions.length,1);
});
test('두 권역을 모두 검토해야 다음 회차를 열 수 있다',()=>{
  assert.throws(()=>next(seed()),/두 권역/);assert.throws(()=>next(save(seed())),/두 권역/);
  assert.equal(next(closeReady()).active,1);
});
test('다음 회차는 수치와 판단을 분리하고 이전 수치와 이유를 보존한다',()=>{
  const original=closeReady(), snapshot=structuredClone(original.decisions);const s=next(original);
  assert.deepEqual(s.decisions,snapshot);assert.equal(s.rounds[1].zones[0].total,300);assert.equal(s.decisions[0].snapshot.zone.total,240);
  assert.equal(latest(s,'r2','goyang'),undefined);assert.equal(original.active,0);assert.equal(s.rounds[0].closedAt,at);
});
test('마감 회차의 판단을 수정할 수 없다',()=>{
  assert.throws(()=>reduce(next(closeReady()),{type:'save',roundId:'r1',zoneId:'goyang',choice:'hold',reason:'덮어쓰기'},at),/조회만/);
});
test('미완료 자료와 무주문은 보류만 허용하며 세 번째 회차에서 종료한다',()=>{
  let s=next(closeReady());assert.throws(()=>save(s,'daegu','proceed'),/보류만/);assert.throws(()=>save(s,'daegu','reduce'),/보류만/);
  s=next(save(save(s),'daegu','hold','집계가 완료되면 재검토합니다.'));
  assert.throws(()=>save(s,'daegu','reduce'),/보류만/);s=save(save(s),'daegu','hold','표본이 없어 보류합니다.');assert.throws(()=>next(s),/3회차/);
});
test('새로 읽을 때 판단과 당시 수치가 그대로 복원된다',()=>{
  const s=next(closeReady()), storage=store({[KEY]:JSON.stringify(s)});assert.deepEqual(read(storage),s);
});
test('다른 탭에서 변경한 경우 오래된 저장 요청은 거절한다',()=>{
  const storage=store(),action={type:'save',roundId:'r1',zoneId:'goyang',choice:'hold',reason:'추가 확인'};
  commit(storage,action,0,at);assert.throws(()=>commit(storage,{...action,zoneId:'daegu'},0,at),/다른 탭/);assert.equal(read(storage).decisions.length,1);
});
test('저장 공간 실패 시 기존 기록을 유지하고 성공으로 반환하지 않는다',()=>{
  const original=save(seed()),storage=store({[KEY]:JSON.stringify(original)});storage.setItem=()=>{throw new Error('quota');};
  assert.throws(()=>commit(storage,{type:'save',roundId:'r1',zoneId:'daegu',choice:'hold',reason:'후속 확인'},1,at),/저장에 실패/);assert.deepEqual(read(storage),original);
});
test('손상된 저장 기록은 자동 초기화하지 않는다',()=>{
  const storage=store({[KEY]:'{broken'});assert.throws(()=>read(storage),/자동 초기화하지/);assert.equal(storage.getItem(KEY),'{broken');
  assert.throws(()=>read({getItem(){throw new Error('blocked');}}),/접근할 수/);
});
test('변조된 스냅샷과 불완전한 마감 기록은 실패 처리한다',()=>{
  const s=save(seed());s.decisions[0].snapshot.zone.total=999;assert.throws(()=>validate(s));
  const s2=next(closeReady());s2.decisions=[];assert.throws(()=>validate(s2));
});
test('기존 운영 보드 저장 키를 변경하지 않는다',()=>{
  const storage=store({'ilsan-ops-incidents':'original','traffic-history':'original'});
  commit(storage,{type:'save',roundId:'r1',zoneId:'goyang',choice:'hold',reason:'확인 필요'},0,at);
  assert.equal(storage.getItem('ilsan-ops-incidents'),'original');assert.equal(storage.getItem('traffic-history'),'original');assert.equal(storage.data.size,3);
});
