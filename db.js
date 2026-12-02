// ══ Supabase 雲端儲存 ══
// 做法：每筆資料一列（collection + id），自動比對差異後寫入；並訂閱即時更新。
// 沒有 id 的設定類資料（清潔項目、單號計數…）整包存在 collection '_state'。
const SUPA_URL = 'https://rxajuzffpkwewgjkhjxw.supabase.co';
const SUPA_KEY = 'sb_publishable_bsmKBjwyJBkKpUlJICW-mw_5kDl0-x_';

const DB = (() => {
  // 有 id 的資料集合：name → [getter, setter, keyField]
  const COLS = {
    users:         [() => USERS,         v => USERS = v,         'username'],
    projects:      [() => projects,      v => projects = v],
    diaries:       [() => diaries,       v => diaries = v],
    appreciations: [() => appreciations, v => appreciations = v],
    purchases:     [() => purchases,     v => purchases = v],
    repairs:       [() => repairs,       v => repairs = v],
    equips:        [() => equips,        v => equips = v],
    vendors:       [() => vendors,       v => vendors = v],
    rpVendors:     [() => rpVendors,     v => rpVendors = v],
    meetings:      [() => meetings,      v => meetings = v],
    ledger:        [() => ledger,        v => ledger = v],
    salaries:      [() => salaries,      v => salaries = v],
    customers:     [() => customers,     v => customers = v],
    opportunities: [() => opportunities, v => opportunities = v],
    orders:        [() => orders,        v => orders = v],
    followups:     [() => followups,     v => followups = v],
    targets:       [() => targets,       v => targets = v],
    tasks:         [() => tasks,         v => tasks = v],
  };
  // 整包存的狀態
  const STATE = {
    hqItems: [() => hqItems, v => hqItems = v],
    stItems: [() => stItems, v => stItems = v],
    ocItems: [() => ocItems, v => ocItems = v],
    clRec:   [() => clRec,   v => clRec = v],
    purCnt:  [() => purCnt,  v => purCnt = v],
    repCnt:  [() => repCnt,  v => repCnt = v],
  };

  let sb = null, ready = false, saving = false, dirty = false, timer = null;
  // 快照：snap[col][id] = {json, pos}
  const snap = {};
  const stateSnap = {};

  const keyOf = (col, r) => {
    const kf = COLS[col][2] || 'id';
    if (r[kf] == null) r[kf] = Date.now() + '' + Math.floor(Math.random() * 1000);
    return String(r[kf]);
  };

  // ── 狀態指示 ──
  function status(text, color) {
    let el = document.getElementById('db-status');
    if (!el) {
      el = document.createElement('div');
      el.id = 'db-status';
      el.setAttribute('style', 'position:fixed;right:10px;bottom:10px;z-index:9999;font-size:11px;padding:4px 10px;border-radius:12px;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.15);pointer-events:none;font-family:sans-serif');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.color = color || '#666';
  }

  // ── 登入驗證 ──
  // 登入帳號 admin ↔ Supabase 帳號 admin@eleanore.local
  const EMAIL_DOMAIN = '@eleanore.local';
  const toEmail = u => String(u).trim().toLowerCase() + EMAIL_DOMAIN;
  const client = () => (sb = sb || supabase.createClient(SUPA_URL, SUPA_KEY));

  // 頁面載入時：若已登入過（session 還在），回傳帳號名稱
  async function currentUsername() {
    const { data } = await client().auth.getSession();
    const email = data.session?.user?.email;
    return email ? email.split('@')[0] : null;
  }
  async function signIn(username, password) {
    const { error } = await client().auth.signInWithPassword({ email: toEmail(username), password });
    if (error) throw new Error(/invalid/i.test(error.message) ? '帳號或密碼錯誤' : error.message);
  }
  async function signOut() {
    ready = false;
    try { await flush(true); } catch (e) {}
    await client().removeAllChannels();
    await client().auth.signOut();
  }
  // 管理者新增帳號：用獨立 client 註冊，不影響目前登入者
  async function createLogin(username, password) {
    const tmp = supabase.createClient(SUPA_URL, SUPA_KEY, { auth: { persistSession: false, autoRefreshToken: false, storageKey: 'signup-tmp' } });
    const { error } = await tmp.auth.signUp({ email: toEmail(username), password });
    if (error) throw new Error(/registered|exists/i.test(error.message) ? '這個帳號的登入資料已存在，請改用「重設密碼」' : error.message);
  }
  async function setPassword(username, password) {
    const { error } = await client().rpc('admin_set_password', { target: username, new_password: password });
    if (error) throw new Error(error.message);
  }
  async function changeMyPassword(password) {
    const { error } = await client().auth.updateUser({ password });
    if (error) throw new Error(/different/i.test(error.message) ? '新密碼不能跟舊密碼相同' : error.message);
  }

  // ── 載入（登入後） ──
  async function load() {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client().from('records').select('collection,id,pos,data').range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    apply(rows);
    takeSnapshot(false);
    ready = true;
    subscribe();
    status('☁️ 已連線', '#2e7d32');
  }

  function apply(rows) {
    const byCol = {};
    rows.forEach(r => (byCol[r.collection] = byCol[r.collection] || []).push(r));
    Object.keys(COLS).forEach(col => {
      const list = (byCol[col] || []).sort((a, b) => a.pos - b.pos).map(r => r.data);
      if (col === 'users') list.forEach(u => delete u.password); // 密碼不存在資料表
      COLS[col][1](list);
    });
    (byCol._state || []).forEach(r => { if (STATE[r.id]) STATE[r.id][1](r.data); });
  }

  // 把目前記憶體內容記成「已存」的快照；initial=true 時快照為空（全部待上傳）
  function takeSnapshot(initial) {
    Object.keys(COLS).forEach(col => {
      snap[col] = {};
      if (initial) return;
      COLS[col][0]().forEach((r, i) => { snap[col][keyOf(col, r)] = { json: JSON.stringify(r), pos: i }; });
    });
    Object.keys(STATE).forEach(k => { stateSnap[k] = initial ? null : JSON.stringify(STATE[k][0]()); });
  }

  // ── 比對差異並寫入 ──
  async function flush(force) {
    if ((!ready && !force) || saving) { dirty = true; return; }
    saving = true; dirty = false;
    const upserts = [], deletes = [];
    const who = (typeof CU !== 'undefined' && CU) ? CU.name : null;
    try {
      Object.keys(COLS).forEach(col => {
        const list = COLS[col][0]();
        const old = snap[col] || {};
        const seen = {};
        // 依陣列順序給位置：沿用舊位置，新資料插在前後鄰居之間
        const ids = list.map(r => keyOf(col, r));
        const pos = ids.map(id => (old[id] ? old[id].pos : null));
        // 若既有資料相對順序被改變（例如排序），全部重新編號
        let last = -Infinity, reordered = false;
        pos.forEach(p => { if (p != null) { if (p < last) reordered = true; last = p; } });
        if (reordered) ids.forEach((_, i) => pos[i] = i);
        else {
          for (let i = 0; i < pos.length; i++) {
            if (pos[i] != null) continue;
            let j = i; while (j < pos.length && pos[j] == null) j++;
            const lo = i > 0 ? pos[i - 1] : (j < pos.length ? pos[j] - (j - i) - 1 : -1);
            const hi = j < pos.length ? pos[j] : lo + (j - i) + 1;
            for (let k = i; k < j; k++) pos[k] = lo + (hi - lo) * (k - i + 1) / (j - i + 1);
            i = j - 1;
          }
        }
        list.forEach((r, i) => {
          const id = ids[i], json = JSON.stringify(r);
          seen[id] = 1;
          const o = old[id];
          if (!o || o.json !== json || o.pos !== pos[i]) {
            upserts.push({ collection: col, id, pos: pos[i], data: r, updated_by: who, updated_at: new Date().toISOString(), _json: json });
          }
        });
        Object.keys(old).forEach(id => { if (!seen[id]) deletes.push({ col, id }); });
      });
      Object.keys(STATE).forEach(k => {
        const json = JSON.stringify(STATE[k][0]());
        if (json !== stateSnap[k]) upserts.push({ collection: '_state', id: k, pos: 0, data: STATE[k][0](), updated_by: who, updated_at: new Date().toISOString(), _json: json });
      });
      if (!upserts.length && !deletes.length) return;
      status('⏳ 儲存中…', '#666');

      for (let i = 0; i < upserts.length; i += 500) {
        const chunk = upserts.slice(i, i + 500).map(({ _json, ...row }) => row);
        const { error } = await sb.from('records').upsert(chunk);
        if (error) throw error;
      }
      for (const d of deletes) {
        const { error } = await sb.from('records').delete().eq('collection', d.col).eq('id', d.id);
        if (error) throw error;
      }
      // 成功後才更新快照
      upserts.forEach(u => {
        if (u.collection === '_state') stateSnap[u.id] = u._json;
        else snap[u.collection][u.id] = { json: u._json, pos: u.pos };
      });
      deletes.forEach(d => delete snap[d.col][d.id]);
      status('☁️ 已儲存', '#2e7d32');
    } catch (e) {
      console.error('[DB] 儲存失敗', e);
      status('⚠️ 儲存失敗，稍後重試', '#c62828');
      dirty = true;
    } finally {
      saving = false;
      if (dirty) schedule(3000);
    }
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(flush, ms == null ? 600 : ms);
  }

  // ── 即時同步：別人改的資料 ──
  let rerenderTimer = null;
  function subscribe() {
    sb.channel('records-sync')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'records' }, payload => {
        const row = payload.eventType === 'DELETE' ? payload.old : payload.new;
        if (!row || !row.collection) return;
        const col = row.collection, id = row.id;
        if (col === '_state') {
          if (payload.eventType === 'DELETE' || !STATE[id]) return;
          const json = JSON.stringify(row.data);
          if (json === stateSnap[id]) return;
          STATE[id][1](row.data); stateSnap[id] = json;
        } else {
          if (!COLS[col]) return;
          const list = COLS[col][0]();
          const idx = list.findIndex(r => keyOf(col, r) === id);
          if (payload.eventType === 'DELETE') {
            if (!snap[col][id]) return;
            if (idx > -1) list.splice(idx, 1);
            delete snap[col][id];
          } else {
            const json = JSON.stringify(row.data);
            const o = snap[col][id];
            if (o && o.json === json && o.pos === row.pos) return; // 自己剛存的
            if (idx > -1) list.splice(idx, 1);
            // 依 pos 插回正確位置
            let at = list.findIndex(r => { const s = snap[col][keyOf(col, r)]; return s && s.pos > row.pos; });
            if (at < 0) at = list.length;
            list.splice(at, 0, row.data);
            snap[col][id] = { json, pos: row.pos };
          }
        }
        clearTimeout(rerenderTimer);
        rerenderTimer = setTimeout(rerender, 300);
      })
      .subscribe();
  }

  function rerender() {
    if (typeof CU === 'undefined' || !CU) return;
    ['renderAll', 'renderHome', 'renderCustomers', 'renderOpps', 'renderOrders', 'renderFollowups',
     'renderSalesOverview', 'renderLedger', 'renderSalary', 'renderFinOverview', 'renderClHistory']
      .forEach(fn => { try { if (typeof window[fn] === 'function') window[fn](); } catch (e) {} });
  }

  // ── 觸發存檔：使用者操作後自動比對 ──
  ['click', 'change', 'keyup', 'drop'].forEach(ev => document.addEventListener(ev, () => ready && schedule(), true));
  setInterval(() => ready && flush(), 5000);
  window.addEventListener('beforeunload', e => { if (dirty || saving) { flush(); e.preventDefault(); e.returnValue = ''; } });

  return { load, flush, status, currentUsername, signIn, signOut, createLogin, setPassword, changeMyPassword };
})();
