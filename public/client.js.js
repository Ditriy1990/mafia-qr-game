const socket = io();
let currentRoomId = null;
let isHost = false;

const params = new URLSearchParams(window.location.search);
const roomFromUrl = params.get('room');

socket.on('connect', () => {
  if (roomFromUrl) {
    // Автоматический вход после сканирования QR-кода
    joinRoom(roomFromUrl);
  }
});

function createRoom() {
  const nickname = document.getElementById('nickname').value.trim();
  const gender = document.getElementById('gender').value;
  if (!nickname) return alert('Введите никнейм');
  socket.emit('create_room', { nickname, gender }, (res) => {
    if (res.ok) {
      currentRoomId = res.roomId;
      isHost = true;
      showLobby(res.room);
    }
  });
}

function joinByCode() {
  const code = prompt('Введите код комнаты:');
  if (!code) return;
  joinRoom(code.toUpperCase());
}

function joinRoom(roomId) {
  const nickname = document.getElementById('nickname')?.value.trim() || prompt('Введите никнейм:');
  const gender = document.getElementById('gender')?.value || 'male';
  if (!nickname) return;
  socket.emit('join_room', { roomId, nickname, gender }, (res) => {
    if (res.ok) {
      currentRoomId = roomId;
      showLobby(res.room);
    } else {
      alert(res.error);
    }
  });
}

function showLobby(room) {
  document.getElementById('entry-screen').classList.add('hidden');
  document.getElementById('lobby-screen').classList.remove('hidden');
  document.getElementById('room-id').textContent = room.id;

  // Генерация QR-кода
  const qrEl = document.getElementById('qrcode');
  qrEl.innerHTML = '';
  new QRCode(qrEl, {
    text: `${window.location.origin}?room=${room.id}`,
    width: 200, height: 200
  });

  renderPlayers(room.players);

  if (isHost) {
    document.getElementById('host-controls').classList.remove('hidden');
    renderRoleConfig(room.roleConfig);
  }
}

function renderPlayers(players) {
  const list = document.getElementById('players-list');
  list.innerHTML = players.map(p =>
    `<div class="player">${p.nickname} (${p.gender === 'female' ? '♀ 2 голоса' : '♂ 1 голос'})${p.isHost ? ' 👑' : ''}</div>`
  ).join('');
}

function renderRoleConfig(config) {
  const container = document.getElementById('role-config');
  container.innerHTML = Object.entries(config).map(([role, count]) =>
    `<div><label>${role}: <input type="number" min="0" value="${count}" data-role="${role}" /></label></div>`
  ).join('');
}

function startGame() {
  const inputs = document.querySelectorAll('#role-config input');
  const roleConfig = {};
  inputs.forEach(inp => { roleConfig[inp.dataset.role] = parseInt(inp.value) || 0; });
  socket.emit('update_role_config', { roomId: currentRoomId, roleConfig }, () => {
    socket.emit('start_game', { roomId: currentRoomId }, (res) => {
      if (!res.ok) alert(res.error);
    });
  });
}

socket.on('game_started', ({ role, players }) => {
  document.getElementById('lobby-screen').classList.add('hidden');
  document.getElementById('game-screen').classList.remove('hidden');
  document.getElementById('my-role').textContent = role;
  renderGamePlayers(players);
});

function renderGamePlayers(players) {
  const container = document.getElementById('game-players');
  container.innerHTML = players.map(p =>
    `<div class="player">${p.nickname} ${p.alive ? '' : '💀'}</div>`
  ).join('');
  // Кнопки голосования
  const voteControls = document.getElementById('vote-controls');
  voteControls.innerHTML = players.filter(p => p.alive).map(p =>
    `<button onclick="vote('${p.id}')">Голосовать за ${p.nickname}</button>`
  ).join('');
}

function vote(targetId) {
  socket.emit('vote', { roomId: currentRoomId, targetId }, (res) => {
    if (res.ok) alert('Голос учтён');
  });
}

function resolveVote() {
  socket.emit('resolve_vote', { roomId: currentRoomId });
}

socket.on('vote_resolved', ({ eliminatedId, players }) => {
  const eliminated = players.find(p => p.id === eliminatedId);
  alert(`Исключён: ${eliminated?.nickname || 'никто'}`);
  renderGamePlayers(players);
});

socket.on('room_updated', (room) => {
  if (document.getElementById('lobby-screen').classList.contains('hidden') === false) {
    renderPlayers(room.players);
  }
});