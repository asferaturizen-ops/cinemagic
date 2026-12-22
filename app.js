/* ============================================
   Cinemagic — core application logic
   ============================================ */

const AVATARS = ['🌙', '✨', '🔮', '🐉', '🦋', '🌌', '⚡', '🌸', '🗡️', '🧿', '🦊', '🐺'];

// State
let db = null;
let roomId = null;
let userId = null;
let nickname = '';
let avatar = '🌙';
let isHost = false;
let isSyncing = false; // prevent feedback loops
let ambientInterval = null;

// DOM
const $ = (sel) => document.querySelector(sel);
const lobby = $('#lobby');
const room = $('#room');
const player = $('#player');
const messagesEl = $('#messages');
const chatPanel = $('#chatPanel');
const ambient = $('#ambient');

// ---------- Init ----------
function init() {
  // Avatar picker
  const picker = $('#avatarPicker');
  AVATARS.forEach((a, i) => {
    const el = document.createElement('div');
    el.className = 'avatar-option' + (i === 0 ? ' selected' : '');
    el.textContent = a;
    el.onclick = () => {
      document.querySelectorAll('.avatar-option').forEach(o => o.classList.remove('selected'));
      el.classList.add('selected');
      avatar = a;
    };
    picker.appendChild(el);
  });

  // Events
  $('#btnCreate').onclick = createRoom;
  $('#btnJoin').onclick = joinRoomFromInput;
  $('#btnLeave').onclick = leaveRoom;
  $('#btnCopyLink').onclick = copyInviteLink;
  $('#btnLoadVideo').onclick = loadVideo;
  $('#btnPlayPause').onclick = togglePlay;
  $('#btnSend').onclick = sendMessage;
  $('#chatInput').onkeydown = (e) => { if (e.key === 'Enter') sendMessage(); };
  $('#chatOpacity').oninput = (e) => {
    chatPanel.style.opacity = e.target.value / 100;
  };
  $('#btnToggleChat').onclick = () => {
    chatPanel.classList.toggle('collapsed');
    $('#btnToggleChat').textContent = chatPanel.classList.contains('collapsed') ? '▲' : '▼';
  };

  // Progress bar seek
  $('#progressBar').onclick = (e) => {
    if (!player.duration) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    const time = ratio * player.duration;
    player.currentTime = time;
    broadcastState({ currentTime: time, isPlaying: !player.paused });
  };

  // Video events
  player.addEventListener('timeupdate', updateProgress);
  player.addEventListener('play', () => {
    if (!isSyncing) broadcastState({ isPlaying: true, currentTime: player.currentTime });
    updatePlayButton();
  });
  player.addEventListener('pause', () => {
    if (!isSyncing) broadcastState({ isPlaying: false, currentTime: player.currentTime });
    updatePlayButton();
  });
  player.addEventListener('seeked', () => {
    if (!isSyncing) broadcastState({ currentTime: player.currentTime, isPlaying: !player.paused });
  });

  // Check URL for room code
  const params = new URLSearchParams(location.search);
  const code = params.get('room');
  if (code) {
    $('#roomCode').value = code.toUpperCase();
  }

  // Try Firebase
  initFirebase();
}

function initFirebase() {
  try {
    if (window.FIREBASE_CONFIG && window.FIREBASE_CONFIG.apiKey !== 'YOUR_API_KEY') {
      firebase.initializeApp(window.FIREBASE_CONFIG);
      db = firebase.database();
      console.log('Firebase connected');
    } else {
      console.warn('Firebase not configured — running in local demo mode (BroadcastChannel)');
      setupLocalMode();
    }
  } catch (e) {
    console.warn('Firebase init failed, falling back to local mode', e);
    setupLocalMode();
  }
}

// ---------- Local demo mode (for testing without Firebase) ----------
let localChannel = null;
function setupLocalMode() {
  // Simple BroadcastChannel fallback so multiple tabs work
  window.isLocalMode = true;
}

function localBroadcast(type, data) {
  if (!localChannel) return;
  localChannel.postMessage({ type, data, from: userId });
}

// ---------- Room management ----------
function generateId(len = 6) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function getUserData() {
  nickname = ($('#nickname').value || 'Гость').trim().slice(0, 20);
  return { id: userId, nickname, avatar, joinedAt: Date.now() };
}

