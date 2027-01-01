// Máy chủ game nhiều người chơi.
// Người vào trước là bên A (phải vạch), người vào sau là bên B (trái vạch).
// Máy chủ: giữ máu, sinh cục cứt cho cả hai khu vực, và chuyển mọi hành động cho người kia.

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const ROOM = 'main';
const MAX_PLAYERS = 2;
const GAME_VERSION = 4;               // phải trùng với GAME_VERSION trong game.html
const MAP_COUNT = 6;                  // số map trong game.html (máy chủ chọn map ngẫu nhiên mỗi trận online)
const DAMAGE = [10, 15, 18, 28];      // cục nhỏ, vừa, to, bóng nước tiếp tế
const MAX_TYPE = 3;                   // loại vật phẩm lớn nhất (0..3)
const TYPE_WEIGHTS = [50, 30, 20];
const SPAWN_INTERVAL = 3000;
const SUPPLY_INTERVAL = 15000;        // map Bể bơi: 15 giây thả 1 bóng nước tiếp tế
const POOL_MAP = 3;                   // vị trí map Bể bơi trong danh sách MAPS của game.html
const FORCE_MAP = process.env.FORCE_MAP !== undefined ? parseInt(process.env.FORCE_MAP, 10) : -1; // dùng khi test

const app = express();
// Không cho trình duyệt lưu đệm: tránh việc máy chơi vẫn chạy bản game.html cũ
app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.use(express.static(__dirname));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'game.html')));
app.get('/test', (req, res) => res.sendFile(path.join(__dirname, 'online-test.html')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

let hp = { A: 200, B: 200 };
const sideOf = new Map();   // socket.id -> 'A' | 'B'
const names = { A: 'Người chơi', B: 'Người chơi' };   // tên hiển thị từng bên
let spawnTimer = null;
let supplyTimer = null;
let poopSeq = 0;
let currentMap = 0;                    // map của trận online hiện tại

// Chỉ nhận số hợp lệ trong khoảng cho phép
function num(v, min, max) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
}
function vec3(a) {
  return Array.isArray(a) && a.length === 3 ? a.map((v) => num(v, -100, 100)) : [0, 0, 0];
}
function rand(a, b) { return a + Math.random() * (b - a); }
function pickType() {
  const total = TYPE_WEIGHTS.reduce((s, w) => s + w, 0);
  let r = Math.random() * total;
  for (let i = 0; i < TYPE_WEIGHTS.length; i++) {
    r -= TYPE_WEIGHTS[i];
    if (r < 0) return i;
  }
  return 0;
}
function randParams() {
  return {
    turns: rand(1.8, 3.0), baseR: rand(0.36, 0.48), height: rand(0.6, 1.0),
    tubeR: rand(0.16, 0.24), lean: rand(0.02, 0.06), squash: rand(0.8, 1.0),
    bulge: rand(0.04, 0.12), seed: Math.random() * 100,
  };
}

// Mỗi lần sinh: một cục ở khu vực A và một cục ở khu vực B, gửi cho cả hai máy
function spawnBoth() {
  const zones = [[0.5, 8], [-8, -0.5]];
  for (const [xMin, xMax] of zones) {
    io.to(ROOM).emit('spawn', {
      id: 'p' + (++poopSeq),
      typeIndex: pickType(),
      params: randParams(),
      x: rand(xMin, xMax),
      z: rand(-8, 8),
      rot: Math.random() * Math.PI * 2,
    });
  }
}

// Map Bể bơi: thả 1 bóng nước tiếp tế (loại 3) gần giữa sân, lệch sang một bên ngẫu nhiên
function spawnSupply() {
  const side = Math.random() < 0.5 ? 1 : -1;
  io.to(ROOM).emit('spawn', {
    id: 'p' + (++poopSeq),
    typeIndex: 3,
    params: randParams(),
    x: side * rand(0.8, 3.0),
    z: rand(-3, 3),
    rot: Math.random() * Math.PI * 2,
  });
}

// Chỉ sinh cục cứt khi đủ hai người; map Bể bơi thì thêm lịch thả bóng nước
function updateSpawnTimer() {
  if (sideOf.size === 2 && !spawnTimer) {
    spawnTimer = setInterval(spawnBoth, SPAWN_INTERVAL);
    spawnBoth();
  } else if (sideOf.size < 2 && spawnTimer) {
    clearInterval(spawnTimer);
    spawnTimer = null;
  }
  const wantSupply = sideOf.size === 2 && currentMap === POOL_MAP;
  if (wantSupply && !supplyTimer) {
    supplyTimer = setInterval(spawnSupply, SUPPLY_INTERVAL);
  } else if (!wantSupply && supplyTimer) {
    clearInterval(supplyTimer);
    supplyTimer = null;
  }
}

io.on('connection', (socket) => {
  if (sideOf.size >= MAX_PLAYERS) {
    socket.emit('full');
    socket.disconnect(true);
    return;
  }

  const used = [...sideOf.values()];
  const side = used.includes('A') ? 'B' : 'A';
  socket.join(ROOM);
  sideOf.set(socket.id, side);
  const rawName = socket.handshake && socket.handshake.auth && socket.handshake.auth.name;
  names[side] = String(rawName || '').replace(/[<>]/g, '').trim().slice(0, 14) || 'Người chơi';

  if (sideOf.size === 2) {
    hp = { A: 200, B: 200 };
    currentMap = FORCE_MAP >= 0 && FORCE_MAP < MAP_COUNT
      ? FORCE_MAP
      : Math.floor(Math.random() * MAP_COUNT);   // mỗi trận đủ 2 người bốc map ngẫu nhiên
  }

  const otherSide = side === 'A' ? 'B' : 'A';
  socket.emit('welcome', {
    id: socket.id, side, gameVersion: GAME_VERSION,
    name: names[side], opponent: sideOf.size === 2 ? names[otherSide] : '',
  });
  socket.to(ROOM).emit('peerJoined', { id: socket.id, side });
  io.to(ROOM).emit('roomStatus', { count: sideOf.size, map: sideOf.size === 2 ? currentMap : -1, names });
  io.to(ROOM).emit('hp', hp);
  updateSpawnTimer();

  // Vị trí, hướng nhìn, độ cao (khi nhảy), mức gồng lực ném (để đối thủ thấy tay kéo ra sau)
  socket.on('state', (d) => {
    if (!d || typeof d !== 'object') return;
    socket.to(ROOM).emit('peerState', {
      x: num(d.x, -10, 10),
      y: num(d.y, -1, 10),
      z: num(d.z, -10, 10),
      yaw: num(d.yaw, -1000, 1000),
      moving: d.moving === true,
      charge: num(d.charge, 0, 1),
    });
  });

  // Cầm / bỏ / dọn cục cứt
  socket.on('pick', (d) => {
    if (!d) return;
    socket.to(ROOM).emit('enemyPick', { id: String(d.id || '').slice(0, 40) });
  });
  socket.on('drop', (d) => {
    if (!d) return;
    socket.to(ROOM).emit('enemyDrop', {
      id: String(d.id || '').slice(0, 40),
      x: num(d.x, -10, 10),
      z: num(d.z, -10, 10),
    });
  });
  socket.on('scoop', (d) => {
    if (!d) return;
    socket.to(ROOM).emit('enemyScoop', { id: String(d.id || '').slice(0, 40) });
  });

  // Ném cục cứt: gửi id, hình dạng, vị trí và vận tốc cho người kia
  socket.on('throw', (d) => {
    if (!d || typeof d !== 'object' || !d.params) return;
    const p = {};
    for (const k of ['turns', 'baseR', 'height', 'tubeR', 'lean', 'squash', 'bulge', 'seed']) {
      p[k] = num(d.params[k], -1000, 1000);
    }
    socket.to(ROOM).emit('peerThrow', {
      id: String(d.id || '').slice(0, 40),
      typeIndex: Math.floor(num(d.typeIndex, 0, MAX_TYPE)),
      params: p,
      start: vec3(d.start),
      vel: vec3(d.vel),
    });
  });

  // Người bị trúng tự báo (bên đó biết chính xác vị trí của mình nên không bị trượt)
  // Máy chủ tự suy ra người ném là bên còn lại. Trúng đầu (crit) thì sát thương x1.5.
  socket.on('tookHit', (d) => {
    const victim = sideOf.get(socket.id);
    if (!victim || !d || typeof d !== 'object') return;
    const attacker = victim === 'A' ? 'B' : 'A';
    const typeIndex = Math.floor(num(d.typeIndex, 0, MAX_TYPE));
    const crit = d.crit === true;
    const damage = Math.round(DAMAGE[typeIndex] * (crit ? 1.5 : 1));
    hp[victim] = Math.max(0, hp[victim] - damage);
    io.to(ROOM).emit('hitFx', {
      victim,
      attacker,
      id: String(d.id || '').slice(0, 40),
      typeIndex,
      crit,
      damage,
      pos: vec3(d.pos),
    });
    io.to(ROOM).emit('hp', hp);
  });

  // Cục cứt trúng người (bản game cũ báo theo hướng người ném — giữ lại cho tương thích)
  socket.on('hit', (d) => {
    const attacker = sideOf.get(socket.id);
    if (!attacker || !d || typeof d !== 'object') return;
    const victim = attacker === 'A' ? 'B' : 'A';
    const typeIndex = Math.floor(num(d.typeIndex, 0, MAX_TYPE));
    const damage = DAMAGE[typeIndex];
    hp[victim] = Math.max(0, hp[victim] - damage);
    io.to(ROOM).emit('hitFx', {
      victim,
      attacker,
      id: String(d.id || '').slice(0, 40),
      typeIndex,
      crit: false,
      damage,
      pos: vec3(d.pos),
    });
    io.to(ROOM).emit('hp', hp);
  });

  socket.on('disconnect', () => {
    const goneSide = sideOf.get(socket.id);
    sideOf.delete(socket.id);
    if (goneSide) names[goneSide] = 'Người chơi';
    io.to(ROOM).emit('peerLeft', { id: socket.id });
    io.to(ROOM).emit('roomStatus', { count: sideOf.size, names });
    updateSpawnTimer();
  });
});

// Báo ngay khi chạy: file game.html cùng thư mục có đúng bản mới không
function checkGameFile() {
  try {
    const src = fs.readFileSync(path.join(__dirname, 'game.html'), 'utf8');
    if (src.includes(`GAME_VERSION = ${GAME_VERSION}`)) {
      console.log(`game.html: đúng bản mới (v${GAME_VERSION})`);
    } else {
      console.log('⚠ game.html trong thư mục này là BẢN CŨ. Hãy chép file game.html mới vào đây rồi chạy lại máy chủ.');
    }
  } catch (e) {
    console.log('⚠ Không tìm thấy game.html trong thư mục máy chủ.');
  }
}

server.listen(PORT, () => {
  console.log(`Máy chủ đang chạy tại http://localhost:${PORT}`);
  checkGameFile();
});
