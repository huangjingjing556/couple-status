'use strict';

const $ = (id) => document.getElementById(id);
const SERVER = (window.APP_SERVER_URL || '').replace(/\/+$/, '');
const CRED_KEY = 'couple_status_cred_v1';
const AVATARS = ['💗', '👑', '🐣', '🦊', '🐱', '🐰', '🌙', '⭐', '🍓', '🌷', '🐻', '🍑'];
const MOODS = ['😊', '🥰', '😴', '😢', '😤', '🤔', '😎', '🥺', '🫶', '😋', '🤒', '✨'];
const ACTIVITY_CHIPS = ['在上班', '在开会', '在通勤', '在吃饭', '在刷剧', '刚睡醒', '想你了', '出去走走'];
const AVAIL = [
  { key: 'chat', label: '想聊 💬' },
  { key: 'quiet', label: '想静静 🌿' },
  { key: 'busy', label: '忙碌中 ⏳' },
  { key: 'sleep', label: '睡觉啦 🌙' },
];
const AVAIL_LABEL = { chat: '想聊', quiet: '想静静', busy: '忙碌中', sleep: '睡觉啦' };

let cred = loadCred();
let snap = null;
let es = null;
let esList = [];
let activeSlot = 'A';
let snapBySlot = { A: null, B: null };
let obEmoji = '💗';
let edMood = '😊';
let edAvail = 'chat';
let lastNudgeBySlot = { A: null, B: null };
let todoFilter = '全部';

function loadCred() {
  try {
    const c = JSON.parse(localStorage.getItem(CRED_KEY) || 'null');
    return c && c.code && (c.token || (c.tokens && c.tokens.A)) ? c : null;
  } catch (e) { return null; }
}
function saveCred(c) {
  cred = c;
  localStorage.setItem(CRED_KEY, JSON.stringify(c));
}
function clearCred() {
  cred = null;
  localStorage.removeItem(CRED_KEY);
}
function myToken() {
  return cred.demo ? cred.tokens[activeSlot] : cred.token;
}
function authBody(extra) {
  return Object.assign({ code: cred.code, token: myToken() }, extra || {});
}

/* ---------- Auto location (native background service / browser fallback) ---------- */
function isNative() {
  return !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
}
function bgPlugin() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.BackgroundLocation;
}
const AutoLoc = {
  mode: null,
  handle: null,
  key: null,
  sync(s) {
    const me = s && s.me;
    const st = (me && me.state) || {};
    const isDemo = !!(cred && cred.demo);
    const want = !!(st.sharingLocation && !isDemo && cred);
    const slot = isDemo ? activeSlot : cred.slot;
    const sec = [30, 60, 120, 300].includes(Number(st.locIntervalSec)) ? Number(st.locIntervalSec) : 60;
    const key = want ? [cred.code, cred.slot, myToken(), sec].join('|') : null;
    if (key === this.key) return;
    this.stop();
    this.key = key;
    if (!want) return;
    if (isNative() && bgPlugin()) {
      this.mode = 'native';
      bgPlugin().start({ code: cred.code, token: myToken(), intervalSec: sec, serverUrl: SERVER || location.origin })
        .catch((e) => toast('后台定位启动失败：' + (e && e.message ? e.message : '请检查定位权限')));
    } else if (navigator.geolocation) {
      this.mode = 'browser';
      const report = () => navigator.geolocation.getCurrentPosition(
        (pos) => api('/api/location', 'POST', authBody({ lat: pos.coords.latitude, lng: pos.coords.longitude })).catch(() => {}),
        () => {},
        { enableHighAccuracy: true, timeout: 15000 }
      );
      report();
      this.handle = setInterval(report, sec * 1000);
    }
    void slot;
  },
  stop() {
    if (this.mode === 'native' && bgPlugin()) bgPlugin().stop().catch(() => {});
    if (this.handle) { clearInterval(this.handle); this.handle = null; }
    this.mode = null;
  },
};

async function api(path, method, body) {
  const opts = { method: method || 'GET' };
  if (body) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(SERVER + path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '出错了，稍后再试');
  return data;
}

let toastTimer = null;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2200);
}

function showView(name) {
  ['onboard', 'main'].forEach((v) => $('view-' + v).classList.toggle('hidden', v !== name));
}
function goPage(page) {
  ['ta', 'nest', 'me'].forEach((p) => {
    $('page-' + p).classList.toggle('hidden', p !== page);
  });
  document.querySelectorAll('.tabbar-item').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === page);
  });
  if (page === 'nest') renderNest();
  if (page === 'me') renderMe();
}

