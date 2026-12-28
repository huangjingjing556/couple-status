'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'rooms.json');

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

let store = { rooms: {} };
try {
  if (fs.existsSync(DATA_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (parsed && parsed.rooms) store = parsed;
  }
} catch (e) {
  console.error('Failed to load data file, starting fresh:', e.message);
}

let saveTimer = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
      fs.renameSync(tmp, DATA_FILE);
    } catch (e) {
      console.error('Persist error:', e.message);
    }
  }, 120);
}

// code -> Set<{ res, slot }>
const sseClients = new Map();

function uid() {
  return crypto.randomBytes(6).toString('hex');
}

function token() {
  return crypto.randomBytes(18).toString('hex');
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  let code;
  do {
    code = Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
  } while (store.rooms[code]);
  return code;
}

function defaultState() {
  return {
    mood: '😊',
    moodText: '今天还不错',
    availability: 'chat',
    activity: '',
    locationText: '',
    lat: null,
    lng: null,
    battery: null,
    sleepTime: '',
    wakeTime: '',
    sharingLocation: false,
    locIntervalSec: 60,
    locationUpdatedAt: null,
    updatedAt: Date.now(),
  };
}

function buildDemoRoom(code) {
  const now = Date.now();
  return {
    code,
    name: '大王和小六子',
    createdAt: now,
    demo: true,
    members: {
      A: {
        token: token(), name: '大王', emoji: '👑',
        state: {
          mood: '🥰', moodText: '刚忙完，有点想你', availability: 'chat',
          activity: '在阳台发呆', locationText: '公司', lat: 39.9042, lng: 116.4074,
          battery: 68, sleepTime: '23:30', wakeTime: '07:30',
          sharingLocation: true, locIntervalSec: 60, locationUpdatedAt: now, updatedAt: now,
        },
      },
      B: {
        token: token(), name: '小六子', emoji: '🐣',
        state: {
          mood: '😋', moodText: '在纠结晚上吃什么', availability: 'quiet',
          activity: '窝在沙发上刷剧', locationText: '在家', lat: 39.9142, lng: 116.4174,
          battery: 42, sleepTime: '00:00', wakeTime: '08:00',
          sharingLocation: true, locIntervalSec: 60, locationUpdatedAt: now, updatedAt: now,
        },
      },
    },
    nudge: null,
    note: { from: 'B', fromName: '小六子', text: '晚上要不要一起点个番茄牛腩呀～', at: now },
    todos: [
      { id: uid(), text: '番茄牛腩 + 两份米饭', category: '点餐', done: false, by: '小六子', createdAt: now },
      { id: uid(), text: '少糖去冰的奶茶', category: '点餐', done: false, by: '大王', createdAt: now },
      { id: uid(), text: '周末一起看电影', category: '待做', done: false, by: '大王', createdAt: now },
      { id: uid(), text: '给家里打个电话', category: '待做', done: true, by: '小六子', createdAt: now },
    ],
    anniversaries: [
      { id: uid(), title: '在一起纪念日', date: '2024-05-20', by: '大王', createdAt: now },
      { id: uid(), title: '第一次一起旅行', date: '2024-10-01', by: '小六子', createdAt: now },
    ],
  };
}

function onlineMap(room) {
  const set = sseClients.get(room.code);
  const result = { A: false, B: false };
  if (set) {
    for (const c of set) {
      if (c.slot === 'A' || c.slot === 'B') result[c.slot] = true;
    }
  }
  return result;
}

function haversineKm(a, b) {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return null;
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(s)) * 10) / 10;
}

function publicMember(member, slot) {
  if (!member) return null;
  return {
    slot,
    name: member.name,
    emoji: member.emoji,
    state: member.state,
  };
}

function snapshot(room, viewerSlot) {
  const otherSlot = viewerSlot === 'A' ? 'B' : 'A';
  const me = publicMember(room.members[viewerSlot], viewerSlot);
  const other = publicMember(room.members[otherSlot], otherSlot);
  const online = onlineMap(room);
  const distanceKm = me && other
    ? haversineKm(me.state, other.state)
    : null;
  return {
    code: room.code,
    name: room.name,
    viewerSlot,
    me,
    other,
    online,
    distanceKm,
    nudge: room.nudge || null,
    note: room.note || null,
    todos: room.todos || [],
    anniversaries: room.anniversaries || [],
    serverTime: Date.now(),
  };
}