async function createRoom() {
  userId = generateId(8);
  roomId = generateId(6);
  isHost = true;

  if (db) {
    await db.ref('rooms/' + roomId).set({
      createdAt: Date.now(),
      host: userId,
      videoUrl: '',
      state: { isPlaying: false, currentTime: 0, updatedAt: Date.now() }
    });
    await db.ref('rooms/' + roomId + '/users/' + userId).set(getUserData());
  }

  enterRoom();
}

async function joinRoomFromInput() {
  const code = ($('#roomCode').value || '').trim().toUpperCase();
  if (!code) return showToast('Введи код комнаты');
  await joinRoom(code);
}

async function joinRoom(code) {
  userId = generateId(8);
  roomId = code;
  isHost = false;

  if (db) {
    const snap = await db.ref('rooms/' + roomId).once('value');
    if (!snap.exists()) {
      showToast('Комната не найдена');
      return;
    }
    await db.ref('rooms/' + roomId + '/users/' + userId).set(getUserData());
  }

  enterRoom();
}

function enterRoom() {
  lobby.classList.remove('active');
  room.classList.add('active');
  $('#displayRoomCode').textContent = roomId;

  // Update URL without reload
  const url = new URL(location);
  url.searchParams.set('room', roomId);
  history.replaceState(null, '', url);

  if (db) {
    listenFirebase();
  } else {
    // Local mode
    localChannel = new BroadcastChannel('cinemagic-' + roomId);
    localChannel.onmessage = handleLocalMessage;
    // Simulate presence
    renderUsers([{ id: userId, nickname, avatar }]);
    addSystemMessage('Локальный режим (открой ещё вкладки для теста)');
  }

  // Ambient sampling
  startAmbient();
  showToast('Добро пожаловать в комнату ' + roomId);
}

function leaveRoom() {
  if (db && roomId && userId) {
    db.ref('rooms/' + roomId + '/users/' + userId).remove();
  }
  if (localChannel) localChannel.close();
  stopAmbient();
  location.href = location.pathname; // clean reload
}

// ---------- Firebase listeners ----------
function listenFirebase() {
  const roomRef = db.ref('rooms/' + roomId);

  // Users
  roomRef.child('users').on('value', (snap) => {
    const users = [];
    snap.forEach(child => users.push(child.val()));
    renderUsers(users);
  });

  // Playback state
  roomRef.child('state').on('value', (snap) => {
    const state = snap.val();
    if (!state || state.from === userId) return;
    applyRemoteState(state);
  });

  // Video URL
  roomRef.child('videoUrl').on('value', (snap) => {
    const url = snap.val();
    if (url && player.src !== url) {
      player.src = url;
      $('#videoUrl').value = url;
      addSystemMessage('Видео обновлено');
    }
  });

  // Chat
  roomRef.child('messages').limitToLast(50).on('child_added', (snap) => {
    const msg = snap.val();
    if (msg) renderMessage(msg);
  });

  // Presence cleanup on disconnect
  db.ref('rooms/' + roomId + '/users/' + userId).onDisconnect().remove();
}

function handleLocalMessage(e) {
  const { type, data, from } = e.data;
  if (from === userId) return;

  if (type === 'state') applyRemoteState(data);
  if (type === 'video') {
    player.src = data.url;
    $('#videoUrl').value = data.url;
  }
  if (type === 'chat') renderMessage(data);
}

// ---------- Sync ----------
function broadcastState(partial) {
  const payload = {
    ...partial,
    from: userId,
    updatedAt: Date.now()
  };

  if (db) {
    db.ref('rooms/' + roomId + '/state').update(payload);
  } else if (localChannel) {
    localBroadcast('state', payload);
  }
}

function applyRemoteState(state) {
  isSyncing = true;

  if (typeof state.currentTime === 'number') {
    if (Math.abs(player.currentTime - state.currentTime) > 0.8) {
      player.currentTime = state.currentTime;
    }
  }

  if (typeof state.isPlaying === 'boolean') {
    if (state.isPlaying && player.paused) {
      player.play().catch(() => {});
    } else if (!state.isPlaying && !player.paused) {
      player.pause();
    }
  }

  setTimeout(() => { isSyncing = false; }, 300);
  updatePlayButton();
}