/* ---------- Onboarding ---------- */
function renderEmojiRow(container, list, selected, onPick) {
  container.innerHTML = '';
  list.forEach((em) => {
    const b = document.createElement('button');
    b.className = 'emoji-opt' + (em === selected ? ' sel' : '');
    b.textContent = em;
    b.onclick = () => {
      container.querySelectorAll('.emoji-opt').forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
      onPick(em);
    };
    container.appendChild(b);
  });
}

function setupOnboard() {
  renderEmojiRow($('ob-emoji-row'), AVATARS, obEmoji, (em) => { obEmoji = em; });
  $('btn-demo').onclick = async () => {
    try {
      const r = await api('/api/demo', 'POST');
      saveCred({ code: r.code, tokens: r.tokens, slot: 'A', demo: true });
      activeSlot = 'A';
      lastNudgeBySlot = { A: null, B: null };
      snapBySlot = { A: r.snapshotA, B: r.snapshotB };
      enterMain(r.snapshotA);
      toast('已进入模拟双人：点上方切换「大王 / 小六子」视角 ✨');
    } catch (e) { toast(e.message); }
  };
  $('btn-create').onclick = async () => {
    const name = $('ob-name').value.trim();
    try {
      const r = await api('/api/create', 'POST', { name, emoji: obEmoji });
      saveCred({ code: r.code, token: r.token, slot: r.slot });
      enterMain(r.snapshot);
      toast('空间建好啦，把配对码发给 TA 吧 💗');
    } catch (e) { toast(e.message); }
  };
  $('btn-join-toggle').onclick = () => {
    $('join-box').classList.toggle('hidden');
    if (!$('join-box').classList.contains('hidden')) $('ob-code').focus();
  };
  $('btn-check-code').onclick = async () => {
    const code = $('ob-code').value.trim().toUpperCase();
    $('ob-code').value = code;
    if (code.length !== 6) { $('join-hint').textContent = '请输入 6 位配对码'; return; }
    try {
      const r = await api('/api/check?code=' + encodeURIComponent(code));
      if (r.filled.B) $('join-hint').textContent = '这个空间已经满两个人了';
      else $('join-hint').textContent = '✓ ' + (r.aName || 'TA') + ' 的空间，可以加入';
    } catch (e) { $('join-hint').textContent = e.message; }
  };
  $('btn-join-confirm').onclick = async () => {
    const code = $('ob-code').value.trim().toUpperCase();
    const name = $('ob-name').value.trim();
    if (code.length !== 6) { toast('请输入 6 位配对码'); return; }
    try {
      const r = await api('/api/join', 'POST', { code, name, emoji: obEmoji });
      saveCred({ code: r.code, token: r.token, slot: r.slot });
      enterMain(r.snapshot);
      toast('连上啦，从此是一个频道 💗');
    } catch (e) { toast(e.message); }
  };
}

/* ---------- Main & SSE ---------- */
function enterMain(initialSnap) {
  showView('main');
  $('demo-bar').classList.toggle('hidden', !(cred && cred.demo));
  if (cred && cred.demo) {
    $('demo-slot-a').classList.toggle('active', activeSlot === 'A');
    $('demo-slot-b').classList.toggle('active', activeSlot === 'B');
  }
  goPage('ta');
  if (initialSnap) applySnap(initialSnap);
  connectSSE();
}

function closeSSE() {
  if (es) { es.close(); es = null; }
  esList.forEach((x) => x.close());
  esList = [];
}

function connectSSE() {
  closeSSE();
  if (!cred) return;
  const mk = (tok, onData) => {
    const src = new EventSource(SERVER + '/api/events?code=' + encodeURIComponent(cred.code) + '&token=' + encodeURIComponent(tok));
    src.onmessage = (ev) => {
      try { onData(JSON.parse(ev.data)); } catch (e) {}
    };
    return src;
  };
  if (cred.demo) {
    ['A', 'B'].forEach((slot) => {
      esList.push(mk(cred.tokens[slot], (s) => {
        snapBySlot[slot] = s;
        if (slot === activeSlot) applySnap(s);
      }));
    });
  } else {
    es = mk(cred.token, (s) => applySnap(s));
  }
}

