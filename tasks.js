// ══ 待辦事項（階段 1：會議 → 待辦 → 我的待辦） ══
// task = { id, title, assignee(姓名), due(YYYY-MM-DD), status:'open'|'done', note,
//          src:{type:'meeting'|'manual', id, title, date}, createdBy, createdAt, doneAt, doneBy }
let tasks = [];
let curMtgPanelId = null; // 目前打開的會議詳情（勾選後重畫用）

const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const activeNames = () => USERS.filter(u => !u.disabled).map(u => u.name);
const newTaskId = () => 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const mtgTasks = mtgId => tasks.filter(t => t.src && t.src.type === 'meeting' && String(t.src.id) === String(mtgId));
const nameOptions = sel => '<option value="">（未指定）</option>' + activeNames().map(n => `<option value="${escH(n)}"${n === sel ? ' selected' : ''}>${escH(n)}</option>`).join('')
  + (sel && !activeNames().includes(sel) ? `<option value="${escH(sel)}" selected>${escH(sel)}</option>` : '');

// 舊格式（會議裡的文字「事項｜負責人｜截止日」）轉成待辦；id 固定，多人同時轉換也不會重複
function migrateMtgTodos() {
  meetings.forEach(m => {
    if (m.todosMigrated) return;
    (m.todos || '').split('\n').map(s => s.trim()).filter(Boolean).forEach((line, i) => {
      const [title, assignee = '', due = ''] = line.split('｜').map(s => s.trim());
      const id = `m${m.id}-${i}`;
      if (tasks.some(t => t.id === id)) return;
      const done = !!(m.todoStatus && m.todoStatus[i]);
      tasks.push({ id, title, assignee, due, note: '', status: done ? 'done' : 'open',
        src: { type: 'meeting', id: m.id, title: m.title, date: m.date },
        createdBy: m.recorder || '', createdAt: m.date || today, doneAt: done ? (m.date || today) : '', doneBy: '' });
    });
    m.todosMigrated = true;
  });
}

function dueInfo(t) {
  if (!t.due) return { style: '', label: '' };
  if (t.status === 'done') return { style: '', label: '截止 ' + t.due };
  if (t.due < today) return { style: 'color:var(--danger);font-weight:700', label: '⚠ 逾期 ' + t.due };
  if (t.due === today) return { style: 'color:var(--warning);font-weight:700', label: '今天到期' };
  return { style: '', label: '截止 ' + t.due };
}

// 待辦排序：未完成在前；有截止日的依日期，沒截止日的放後面
const taskSort = (a, b) => (a.status === 'done') - (b.status === 'done') || (a.due || '9999') .localeCompare(b.due || '9999');

function taskRow(t, opt = {}) {
  const done = t.status === 'done', d = dueInfo(t);
  const src = t.src && t.src.type === 'meeting' && opt.showSrc !== false
    ? `<span style="cursor:pointer;color:var(--blue)" onclick="event.stopPropagation();gp(3);setTimeout(()=>showMtgPanel(${Number(t.src.id)}),150)">📋 ${escH(t.src.title || '會議')}</span>` : '';
  return `<div style="display:flex;gap:9px;padding:8px 0;border-bottom:1px solid var(--border);align-items:flex-start">
    <div class="ms-check${done ? ' done' : ''}" onclick="toggleTask('${t.id}')" title="${done ? '標記為未完成' : '標記為完成'}"></div>
    <div style="flex:1;min-width:0">
      <div style="font-size:12px;word-break:break-word;${done ? 'text-decoration:line-through;color:var(--text3)' : 'color:var(--text)'}">${escH(t.title)}</div>
      <div style="font-size:10px;color:var(--text3);margin-top:2px;display:flex;gap:8px;flex-wrap:wrap">
        ${opt.showAssignee !== false ? `<span>👤 ${escH(t.assignee || '未指定')}</span>` : ''}
        ${d.label ? `<span style="${d.style}">${d.label}</span>` : ''}
        ${src}
        ${done && t.doneBy ? `<span>✓ ${escH(t.doneBy)} ${escH(t.doneAt || '')}</span>` : ''}
      </div>
    </div>
    ${opt.editable !== false ? `<button class="btn btn-xs btn-outline" onclick="openTaskM('${t.id}')">編輯</button>` : ''}
  </div>`;
}

function toggleTask(id) {
  const t = tasks.find(x => x.id === id); if (!t) return;
  if (t.status === 'done') { t.status = 'open'; t.doneAt = ''; t.doneBy = ''; }
  else { t.status = 'done'; t.doneAt = today; t.doneBy = CU.name; toast('已完成：' + t.title, '✅'); }
  refreshTaskViews();
}

function refreshTaskViews() {
  try { renderMyTasks(); } catch (e) {}
  try { renderMtg(); } catch (e) {}
  try { renderMtgOpenTasks(); } catch (e) {}
  if (curMtgPanelId != null && $i('detail-panel').classList.contains('open')) showMtgPanel(curMtgPanelId);
}