function loadVideo() {
  const url = ($('#videoUrl').value || '').trim();
  if (!url) return showToast('Вставь ссылку на видео');

  player.src = url;

  if (db) {
    db.ref('rooms/' + roomId + '/videoUrl').set(url);
    broadcastState({ isPlaying: false, currentTime: 0 });
  } else if (localChannel) {
    localBroadcast('video', { url });
  }

  addSystemMessage('Видео загружено');
  showToast('Видео загружено');
}

function togglePlay() {
  if (player.paused) {
    player.play().catch(() => showToast('Нажми ещё раз (браузер блокирует автоплей)'));
  } else {
    player.pause();
  }
}

function updatePlayButton() {
  $('#btnPlayPause').textContent = player.paused ? '▶' : '❚❚';
}

function updateProgress() {
  if (!player.duration) return;
  const pct = (player.currentTime / player.duration) * 100;
  $('#progressFill').style.width = pct + '%';
}

// ---------- Chat ----------
function sendMessage() {
  const text = ($('#chatInput').value || '').trim();
  if (!text) return;

  const msg = {
    id: generateId(10),
    userId,
    nickname,
    avatar,
    text,
    time: Date.now()
  };

  $('#chatInput').value = '';

  if (db) {
    db.ref('rooms/' + roomId + '/messages').push(msg);
  } else {
    renderMessage(msg);
    if (localChannel) localBroadcast('chat', msg);
  }
}

function renderMessage(msg) {
  // Avoid duplicates
  if (document.getElementById('msg-' + msg.id)) return;

  const el = document.createElement('div');
  el.className = 'message';
  el.id = 'msg-' + msg.id;
  el.innerHTML = `
    <div class="av">${msg.avatar || '🌙'}</div>
    <div class="bubble">
      <div class="name">${escapeHtml(msg.nickname)}</div>
      <div class="text">${escapeHtml(msg.text)}</div>
    </div>
  `;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function addSystemMessage(text) {
  const el = document.createElement('div');
  el.className = 'message system';
  el.innerHTML = `<div class="bubble">${escapeHtml(text)}</div>`;
  messagesEl.appendChild(el);
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function renderUsers(users) {
  const container = $('#usersOnline');
  container.innerHTML = '';
  users.forEach(u => {
    const chip = document.createElement('div');
    chip.className = 'user-chip';
    chip.innerHTML = `<span class="av">${u.avatar || '🌙'}</span><span>${escapeHtml(u.nickname)}</span>`;
    container.appendChild(chip);
  });
}

// ---------- Ambient effect ----------
function startAmbient() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  canvas.width = 32;
  canvas.height = 18;

  ambientInterval = setInterval(() => {
    if (!player.videoWidth || player.paused) return;

    try {
      ctx.drawImage(player, 0, 0, canvas.width, canvas.height);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;

      let r = 0, g = 0, b = 0, count = 0;
      // Sample center area more
      for (let i = 0; i < data.length; i += 16) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        count++;
      }
      r = Math.round(r / count);
      g = Math.round(g / count);
      b = Math.round(b / count);

      // Soften and darken for background
      const color1 = `rgba(${Math.min(r + 30, 180)}, ${Math.min(g + 20, 140)}, ${Math.min(b + 60, 220)}, 0.55)`;
      const color2 = `rgba(${Math.floor(r * 0.4)}, ${Math.floor(g * 0.3)}, ${Math.floor(b * 0.7)}, 0.4)`;

      ambient.style.background = `
        radial-gradient(ellipse at 40% 30%, ${color1} 0%, transparent 55%),
        radial-gradient(ellipse at 70% 70%, ${color2} 0%, transparent 50%),
        linear-gradient(160deg, #050816, #0a0f24)
      `;
    } catch (e) {
      // Cross-origin videos will throw — silently ignore
    }
  }, 1200);
}

function stopAmbient() {
  if (ambientInterval) clearInterval(ambientInterval);
}

// ---------- Helpers ----------
function copyInviteLink() {
  const link = location.href;
  navigator.clipboard.writeText(link).then(() => {
    showToast('Ссылка скопирована!');
  }).catch(() => {
    showToast(link);
  });
}

function showToast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 2800);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&')
    .replace(/</g, '<')
    .replace(/>/g, '>')
    .replace(/"/g, '"');
}

// Go
init();