function switchSlot(slot) {
  if (!cred || !cred.demo || slot === activeSlot) return;
  activeSlot = slot;
  $('demo-slot-a').classList.toggle('active', slot === 'A');
  $('demo-slot-b').classList.toggle('active', slot === 'B');
  const s = snapBySlot[slot];
  if (s) applySnap(s);
  toast('现在以「' + (s && s.me ? s.me.name : slot) + '」的视角查看');
}

function timeAgo(ts) {
  if (!ts) return '';
  const d = Date.now() - ts;
  if (d < 60000) return '刚刚';
  if (d < 3600000) return Math.floor(d / 60000) + ' 分钟前';
  if (d < 86400000) return Math.floor(d / 3600000) + ' 小时前';
  const dt = new Date(ts);
  return (dt.getMonth() + 1) + '/' + dt.getDate();
}

function applySnap(s) {
  snap = s;
  $('space-name').textContent = s.name;
  $('code-text').textContent = s.code;
  $('big-code').textContent = s.code;

  const waiting = !s.other;
  $('waiting-card').classList.toggle('hidden', !waiting);
  $('ta-content').classList.toggle('hidden', waiting);
  if (waiting) return;

  const o = s.other;
  const st = o.state || {};
  $('ta-avatar').textContent = o.emoji || '🐣';
  $('ta-name').textContent = o.name || 'TA';
  const online = !!(s.online && s.online[o.slot]);
  $('ta-dot').classList.toggle('on', online);
  $('ta-online-text').textContent = online ? '在线 · 正在看着' : '暂时离线';
  const av = $('ta-avail');
  av.textContent = AVAIL_LABEL[st.availability] || '想聊';
  av.className = 'avail-pill ' + (st.availability || '');
  $('ta-mood').textContent = st.mood || '😊';
  $('ta-mood-text').textContent = st.moodText || '今天还不错';
  $('ta-activity').textContent = st.activity ? '· ' + st.activity : '';
  $('ta-updated').textContent = timeAgo(st.updatedAt) + '更新';

  let loc = st.locationText || '未分享';
  if (s.distanceKm != null) {
    loc = (st.locationText ? st.locationText + ' · ' : '') + '距你 ' + s.distanceKm + ' km';
  }
  if (st.sharingLocation && st.locationUpdatedAt) {
    loc = (loc === '未分享' ? '实时位置' : loc) + ' · ' + timeAgo(st.locationUpdatedAt) + '更新';
  }
  $('ta-location').textContent = loc;
  $('ta-sharing-badge').classList.toggle('hidden', !st.sharingLocation);
  $('ta-battery').textContent = st.battery != null ? st.battery + '%' : '未分享';
  $('ta-sleep').textContent = (st.sleepTime || st.wakeTime)
    ? (st.sleepTime ? st.sleepTime + ' 睡' : '') + (st.sleepTime && st.wakeTime ? ' · ' : '') + (st.wakeTime ? st.wakeTime + ' 起' : '')
    : '未设置';

  const noteCard = $('note-card');
  if (s.note && s.note.text) {
    noteCard.classList.remove('hidden');
    const mine = s.note.from === s.viewerSlot;
    $('note-from').textContent = (mine ? '你留给 TA 的话' : (s.note.fromName || 'TA') + ' 留给你的一句话') + ' · ' + timeAgo(s.note.at);
    $('note-text').textContent = s.note.text;
  } else {
    noteCard.classList.add('hidden');
  }

  const me = s.me || {};
  const mst = me.state || {};
  $('me-avatar').textContent = me.emoji || '💗';
  $('me-strip-val').textContent = (mst.mood || '😊') + ' ' + (mst.moodText || '今天还不错') + (mst.activity ? ' · ' + mst.activity : '');

  // Nudge from the other side (track per viewer so demo switching still triggers it)
  const vid = s.viewerSlot;
  if (s.nudge && s.nudge.id !== lastNudgeBySlot[vid] && s.nudge.from !== vid) {
    lastNudgeBySlot[vid] = s.nudge.id;
    showNudge(s.nudge.fromName);
  } else if (s.nudge) {
    lastNudgeBySlot[vid] = s.nudge.id;
  }

  AutoLoc.sync(s);
  renderNest();
  renderMe();
}

function showNudge(fromName) {
  $('nudge-title').textContent = (fromName || 'TA') + ' 戳了戳你 👆';
  $('nudge-overlay').classList.remove('hidden');
  if (navigator.vibrate) navigator.vibrate([120, 60, 120]);
}

