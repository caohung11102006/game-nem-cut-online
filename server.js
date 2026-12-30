// Máy chủ game nhiều người chơi: ghép 2 người vào cùng một phòng.
// Người vào đầu tiên ở khu vực A (bên phải vạch), người thứ hai ở khu vực B (bên trái).

const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const ROOM = 'main';        // tên phòng (sau này có thể tạo nhiều phòng)
const MAX_PLAYERS = 2;

const app = express();
app.use(express.static(__dirname));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'game.html')));
app.get('/test', (req, res) => res.sendFile(path.join(__dirname, 'online-test.html')));

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// Chỉ nhận số hợp lệ và nằm trong khoảng cho phép, tránh dữ liệu lạ từ client
function num(v, min, max) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : 0;
}

io.on('connection', (socket) => {
  const count = io.sockets.adapter.rooms.get(ROOM)?.size || 0;
  if (count >= MAX_PLAYERS) {
    socket.emit('full');
    socket.disconnect(true);
    return;
  }

  socket.join(ROOM);
  const side = count === 0 ? 'A' : 'B';
  socket.emit('welcome', { id: socket.id, side });
  socket.to(ROOM).emit('peerJoined', { id: socket.id, side });

  // Vị trí và hướng nhìn của người chơi, chuyển cho người còn lại
  socket.on('state', (d) => {
    if (!d || typeof d !== 'object') return;
    socket.to(ROOM).emit('peerState', {
      id: socket.id,
      x: num(d.x, -10, 10),
      z: num(d.z, -10, 10),
      yaw: num(d.yaw, -100, 100),
      moving: d.moving === true,
    });
  });

  socket.on('disconnect', () => {
    io.to(ROOM).emit('peerLeft', { id: socket.id });
  });
});

server.listen(PORT, () => {
  console.log(`Máy chủ đang chạy tại http://localhost:${PORT}`);
});