// ── 首頁「我的待辦」 ──
let showDoneTasks = false;
function renderMyTasks() {
  const box = $i('home-tasks'); if (!box || !CU) return;
  const sel = $i('home-task-who');
  if (sel) {
    sel.style.display = isAdmin() ? '' : 'none';
    const cur = sel.value;
    sel.innerHTML = `<option value="">我的待辦</option><option value="__all">全部人</option>` + activeNames().filter(n => n !== CU.name).map(n => `<option value="${escH(n)}">${escH(n)}</option>`).join('');
    sel.value = cur;
  }
  const who = (isAdmin() && sel && sel.value) || CU.name;
  const mine = tasks.filter(t => who === '__all' || t.assignee === who);
  const open = mine.filter(t => t.status !== 'done').sort(taskSort);
  const done = mine.filter(t => t.status === 'done').sort((a, b) => (b.doneAt || '').localeCompare(a.doneAt || '')).slice(0, 10);
  const overdue = open.filter(t => t.due && t.due < today).length;
  $i('home-task-b').innerHTML = open.length ? `<span class="badge ${overdue ? 'br' : 'bb'}" style="font-size:9px">${open.length} 項${overdue ? `・逾期 ${overdue}` : ''}</span>` : '';
  box.innerHTML = (open.length ? open.map(t => taskRow(t, { showAssignee: who === '__all' })).join('')
      : `<div style="text-align:center;padding:14px;font-size:11px;color:var(--text3)">🎉 目前沒有未完成的待辦</div>`)
    + (done.length ? `<div style="text-align:center;padding-top:8px"><button class="btn btn-xs btn-outline" onclick="showDoneTasks=!showDoneTasks;renderMyTasks()">${showDoneTasks ? '隱藏' : '顯示'}最近完成（${done.length}）</button></div>`
      + (showDoneTasks ? done.map(t => taskRow(t, { showAssignee: who === '__all' })).join('') : '') : '');
}

// ── 新增 / 編輯待辦（不屬於會議的也可以） ──
let eTaskId = null;
function ensureTaskModal() {
  if ($i('task-m')) return;
  const div = document.createElement('div');
  div.className = 'modal-overlay'; div.id = 'task-m';
  div.innerHTML = `<div class="modal">
    <div class="mhd"><span id="task-m-t">新增待辦</span> <button class="mx" onclick="closeModal('task-m')">×</button></div>
    <div class="mbd">
      <div class="fg" style="margin-bottom:11px"><label>待辦事項</label><input type="text" id="tk-title" placeholder="要做什麼？"></div>
      <div class="fr">
        <div class="fg"><label>負責人</label><select id="tk-who"></select></div>
        <div class="fg"><label>截止日</label><input type="date" id="tk-due"></div>
      </div>
      <div class="fg" style="margin-bottom:6px"><label>備註</label><textarea id="tk-note" style="min-height:45px"></textarea></div>
      <div id="tk-src" style="font-size:11px;color:var(--text3)"></div>
    </div>
    <div class="mft"><button class="btn btn-outline" id="tk-del" style="color:var(--danger);margin-right:auto" onclick="delTask()">刪除</button><button class="btn btn-outline" onclick="closeModal('task-m')">取消</button><button class="btn btn-blue" onclick="submitTask()">儲存</button></div>
  </div>`;
  div.addEventListener('click', e => { if (e.target === div) closeModal('task-m'); });
  document.body.appendChild(div);
}
function openTaskM(id) {
  ensureTaskModal();
  const t = id ? tasks.find(x => x.id === id) : null;
  eTaskId = t ? t.id : null;
  $i('task-m-t').textContent = t ? '編輯待辦' : '新增待辦';
  $i('tk-title').value = t ? t.title : '';
  $i('tk-who').innerHTML = nameOptions(t ? t.assignee : CU.name);
  $i('tk-due').value = t ? t.due || '' : '';
  $i('tk-note').value = t ? t.note || '' : '';
  $i('tk-src').textContent = t && t.src && t.src.type === 'meeting' ? `來自會議：${t.src.title || ''}（${t.src.date || ''}）` : '';
  $i('tk-del').style.display = t ? '' : 'none';
  openModal('task-m');
  setTimeout(() => $i('tk-title').focus(), 50);
}
function submitTask() {
  const title = $i('tk-title').value.trim();
  if (!title) { toast('請填寫待辦事項', '⚠️'); return; }
  const f = { title, assignee: $i('tk-who').value, due: $i('tk-due').value, note: $i('tk-note').value };
  if (eTaskId) { Object.assign(tasks.find(x => x.id === eTaskId), f); toast('待辦已更新'); }
  else { tasks.unshift({ id: newTaskId(), ...f, status: 'open', src: { type: 'manual' }, createdBy: CU.name, createdAt: today, doneAt: '', doneBy: '' }); toast('待辦已新增', '✅'); }
  eTaskId = null; closeModal('task-m'); refreshTaskViews();
}
function delTask() {
  const i = tasks.findIndex(x => x.id === eTaskId); if (i < 0) return;
  if (!confirm(`確定刪除待辦「${tasks[i].title}」？`)) return;
  tasks.splice(i, 1); eTaskId = null; closeModal('task-m'); refreshTaskViews(); toast('已刪除', '🗑️');
}