/* ---------- Nest ---------- */
function renderNest() {
  if (!snap) return;
  const todos = snap.todos || [];
  $('todo-count').textContent = todos.length ? todos.filter((t) => !t.done).length + ' 项待完成' : '';
  const list = $('todo-list');
  const shown = todoFilter === '全部' ? todos : todos.filter((t) => t.category === todoFilter);
  if (!shown.length) {
    list.innerHTML = '<li class="empty">还没有内容，加一条吧～</li>';
  } else {
    list.innerHTML = '';
    shown.forEach((t) => {
      const li = document.createElement('li');
      li.className = 'todo-item' + (t.done ? ' done' : '');
      li.innerHTML =
        '<div class="todo-check">' + (t.done ? '✓' : '') + '</div>' +
        '<div class="todo-body"><div class="todo-text"></div><div class="todo-meta"></div></div>' +
        '<span class="todo-cat ' + (t.category === '待做' ? 'do' : '') + '">' + (t.category === '点餐' ? '🍚 点餐' : '✅ 待做') + '</span>' +
        '<button class="del-btn">✕</button>';
      li.querySelector('.todo-text').textContent = t.text;
      li.querySelector('.todo-meta').textContent = (t.by || '') + ' · ' + timeAgo(t.createdAt);
      li.querySelector('.todo-check').onclick = () => shared({ action: 'todo.toggle', id: t.id });
      li.querySelector('.del-btn').onclick = () => shared({ action: 'todo.remove', id: t.id });
      list.appendChild(li);
    });
  }

  const al = $('anniv-list');
  const annivs = snap.anniversaries || [];
  if (!annivs.length) {
    al.innerHTML = '<li class="empty">记下第一个值得纪念的日子 💗</li>';
  } else {
    al.innerHTML = '';
    const today = new Date(); today.setHours(0, 0, 0, 0);
    annivs.forEach((a) => {
      const parts = a.date.split('-').map(Number);
      const target = new Date(parts[0], parts[1] - 1, parts[2]);
      const diff = Math.round((target - today) / 86400000);
      const days = diff > 0 ? '还有 ' + diff + ' 天' : diff === 0 ? '就是今天 🎉' : '已过 ' + (-diff) + ' 天';
      const li = document.createElement('li');
      li.className = 'anniv-item';
      li.innerHTML =
        '<div class="anniv-left"><span class="anniv-ico">💗</span><div><div class="anniv-title"></div><div class="anniv-date">' + a.date + '</div></div></div>' +
        '<span class="anniv-days">' + days + '</span><button class="del-btn">✕</button>';
      li.querySelector('.anniv-title').textContent = a.title;
      li.querySelector('.del-btn').onclick = () => shared({ action: 'anniv.remove', id: a.id });
      al.appendChild(li);
    });
  }
}

function renderMe() {
  if (!snap || !snap.me) return;
  $('me-page-avatar').textContent = snap.me.emoji || '💗';
  $('me-page-name').textContent = snap.me.name || '我';
}

async function shared(payload) {
  try {
    const r = await api('/api/shared', 'POST', authBody(payload));
    applySnap(r);
  } catch (e) { toast(e.message); }
}

