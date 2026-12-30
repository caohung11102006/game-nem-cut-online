// Máy chủ game nhiều người chơi.
// Người vào trước là bên A (bên phải vạch), người vào sau là bên B (bên trái).
// Máy chủ giữ máu của hai bên và chuyển tin ném, trúng người cho người kia.

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const ROOM = 'main';
const MAX_PLAYERS = 2;
const DAMAGE = [10, 15, 18]; // cục nhỏ nhất, vừa, to nhất

const app = express();
app.use(express.static(__dirname));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'game.html')));
app.get('/test', (req, res) => res.sendFile(path.join(__dirname, 'online-test.html')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

let hp = { A: 200, B: 200 };
const sideOf = new Map(); // socket.id -> 'A' | 'B'

// Chỉ nhận số hợp lệ trong khoảng cho phép
function num(v, min, max) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
}
function vec3(a) {
  return Array.isArray(a) && a.length === 3 ? a.map((v) => num(v, -100, 100)) : [0, 0, 0];
}

io.on('connection', (socket) => {
  const roomSize = io.sockets.adapter.rooms.get(ROOM)?.size || 0;
  if (roomSize >= MAX_PLAYERS) {
    socket.emit('full');
    socket.disconnect(true);
    return;
  }

  const used = [...sideOf.values()];
  const side = used.includes('A') ? 'B' : 'A';
  socket.join(ROOM);
  sideOf.set(socket.id, side);

  // Khi đủ hai người thì bắt đầu với máu đầy
  if (io.sockets.adapter.rooms.get(ROOM).size === 2) hp = { A: 200, B: 200 };

  socket.emit('welcome', { id: socket.id, side, peer: roomSize === 1 });
  io.to(ROOM).emit('roomStatus', { count: sideOf.size });
  socket.to(ROOM).emit('peerJoined', { id: socket.id, side });
  io.to(ROOM).emit('hp', hp);

  // Vị trí và hướng nhìn
  socket.on('state', (d) => {
    if (!d || typeof d !== 'object') return;
    socket.to(ROOM).emit('peerState', {
      x: num(d.x, -10, 10),
      z: num(d.z, -10, 10),
      yaw: num(d.yaw, -1000, 1000),
      moving: d.moving === true,
    });
  });

  // Ném cục cứt: chuyển hình dạng, vị trí và vận tốc cho người kia
  socket.on('throw', (d) => {
    if (!d || typeof d !== 'object' || !d.params) return;
    const p = {};
    for (const k of ['turns', 'baseR', 'height', 'tubeR', 'lean', 'squash', 'bulge', 'seed']) {
      p[k] = num(d.params[k], -1000, 1000);
    }
    socket.to(ROOM).emit('peerThrow', {
      id: String(d.id || '').slice(0, 80),
      typeIndex: Math.floor(num(d.typeIndex, 0, 2)),
      params: p,
      start: vec3(d.start),
      vel: vec3(d.vel),
    });
  });

  // Cục cứt trúng người: máy chủ trừ máu người bị trúng
  socket.on('hit', (d) => {
    const attacker = sideOf.get(socket.id);
    if (!attacker || !d || typeof d !== 'object') return;
    const victim = attacker === 'A' ? 'B' : 'A';
    const typeIndex = Math.floor(num(d.typeIndex, 0, 2));
    hp[victim] = Math.max(0, hp[victim] - DAMAGE[typeIndex]);
    io.to(ROOM).emit('hitFx', {
      victim,
      id: String(d.id || '').slice(0, 80),
      typeIndex,
      pos: vec3(d.pos),
    });
    io.to(ROOM).emit('hp', hp);
  });

  socket.on('disconnect', () => {
    sideOf.delete(socket.id);
    io.to(ROOM).emit('peerLeft', { id: socket.id });
    io.to(ROOM).emit('roomStatus', { count: sideOf.size });
  });
});

server.listen(PORT, () => {
  console.log(`Máy chủ đang chạy tại http://localhost:${PORT}`);
});