// ── 會議表單：待辦逐列輸入 ──
function mtgTodoRowHTML(t) {
  return `<div class="mt-todo-row" data-id="${t.id || ''}" style="display:grid;grid-template-columns:1fr 110px 130px 28px;gap:6px;margin-bottom:6px;align-items:center">
    <input type="text" class="mtr-title" placeholder="待辦事項" value="${escH(t.title || '')}">
    <select class="mtr-who">${nameOptions(t.assignee || '')}</select>
    <input type="date" class="mtr-due" value="${escH(t.due || '')}">
    <button type="button" class="btn btn-xs btn-outline" style="color:var(--danger);padding:4px 0" onclick="this.parentElement.remove()" title="移除">×</button>
  </div>`;
}
function renderMtgTodoRows(m) {
  const box = $i('mt-todo-rows'); if (!box) return;
  const list = m ? mtgTasks(m.id) : [];
  box.innerHTML = list.map(mtgTodoRowHTML).join('');
  if (!list.length) addMtgTodoRow();
}
function addMtgTodoRow() { $i('mt-todo-rows').insertAdjacentHTML('beforeend', mtgTodoRowHTML({})); }

// 存會議時，把逐列待辦同步到 tasks
function syncMtgTodos(m) {
  const keep = new Set();
  document.querySelectorAll('#mt-todo-rows .mt-todo-row').forEach(row => {
    const title = row.querySelector('.mtr-title').value.trim(); if (!title) return;
    const f = { title, assignee: row.querySelector('.mtr-who').value, due: row.querySelector('.mtr-due').value };
    const src = { type: 'meeting', id: m.id, title: m.title, date: m.date };
    const t = row.dataset.id && tasks.find(x => x.id === row.dataset.id);
    if (t) { Object.assign(t, f, { src }); keep.add(t.id); }
    else { const id = newTaskId(); tasks.push({ id, ...f, note: '', status: 'open', src, createdBy: CU.name, createdAt: today, doneAt: '', doneBy: '' }); keep.add(id); }
  });
  for (let i = tasks.length - 1; i >= 0; i--) {
    const t = tasks[i];
    if (t.src && t.src.type === 'meeting' && String(t.src.id) === String(m.id) && !keep.has(t.id)) tasks.splice(i, 1);
  }
}

// ── 例行週會：範本＋待追蹤事項 ──
const WEEKLY_AGENDA = '1. 上週待辦檢查（見上方待追蹤事項）\n2. 各人工作報告：完成了什麼、卡在哪裡\n3. 討論與決議\n4. 本週待辦分派（每件事一位負責人＋截止日）';
function onMtgTypeChange() {
  if ($i('mt-type').value === '例行週會' && !$i('mt-agenda').value.trim()) $i('mt-agenda').value = WEEKLY_AGENDA;
  renderMtgOpenTasks();
}
function renderMtgOpenTasks() {
  const box = $i('mt-open-tasks'); if (!box) return;
  const open = tasks.filter(t => t.status !== 'done' && !(eMtgId && t.src && String(t.src.id) === String(eMtgId))).sort(taskSort);
  if ($i('mt-type').value !== '例行週會' || !open.length) { box.innerHTML = ''; return; }
  const byWho = {};
  open.forEach(t => (byWho[t.assignee || '未指定'] = byWho[t.assignee || '未指定'] || []).push(t));
  box.innerHTML = `<div style="background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:9px 12px;margin-bottom:11px">
    <div style="font-size:11px;font-weight:700;color:var(--text);margin-bottom:4px">📌 待追蹤事項（未完成 ${open.length} 項）<span style="font-weight:400;color:var(--text3)">　開會時逐項確認，完成就打勾</span></div>
    ${Object.keys(byWho).map(w => `<div style="font-size:10px;font-weight:700;color:var(--text3);margin-top:6px">${escH(w)}</div>` + byWho[w].map(t => taskRow(t, { showAssignee: false, editable: false, showSrc: false })).join('')).join('')}
  </div>`;
}

// 手機版：待辦列改成兩行
document.head.insertAdjacentHTML('beforeend', `<style>
@media (max-width:600px){ .mt-todo-row{grid-template-columns:1fr 1fr 28px !important} .mt-todo-row .mtr-title{grid-column:1/-1} }
</style>`);