/* ---------- Status editor ---------- */
function setupEditor() {
  renderEmojiRow($('ed-mood-row'), MOODS, edMood, (em) => { edMood = em; });
  $('ed-avail-row').innerHTML = '';
  AVAIL.forEach((a) => {
    const b = document.createElement('button');
    b.className = 'pill' + (a.key === edAvail ? ' sel' : '');
    b.textContent = a.label;
    b.onclick = () => {
      $('ed-avail-row').querySelectorAll('.pill').forEach((x) => x.classList.remove('sel'));
      b.classList.add('sel');
      edAvail = a.key;
    };
    $('ed-avail-row').appendChild(b);
  });
  $('ed-activity-chips').innerHTML = '';
  ACTIVITY_CHIPS.forEach((txt) => {
    const b = document.createElement('button');
    b.className = 'chip';
    b.textContent = txt;
    b.onclick = () => { $('ed-activity').value = txt; };
    $('ed-activity-chips').appendChild(b);
  });
  $('ed-battery').oninput = () => { $('ed-battery-val').textContent = $('ed-battery').value + '%'; };
  $('btn-battery-auto').onclick = () => {
    if (navigator.getBattery) {
      navigator.getBattery().then((b) => {
        const v = Math.round(b.level * 100);
        $('ed-battery').value = v;
        $('ed-battery-val').textContent = v + '%';
        toast('已读取当前电量');
      }).catch(() => toast('读取电量失败，手动调一下吧'));
    } else {
      toast('这个浏览器不支持自动读电量，手动调一下吧');
    }
  };
  $('btn-geo').onclick = () => {
    if (!navigator.geolocation) { toast('当前环境不支持定位'); return; }
    $('geo-hint').textContent = '正在获取位置…';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.__geo = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        $('geo-hint').textContent = '✓ 位置已获取，保存后就会计算你们的距离';
        if (!$('ed-location').value.trim()) $('ed-location').value = '实时位置';
        toast('位置获取成功');
      },
      () => { $('geo-hint').textContent = '定位失败，可手动填写位置文字'; },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };
  const sharingSub = $('auto-loc-sub');
  sharingSub.textContent = (isNative() && bgPlugin())
    ? '开启后锁屏、切后台也会定时自动更新'
    : '开启后页面打开时会定时自动更新';
  $('ed-sharing').onchange = () => {
    $('auto-loc-freq').classList.toggle('hidden', !$('ed-sharing').checked);
  };
  const close = () => $('editor-mask').classList.add('hidden');
  ['btn-close-editor'].forEach((id) => $(id).onclick = close);
  $('editor-mask').onclick = (e) => { if (e.target === $('editor-mask')) close(); };
  ['btn-edit-quick', 'btn-strip-edit', 'btn-open-editor'].forEach((id) => $(id).onclick = () => openEditor());
  $('btn-save-state').onclick = async () => {
    const patch = {
      mood: edMood,
      moodText: $('ed-mood-text').value.trim(),
      availability: edAvail,
      activity: $('ed-activity').value.trim(),
      locationText: $('ed-location').value.trim(),
      battery: Number($('ed-battery').value),
      sleepTime: $('ed-sleep').value,
      wakeTime: $('ed-wake').value,
      sharingLocation: $('ed-sharing').checked,
      locIntervalSec: Number($('ed-loc-interval').value),
    };
    if (window.__geo) { patch.lat = window.__geo.lat; patch.lng = window.__geo.lng; }
    try {
      const r = await api('/api/state', 'POST', authBody({ patch }));
      applySnap(r);
      close();
      toast('状态已同步给 TA 💗');
    } catch (e) { toast(e.message); }
  };
}

function openEditor() {
  if (!snap || !snap.me) return;
  const st = snap.me.state || {};
  edMood = st.mood || '😊';
  edAvail = st.availability || 'chat';
  renderEmojiRow($('ed-mood-row'), MOODS, edMood, (em) => { edMood = em; });
  $('ed-avail-row').querySelectorAll('.pill').forEach((b, i) => b.classList.toggle('sel', AVAIL[i].key === edAvail));
  $('ed-mood-text').value = st.moodText || '';
  $('ed-activity').value = st.activity || '';
  $('ed-location').value = st.locationText || '';
  $('ed-battery').value = st.battery != null ? st.battery : 80;
  $('ed-battery-val').textContent = $('ed-battery').value + '%';
  $('ed-sleep').value = st.sleepTime || '';
  $('ed-wake').value = st.wakeTime || '';
  $('ed-sharing').checked = !!st.sharingLocation;
  $('auto-loc-freq').classList.toggle('hidden', !st.sharingLocation);
  if ([30, 60, 120, 300].includes(Number(st.locIntervalSec))) $('ed-loc-interval').value = String(st.locIntervalSec);
  window.__geo = (st.lat != null && st.lng != null) ? { lat: st.lat, lng: st.lng } : null;
  $('geo-hint').textContent = window.__geo ? '✓ 已保存定位，保存状态后会更新距离' : '点「定位」会用 GPS 算出你们之间的距离';
  $('editor-mask').classList.remove('hidden');
}

