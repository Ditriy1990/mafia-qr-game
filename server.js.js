const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (req, res) => res.status(200).send('ok'));

// Хранилище комнат в памяти
const rooms = new Map();

function generateRoomId() {
  return crypto.randomBytes(3).toString('hex').toUpperCase(); // 6-значный код комнаты
}

// Логика подсчёта голосов (женщины имеют 2 голоса)
function tallyVotes(votes, players) {
  const counts = {};
  for (const [voterId, targetId] of Object.entries(votes)) {
    const voter = players.find(p => p.id === voterId);
    if (!voter) continue;
    const weight = voter.gender === 'female' ? 2 : 1;
    counts[targetId] = (counts[targetId] || 0) + weight;
  }
  let maxTarget = null, maxWeight = -1;
  for (const [targetId, weight] of Object.entries(counts)) {
    if (weight > maxWeight) { maxWeight = weight; maxTarget = targetId; }
  }
  return maxTarget;
}

io.on('connection', (socket) => {
  // Создание комнаты
  socket.on('create_room', ({ nickname, gender }, cb) => {
    const roomId = generateRoomId();
    const room = {
      id: roomId,
      hostId: socket.id,
      players: [{
        id: socket.id, nickname, gender: gender || 'male',
        role: null, alive: true, isHost: true
      }],
      state: 'lobby',
      roleConfig: { mafia: 1, citizen: 3, detective: 1, doctor: 1 },
      votes: {}
    };
    rooms.set(roomId, room);
    socket.join(roomId);
    cb({ ok: true, roomId, room });
  });

  // Вход в комнату (сканирование QR-кода)
  socket.on('join_room', ({ roomId, nickname, gender }, cb) => {
    const room = rooms.get(roomId);
    if (!room) return cb({ ok: false, error: 'Комната не найдена' });
    if (room.state !== 'lobby') return cb({ ok: false, error: 'Игра уже началась' });
    room.players.push({
      id: socket.id, nickname, gender: gender || 'male',
      role: null, alive: true, isHost: false
    });
    socket.join(roomId);
    io.to(roomId).emit('room_updated', room);
    cb({ ok: true, room });
  });

  // Ведущий изменяет конфигурацию ролей
  socket.on('update_role_config', ({ roomId, roleConfig }, cb) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id) return cb({ ok: false });
    room.roleConfig = roleConfig;
    io.to(roomId).emit('room_updated', room);
    cb({ ok: true });
  });

  // Начало игры: случайная раздача ролей
  socket.on('start_game', ({ roomId }, cb) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id) return cb({ ok: false });
    const rolePool = [];
    for (const [role, count] of Object.entries(room.roleConfig)) {
      for (let i = 0; i < count; i++) rolePool.push(role);
    }
    if (rolePool.length !== room.players.length) {
      return cb({ ok: false, error: `Количество ролей (${rolePool.length}) не совпадает с числом игроков (${room.players.length})` });
    }
    // Перемешивание Fisher-Yates
    for (let i = rolePool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rolePool[i], rolePool[j]] = [rolePool[j], rolePool[i]];
    }
    room.players.forEach((p, i) => { p.role = rolePool[i]; });
    room.state = 'playing';
    room.phase = 'day';
    room.votes = {};
    // Каждому игроку отправляется только его роль
    room.players.forEach(p => {
      io.to(p.id).emit('game_started', { role: p.role, players: room.players.map(x => ({ id: x.id, nickname: x.nickname, gender: x.gender, alive: x.alive })) });
    });
    cb({ ok: true });
  });

  // Голосование
  socket.on('vote', ({ roomId, targetId }, cb) => {
    const room = rooms.get(roomId);
    if (!room || room.state !== 'playing') return cb({ ok: false });
    const voter = room.players.find(p => p.id === socket.id);
    if (!voter || !voter.alive) return cb({ ok: false });
    room.votes[socket.id] = targetId;
    io.to(roomId).emit('votes_updated', { votes: room.votes });
    cb({ ok: true });
  });

  // Ведущий объявляет результат голосования
  socket.on('resolve_vote', ({ roomId }, cb) => {
    const room = rooms.get(roomId);
    if (!room || room.hostId !== socket.id) return cb({ ok: false });
    const eliminatedId = tallyVotes(room.votes, room.players);
    if (eliminatedId) {
      const p = room.players.find(x => x.id === eliminatedId);
      if (p) p.alive = false;
    }
    room.votes = {};
    io.to(roomId).emit('vote_resolved', { eliminatedId, players: room.players });
    cb({ ok: true, eliminatedId });
  });

  socket.on('disconnect', () => {
    for (const [roomId, room] of rooms.entries()) {
      const idx = room.players.findIndex(p => p.id === socket.id);
      if (idx !== -1) {
        room.players.splice(idx, 1);
        if (room.players.length === 0) rooms.delete(roomId);
        else io.to(roomId).emit('room_updated', room);
      }
    }
  });
});

const port = process.env.PORT || 3000;
server.listen(port, '0.0.0.0', () => {
  console.log(`Mafia server running on port ${port}`);
});