function broadcast(room) {
  const clients = sseClients.get(room.code);
  if (!clients || clients.size === 0) return;
  const payloads = new Map();
  for (const c of clients) {
    if (!payloads.has(c.slot)) payloads.set(c.slot, JSON.stringify(snapshot(room, c.slot)));
    try {
      c.res.write('data: ' + payloads.get(c.slot) + '\n\n');
    } catch (e) {
      clients.delete(c);
    }
  }
  persist();
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 256 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function authRoom(body, query) {
  const code = String((body && body.code) || (query && query.get('code')) || '').toUpperCase().trim();
  const t = String((body && body.token) || (query && query.get('token')) || '');
  const room = store.rooms[code];
  if (!room) return null;
  for (const slot of ['A', 'B']) {
    if (room.members[slot] && room.members[slot].token === t && t) return { room, slot };
  }
  return null;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  let full;
  try {
    full = path.normalize(path.join(PUBLIC_DIR, decodeURIComponent(rel)));
  } catch (e) {
    res.writeHead(400); res.end('Bad request'); return;
  }
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(full, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(content);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  const query = url.searchParams;
  let body = {};
  if (req.method === 'POST') {
    try {
      body = await readBody(req);
    } catch (e) {
      return sendJson(res, 400, { error: e.message });
    }
  }

  // Reset & enter a ready-made two-person demo room
  if (pathname === '/api/demo' && req.method === 'POST') {
    const code = 'DEMO01';
    const old = sseClients.get(code);
    if (old) {
      for (const c of old) { try { c.res.end(); } catch (e) {} }
      sseClients.delete(code);
    }
    const room = buildDemoRoom(code);
    store.rooms[code] = room;
    persist();
    return sendJson(res, 200, {
      code,
      tokens: { A: room.members.A.token, B: room.members.B.token },
      snapshotA: snapshot(room, 'A'),
      snapshotB: snapshot(room, 'B'),
    });
  }

  // Create a new couple space (creator is slot A)
  if (pathname === '/api/create' && req.method === 'POST') {
    const code = newCode();
    const tok = token();
    const name = String(body.name || '').trim().slice(0, 24) || '我';
    const emoji = String(body.emoji || '').trim().slice(0, 8) || '💗';
    const room = {
      code,
      name: String(body.roomName || '我们的小窝').trim().slice(0, 30) || '我们的小窝',
      createdAt: Date.now(),
      members: {
        A: { token: tok, name, emoji, state: defaultState() },
        B: null,
      },
      nudge: null,
      note: null,
      todos: [],
      anniversaries: [],
    };
    store.rooms[code] = room;
    persist();
    return sendJson(res, 200, { code, token: tok, slot: 'A', snapshot: snapshot(room, 'A') });
  }

  // Join an existing space (slot B)
  if (pathname === '/api/join' && req.method === 'POST') {
    const code = String(body.code || '').toUpperCase().trim();
    const room = store.rooms[code];
    if (!room) return sendJson(res, 404, { error: '没有找到这个配对码，检查一下再试～' });
    if (room.members.B) return sendJson(res, 409, { error: '这个空间已经有两个人啦' });
    const tok = token();
    const name = String(body.name || '').trim().slice(0, 24) || 'TA';
    const emoji = String(body.emoji || '').trim().slice(0, 8) || '🐣';
    room.members.B = { token: tok, name, emoji, state: defaultState() };
    broadcast(room);
    return sendJson(res, 200, { code, token: tok, slot: 'B', snapshot: snapshot(room, 'B') });
  }

  // Reconnect with saved credentials, or check a code before joining
  if (pathname === '/api/room' && req.method === 'GET') {
    const auth = authRoom(null, query);
    if (!auth) return sendJson(res, 401, { error: '身份已失效，请重新配对' });
    return sendJson(res, 200, snapshot(auth.room, auth.slot));
  }

  if (pathname === '/api/check' && req.method === 'GET') {
    const code = String(query.get('code') || '').toUpperCase().trim();
    const room = store.rooms[code];
    if (!room) return sendJson(res, 404, { error: '没有找到这个配对码' });
    return sendJson(res, 200, {
      code,
      name: room.name,
      filled: { A: !!room.members.A, B: !!room.members.B },
      aName: room.members.A ? room.members.A.name : null,
    });
  }

  // Live SSE stream
  if (pathname === '/api/events' && req.method === 'GET') {
    const auth = authRoom(null, query);
    if (!auth) return sendJson(res, 401, { error: '身份已失效' });
    const { room, slot } = auth;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('data: ' + JSON.stringify(snapshot(room, slot)) + '\n\n');
    if (!sseClients.has(room.code)) sseClients.set(room.code, new Set());
    const client = { res, slot };
    sseClients.get(room.code).add(client);
    broadcast(room); // update online status for the other side
    const keepAlive = setInterval(() => {
      try { res.write(': keepalive\n\n'); } catch (e) { clearInterval(keepAlive); }
    }, 20000);
    req.on('close', () => {
      clearInterval(keepAlive);
      const set = sseClients.get(room.code);
      if (set) {
        set.delete(client);
        if (set.size === 0) sseClients.delete(room.code);
        broadcast(room);
      }
    });
    return;
  }

  // Update my own state
  if (pathname === '/api/state' && req.method === 'POST') {
    const auth = authRoom(body, null);
    if (!auth) return sendJson(res, 401, { error: '身份已失效' });
    const { room, slot } = auth;
    const st = room.members[slot].state;
    const fields = ['mood', 'moodText', 'availability', 'activity', 'locationText', 'lat', 'lng', 'battery', 'sleepTime', 'wakeTime'];
    const p = body.patch || {};
    for (const f of fields) {
      if (Object.prototype.hasOwnProperty.call(p, f)) {
        if (['lat', 'lng', 'battery'].includes(f)) {
          st[f] = (p[f] === null || p[f] === '' || p[f] === undefined) ? null : Number(p[f]);
        } else {
          st[f] = String(p[f] == null ? '' : p[f]).slice(0, 120);
        }
      }
    }
    if (Object.prototype.hasOwnProperty.call(p, 'sharingLocation')) st.sharingLocation = !!p.sharingLocation;
    if (Object.prototype.hasOwnProperty.call(p, 'locIntervalSec')) {
      const sec = Number(p.locIntervalSec);
      st.locIntervalSec = [30, 60, 120, 300].includes(sec) ? sec : 60;
    }
    st.updatedAt = Date.now();
    broadcast(room);
    return sendJson(res, 200, snapshot(room, slot));
  }

  // Lightweight periodic location report from the native background service
  if (pathname === '/api/location' && req.method === 'POST') {
    const auth = authRoom(body, null);
    if (!auth) return sendJson(res, 401, { error: '身份已失效' });
    const { room, slot } = auth;
    const st = room.members[slot].state;
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return sendJson(res, 400, { error: 'Invalid coordinates' });
    }
    st.lat = Math.round(lat * 1e6) / 1e6;
    st.lng = Math.round(lng * 1e6) / 1e6;
    if (body.locationText) st.locationText = String(body.locationText).slice(0, 40);
    st.sharingLocation = true;
    st.locationUpdatedAt = Date.now();
    broadcast(room);
    return sendJson(res, 200, { ok: true, at: st.locationUpdatedAt });
  }

  // Shared space mutations
  if (pathname === '/api/shared' && req.method === 'POST') {
    const auth = authRoom(body, null);
    if (!auth) return sendJson(res, 401, { error: '身份已失效' });
    const { room, slot } = auth;
    const action = body.action;
    const name = room.members[slot].name;

    if (action === 'nudge') {
      room.nudge = { from: slot, fromName: name, at: Date.now(), id: uid() };
    } else if (action === 'note') {
      const text = String(body.text || '').trim().slice(0, 200);
      room.note = text ? { from: slot, fromName: name, text, at: Date.now() } : null;
    } else if (action === 'todo.add') {
      const text = String(body.text || '').trim().slice(0, 100);
      const category = body.category === '点餐' ? '点餐' : '待做';
      if (text) room.todos.unshift({ id: uid(), text, category, done: false, by: name, createdAt: Date.now() });
    } else if (action === 'todo.toggle') {
      const t = (room.todos || []).find((x) => x.id === body.id);
      if (t) t.done = !t.done;
    } else if (action === 'todo.remove') {
      room.todos = (room.todos || []).filter((x) => x.id !== body.id);
    } else if (action === 'anniv.add') {
      const title = String(body.title || '').trim().slice(0, 40);
      const date = String(body.date || '').trim().slice(0, 10);
      if (title && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        room.anniversaries.push({ id: uid(), title, date, by: name, createdAt: Date.now() });
        room.anniversaries.sort((a, b) => a.date.localeCompare(b.date));
      }
    } else if (action === 'anniv.remove') {
      room.anniversaries = (room.anniversaries || []).filter((x) => x.id !== body.id);
    } else if (action === 'room.rename') {
      const rn = String(body.name || '').trim().slice(0, 30);
      if (rn) room.name = rn;
    } else {
      return sendJson(res, 400, { error: 'Unknown action' });
    }
    broadcast(room);
    return sendJson(res, 200, snapshot(room, slot));
  }

  return sendJson(res, 404, { error: 'Not found' });
}

const os = require('os');

function handler(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('API error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'Server error' });
    });
  } else {
    serveStatic(req, res, url.pathname);
  }
}

function lanAddresses() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const a of nets[name] || []) {
      if (a.family === 'IPv4' && !a.internal && !/^169\.254\.|^192\.168\.56\.|^192\.168\.199\./.test(a.address)) {
        out.push(a.address);
      }
    }
  }
  return out;
}

// Local preview: bind localhost + detected LAN IP(s) so phones on the same
// Wi-Fi can connect, avoiding a catch-all bind. Cloud deploy (PORT injected by
// the platform): bind 0.0.0.0 so the reverse proxy can reach the service.
const listenHosts = process.env.HOST
  ? [process.env.HOST]
  : (process.env.PORT ? ['0.0.0.0'] : ['127.0.0.1', ...lanAddresses()]);
for (const h of listenHosts) {
  http.createServer(handler).listen(PORT, h, () => {
    console.log(`Couple status app running at http://${h}:${PORT}`);
  });
}