/* ---------- Wire everything ---------- */
function setupMain() {
  document.querySelectorAll('.tabbar-item').forEach((b) => {
    b.onclick = () => goPage(b.dataset.page);
  });
  const copyCode = async () => {
    if (!snap) return;
    const text = snap.code;
    try {
      await navigator.clipboard.writeText(text);
      toast('配对码 ' + text + ' 已复制，发给 TA 吧');
    } catch (e) {
      prompt('复制这个配对码发给 TA：', text);
    }
  };
  $('code-chip').onclick = copyCode;
  $('btn-share').onclick = async () => {
    if (!snap) return;
    const text = '来和我一起用「' + snap.name + '」吧，配对码：' + snap.code;
    if (navigator.share) {
      try { await navigator.share({ title: '两个人 · 一个频道', text }); return; } catch (e) {}
    }
    copyCode();
  };
  $('btn-share-2').onclick = $('btn-share').onclick;
  $('btn-more').onclick = () => goPage('me');

  $('btn-nudge').onclick = () => {
    shared({ action: 'nudge' });
    toast('戳了一下 TA 👆');
    if (navigator.vibrate) navigator.vibrate(60);
  };
  $('btn-note').onclick = () => { $('note-mask').classList.remove('hidden'); $('note-input').focus(); };
  $('btn-close-note').onclick = () => $('note-mask').classList.add('hidden');
  $('note-mask').onclick = (e) => { if (e.target === $('note-mask')) $('note-mask').classList.add('hidden'); };
  $('btn-send-note').onclick = async () => {
    const text = $('note-input').value.trim();
    if (!text) { toast('写点什么再发吧'); return; }
    await shared({ action: 'note', text });
    $('note-input').value = '';
    $('note-mask').classList.add('hidden');
    toast('话已送到 💌');
  };
  $('btn-nudge-ok').onclick = () => $('nudge-overlay').classList.add('hidden');

  document.querySelectorAll('#todo-tabs .tab').forEach((t) => {
    t.onclick = () => {
      document.querySelectorAll('#todo-tabs .tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      todoFilter = t.dataset.cat;
      renderNest();
    };
  });
  $('btn-todo-add').onclick = async () => {
    const text = $('todo-input').value.trim();
    if (!text) return;
    await shared({ action: 'todo.add', text, category: $('todo-cat').value });
    $('todo-input').value = '';
  };
  $('todo-input').onkeydown = (e) => { if (e.key === 'Enter') $('btn-todo-add').click(); };
  $('btn-anniv-add').onclick = async () => {
    const title = $('anniv-title').value.trim();
    const date = $('anniv-date').value;
    if (!title || !date) { toast('填好名称和日期哦'); return; }
    await shared({ action: 'anniv.add', title, date });
    $('anniv-title').value = '';
    $('anniv-date').value = '';
  };

  $('btn-rename').onclick = () => {
    $('rename-input').value = snap ? snap.name : '';
    $('rename-mask').classList.remove('hidden');
  };
  $('btn-close-rename').onclick = () => $('rename-mask').classList.add('hidden');
  $('btn-save-rename').onclick = async () => {
    const name = $('rename-input').value.trim();
    if (!name) return;
    await shared({ action: 'room.rename', name });
    $('rename-mask').classList.add('hidden');
    toast('改好啦');
  };
  $('demo-slot-a').onclick = () => switchSlot('A');
  $('demo-slot-b').onclick = () => switchSlot('B');
  $('btn-leave').onclick = () => {
    if (!confirm('退出后需要重新配对，确定吗？')) return;
    clearCred();
    AutoLoc.stop();
    AutoLoc.key = null;
    closeSSE();
    snap = null;
    snapBySlot = { A: null, B: null };
    activeSlot = 'A';
    lastNudgeBySlot = { A: null, B: null };
    $('demo-bar').classList.add('hidden');
    showView('onboard');
  };
}

async function init() {
  setupOnboard();
  setupEditor();
  setupMain();
  if (cred) {
    if (cred.demo) {
      try {
        await api('/api/room?code=' + encodeURIComponent(cred.code) + '&token=' + encodeURIComponent(cred.tokens.A));
        activeSlot = 'A';
        enterMain(null);
      } catch (e) {
        try {
          const r = await api('/api/demo', 'POST');
          saveCred({ code: r.code, tokens: r.tokens, slot: 'A', demo: true });
          activeSlot = 'A';
          lastNudgeBySlot = { A: null, B: null };
          snapBySlot = { A: r.snapshotA, B: r.snapshotB };
          enterMain(r.snapshotA);
          return;
        } catch (e2) { clearCred(); }
      }
      return;
    }
    try {
      const s = await api('/api/room?code=' + encodeURIComponent(cred.code) + '&token=' + encodeURIComponent(cred.token));
      enterMain(s);
      return;
    } catch (e) {
      clearCred();
    }
  }
  showView('onboard');
}
init();
