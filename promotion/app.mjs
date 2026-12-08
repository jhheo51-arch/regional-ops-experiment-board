import {KEY, CHOICES, read, commit, metrics, latest} from './core.mjs';

const $ = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const count = n => n === null ? '미집계' : `${n.toLocaleString('ko-KR')}건`;
const percent = n => n === null ? '산출 불가' : `${n.toFixed(1)}%`;
const when = iso => new Date(iso).toLocaleString('ko-KR', {timeZone:'Asia/Seoul',hour12:false});
let state, viewed = 0, zoneId = 'goyang', busy = false, broken = false;
const drafts = new Map();
const currentRound = () => state.rounds[viewed];
const draftKey = () => `${currentRound().id}/${zoneId}`;
function message(text, error = false) {
  $('message').textContent = text;
  $('message').classList.toggle('error', error);
}
function capture() {
  if (!state || broken || $('form').hidden) return;
  drafts.set(draftKey(), {choice:document.querySelector('[name=choice]:checked')?.value || '',reason:$('reason').value});
}
function controls() {
  const unavailable = broken || busy || !state;
  $('round').disabled = unavailable;
  $('refresh').disabled = busy;
  $('backup').disabled = busy;
  document.querySelectorAll('[data-zone]').forEach(b => b.disabled = unavailable);
  $('next').disabled = unavailable || viewed !== state?.active || state?.active === 2 || currentRound().zones.some(z => !latest(state, currentRound().id, z.id));
  $('form').querySelectorAll('input, textarea, button').forEach(input => input.disabled = unavailable);
  if (!state) return;
  const unknown = !metrics(currentRound().zones.find(z => z.id === zoneId)).known;
  document.querySelectorAll('[name=choice]').forEach(input => input.disabled = unavailable || viewed !== state.active || (unknown && input.value !== 'hold'));
  $('reason').disabled = unavailable || viewed !== state.active;
  $('form').querySelector('[type=submit]').disabled = unavailable || viewed !== state.active || !navigator.locks;
  $('clear-draft').disabled = unavailable || viewed !== state.active;
}
function snapshot(z) {
  const m = metrics(z);
  return `전체 주문 ${count(z.total)}, 배달 완료 ${count(z.delivered)}, 지연 ${count(z.delayed)}, 취소 ${count(z.cancelled)}<br>지연율 ${percent(m.delay)} / 취소율 ${percent(m.cancel)}`;
}
function render() {
  const r = currentRound(), z = r.zones.find(z => z.id === zoneId), m = metrics(z), past = viewed !== state.active;
  $('round').innerHTML = state.rounds.slice(0, state.active + 1).map((r,i) => `<option value="${i}" ${i===viewed?'selected':''}>${r.name}${i===state.active?' (검토 중)':' (마감)'}</option>`).join('');
  $('round-note').textContent = past ? '마감한 회차는 조회만 가능합니다.' : state.active === 2 ? '준비된 가상 회차는 여기까지입니다. 판단 저장과 지난 회차 조회를 계속할 수 있습니다.' : '두 권역의 판단을 저장하면 다음 가상 회차를 열 수 있습니다.';
  $('next').textContent = state.active === 2 ? '마지막 가상 회차' : '다음 회차 열기';
  $('period').textContent = `관찰 기간 ${r.period} / 프로모션 후보일 ${r.target} / 가상 집계`;
  $('progress').textContent = `검토 ${r.zones.filter(z => latest(state,r.id,z.id)).length} / ${r.zones.length}권역`;
  $('comparison').innerHTML = `<table><caption class="sr-only">${r.name} 가상 주문 지표와 저장한 판단</caption><thead><tr><th scope="col">권역 선택</th><th scope="col">전체 주문</th><th scope="col">지연율</th><th scope="col">취소율</th><th scope="col">저장한 판단</th></tr></thead><tbody>${r.zones.map(z => {
    const m = metrics(z), d = latest(state,r.id,z.id);
    return `<tr class="${z.id===zoneId?'selected':''}"><td><button data-zone="${z.id}" aria-pressed="${z.id===zoneId}">${esc(z.name)}</button><small>${esc(m.reason)}</small></td><td data-label="전체 주문"><strong>${count(z.total)}</strong><small>배달 완료 ${count(z.delivered)}</small></td><td data-label="지연율"><strong>${percent(m.delay)}</strong><small>지연 ${count(z.delayed)} / 완료 ${count(z.delivered)}</small></td><td data-label="취소율"><strong>${percent(m.cancel)}</strong><small>취소 ${count(z.cancelled)} / 전체 ${count(z.total)}</small></td><td><span class="badge ${!d||d.choice==='hold'?'warn':''}">${d?CHOICES[d.choice]:'미검토'}</span></td></tr>`;
  }).join('')}</tbody></table>`;
  $('zone-title').textContent = z.name;
  $('mode').textContent = past ? '마감 / 조회 전용' : `${r.name} 판단 입력`;
  $('evidence').innerHTML = `<div class="notice ${m.known?'':'warn'}"><strong>${m.known?'비율과 표본을 함께 보고 판단하세요.':'자료 부족: 보류만 저장할 수 있습니다.'}</strong><p>${esc(m.reason)}${m.known?' 자동 권장 기준은 적용하지 않습니다.':' 누락이나 표본 부족을 0% 또는 정상으로 처리하지 않습니다.'}</p></div><div class="evidence-line">${snapshot(z)}</div>`;
  $('form').hidden = past;
  $('readonly').hidden = !past;
  $('readonly').textContent = '이 회차의 판단은 마감되었습니다. 판단 이력에서 이유와 당시 수치를 확인하세요.';
  const draft = drafts.get(draftKey()) || {choice:'',reason:''};
  document.querySelectorAll('[name=choice]').forEach(input => input.checked = input.value === draft.choice);
  $('reason').value = draft.reason;
  $('form-error').textContent = '';
  $('save-note').textContent = latest(state,r.id,z.id) ? '다시 저장해도 이전 판단과 이유는 보존됩니다.' : '이 브라우저에 당시 수치와 함께 저장합니다.';
  const history = state.decisions.filter(d => d.zoneId === zoneId && state.rounds.findIndex(r=>r.id===d.roundId) <= viewed).toReversed();
  $('history-count').textContent = `${history.length}건`;
  $('history').innerHTML = history.length ? history.map((d,i) => {
    const round = state.rounds.find(r=>r.id===d.roundId), isLatest = latest(state,d.roundId,d.zoneId).id === d.id;
    const status = isLatest ? (round.closedAt ? '최종 판단' : '현재 판단') : '이전 판단';
    return `<article class="history-item"><div class="history-top"><h3>${round.name} ${status}</h3><span class="badge ${d.choice==='hold'?'warn':''}">${CHOICES[d.choice]}</span></div><p class="reason">${esc(d.reason)}</p><small>${when(d.savedAt)} (한국 시각) 저장</small><details ${i===0?'open':''}><summary>저장 당시 수치와 기간</summary><div class="snapshot">관찰 기간 ${d.snapshot.period}<br>후보일 ${d.snapshot.target}<br>${snapshot(d.snapshot.zone)}<br>${esc(metrics(d.snapshot.zone).reason)}</div></details></article>`;
  }).join('') : '<p class="empty">이 권역의 저장 기록이 없습니다. 판단과 이유를 저장하면 다음 회차에서도 확인할 수 있습니다.</p>';
  controls();
}
async function mutate(action) {
  if (busy || broken) return;
  capture();
  if (action.type === 'next' && [...drafts].some(([key,d]) => key.startsWith(`${currentRound().id}/`) && (d.choice || d.reason.trim()))) {
    message('현재 회차에 저장하지 않은 입력이 있습니다. 각 권역의 입력을 저장하거나 선택과 이유를 비운 뒤 다음 회차를 여세요.',true);
    return;
  }
  const expectedRevision = state.revision;
  let succeeded = false;
  busy = true; controls();
  try {
    if (!navigator.locks) throw new Error('이 브라우저는 안전한 동시 저장을 지원하지 않습니다. 최신 Chrome 또는 Edge에서 localhost 주소로 열어 주세요.');
    state = await navigator.locks.request(KEY, () => commit(localStorage,action,expectedRevision));
    if (action.type === 'save') drafts.delete(draftKey());
    else viewed = state.active;
    render();
    message(action.type === 'save' ? '판단과 이유, 당시 수치를 저장했습니다.' : '다음 가상 회차를 열었습니다. 이전 회차의 판단과 수치는 아래 기록에 남아 있습니다.');
    succeeded = true;
  } catch (error) {
    message(error.message,true);
    $('form-error').textContent = error.message;
  } finally {
    busy = false; controls();
    if (succeeded) (action.type === 'next' ? $('round') : $('form').querySelector('[type=submit]')).focus();
  }
}
const clearDraft = document.createElement('button');
clearDraft.type = 'button'; clearDraft.id = 'clear-draft'; clearDraft.textContent = '입력 비우기';
clearDraft.addEventListener('click',() => {
  if (busy || broken) return;
  drafts.delete(draftKey()); render(); $('reason').focus();
  message('미저장 입력을 비웠습니다. 저장된 판단 이력은 그대로 유지됩니다.');
});
$('form').querySelector('.save-row').insertBefore(clearDraft,$('form').querySelector('[type=submit]'));
$('form').addEventListener('submit',event => {
  event.preventDefault();
  mutate({type:'save',roundId:currentRound().id,zoneId,choice:document.querySelector('[name=choice]:checked')?.value,reason:$('reason').value});
});
$('form').addEventListener('input',capture);
$('comparison').addEventListener('click',event => {
  const button = event.target.closest('[data-zone]');
  if (!button) return;
  capture(); zoneId = button.dataset.zone; render(); $('review').focus();
});
$('round').addEventListener('change',event => {capture();viewed = Number(event.target.value);render();});
$('next').addEventListener('click',() => mutate({type:'next',roundId:currentRound().id}));
function load(initial = false) {
  capture();
  try {
    state = read(localStorage); broken = false;
    if (initial) viewed = state.active;
    viewed = Math.min(viewed,state.active);
    render();
    message(initial ? '' : '최신 기록을 불러왔습니다. 미저장 이유를 유지했으니 저장 전에 다시 확인하세요.');
    if (!navigator.locks) message('동시 저장을 지원하지 않는 브라우저입니다. 최신 Chrome 또는 Edge의 localhost 주소를 이용해 주세요.',true);
  } catch (error) {broken = true;message(error.message,true);controls();}
}
$('refresh').addEventListener('click',() => load());
window.addEventListener('storage',event => {
  if (event.key === KEY || event.key === null) message('다른 탭에서 기록이 변경되었습니다. 최신 기록 불러오기로 확인하세요. 입력 중인 이유는 유지됩니다.',true);
});
$('backup').addEventListener('click',() => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) throw new Error('아직 저장한 기록이 없습니다. 먼저 판단을 저장해 주세요.');
    const url = URL.createObjectURL(new Blob([raw],{type:'application/json;charset=utf-8'}));
    const a = document.createElement('a');a.href = url;a.download = `promotion-review-${new Date().toISOString().replace(/[:.]/g,'-')}.json`;
    a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    message('전체 기록의 JSON 다운로드를 요청했습니다. 브라우저 다운로드 목록을 확인하세요.');
  } catch (error) {message(error.message,true);}
});
load(true);
