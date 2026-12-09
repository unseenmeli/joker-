'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { Game } = require('./game');
const { botAct } = require('./bot');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const SPEED = Number(process.env.SPEED) || 1; // >1 speeds up pauses (for tests)
const TRICK_PAUSE_MS = 1600 / SPEED;
const DEAL_END_MS = 12000 / SPEED;
const BOT_DELAY_MS = 900 / SPEED;

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

// ---- rooms ----
const rooms = new Map(); // code -> room

function makeCode() {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) {
    let c = '';
    for (let i = 0; i < 4; i++) c += letters[crypto.randomInt(letters.length)];
    if (!rooms.has(c)) return c;
  }
}

function send(ws, msg) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function cleanName(n) {
  return String(n || '').replace(/[<>]/g, '').trim().slice(0, 16) || 'Player';
}

function lobbyInfo(room) {
  return {
    type: 'lobby',
    code: room.code,
    host: room.hostId,
    hostSeat: room.players.findIndex((p) => p.id === room.hostId),
    started: !!room.game,
    players: room.players.map((p, seat) => ({ seat, name: p.name, bot: p.bot, connected: p.bot || !!p.ws })),
  };
}

function broadcastLobby(room) {
  const info = lobbyInfo(room);
  room.players.forEach((p, seat) => { if (!p.bot) send(p.ws, { ...info, you: p.id, mySeat: seat }); });
}

function broadcastState(room) {
  broadcastLobby(room);
  if (!room.game) return;
  room.players.forEach((p, seat) => {
    if (!p.bot) send(p.ws, { type: 'state', ...room.game.view(seat), msLeft: room.dealEndAt ? Math.max(0, room.dealEndAt - Date.now()) : null });
  });
}

function clearTimers(room) {
  clearTimeout(room.timer);
  room.timer = null;
  room.dealEndAt = null;
}

// Drives the game forward: bot moves, trick/deal pauses.
function schedule(room) {
  clearTimers(room);
  const g = room.game;
  if (!g) return;
  if (g.phase === 'trickDone') {
    room.timer = setTimeout(() => { g.finishTrick(); broadcastState(room); schedule(room); }, TRICK_PAUSE_MS);
  } else if (g.phase === 'dealEnd') {
    room.dealEndAt = Date.now() + DEAL_END_MS;
    room.timer = setTimeout(() => { g.nextDeal(); broadcastState(room); schedule(room); }, DEAL_END_MS);
  } else if (g.phase === 'gameEnd') {
    // nothing
  } else if (room.players[g.current] && room.players[g.current].bot) {
    room.timer = setTimeout(() => {
      try { botAct(g, g.current); } catch (e) { console.error('bot error', e); }
      broadcastState(room);
      schedule(room);
    }, BOT_DELAY_MS);
  }
}

function skipDealEnd(room) {
  const g = room.game;
  if (g && g.phase === 'dealEnd') {
    clearTimers(room);
    g.nextDeal();
    broadcastState(room);
    schedule(room);
  }
}

function findPlayer(room, id) {
  return room.players.findIndex((p) => p.id === id);
}

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.ctx = { room: null, id: null };

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    try { handle(ws, msg); } catch (e) { send(ws, { type: 'error', msg: e.message }); }
  });

  ws.on('close', () => {
    const { room, id } = ws.ctx;
    if (!room) return;
    const seat = findPlayer(room, id);
    if (seat < 0) return;
    const p = room.players[seat];
    if (p.ws !== ws) return;
    p.ws = null;
    if (!room.game) {
      // in the lobby a disconnect just frees the seat
      room.players.splice(seat, 1);
      if (room.hostId === id) room.hostId = (room.players.find((x) => !x.bot) || {}).id || null;
    }
    if (!room.players.some((x) => !x.bot && x.ws)) {
      // everyone left - drop the room after a grace period
      room.cleanup = setTimeout(() => {
        if (!room.players.some((x) => !x.bot && x.ws)) { clearTimers(room); rooms.delete(room.code); }
      }, 10 * 60 * 1000);
    }
    broadcastState(room);
  });
});

function attach(ws, room, id) {
  ws.ctx = { room, id };
  clearTimeout(room.cleanup);
}

function handle(ws, msg) {
  switch (msg.type) {
    case 'create': {
      const code = makeCode();
      const id = crypto.randomUUID();
      const room = { code, players: [], hostId: id, game: null, timer: null };
      room.players.push({ id, name: cleanName(msg.name), ws, bot: false });
      rooms.set(code, room);
      attach(ws, room, id);
      send(ws, { type: 'joined', code, id });
      broadcastState(room);
      return;
    }
    case 'join': {
      const code = String(msg.code || '').toUpperCase().trim();
      const room = rooms.get(code);
      if (!room) throw new Error('Room not found');
      if (room.game) throw new Error('Game already started');
      if (room.players.length >= 4) throw new Error('Room is full');
      const id = crypto.randomUUID();
      room.players.push({ id, name: cleanName(msg.name), ws, bot: false });
      attach(ws, room, id);
      send(ws, { type: 'joined', code, id });
      broadcastState(room);
      return;
    }
    case 'rejoin': {
      const room = rooms.get(String(msg.code || '').toUpperCase());
      if (!room) throw new Error('Room no longer exists');
      const seat = findPlayer(room, msg.id);
      if (seat < 0) throw new Error('Seat not found');
      const p = room.players[seat];
      if (p.ws && p.ws !== ws) { try { p.ws.close(); } catch {} }
      p.ws = ws;
      attach(ws, room, msg.id);
      send(ws, { type: 'joined', code: room.code, id: msg.id });
      broadcastState(room);
      return;
    }
  }

  const { room, id } = ws.ctx;
  if (!room) throw new Error('Not in a room');
  const seat = findPlayer(room, id);
  if (seat < 0) throw new Error('Not seated');
  const isHost = room.hostId === id;

  switch (msg.type) {
    case 'addBot': {
      if (!isHost) throw new Error('Only the host can do that');
      if (room.game) throw new Error('Game already started');
      if (room.players.length >= 4) throw new Error('Room is full');
      const n = room.players.filter((p) => p.bot).length + 1;
      room.players.push({ id: 'bot-' + crypto.randomUUID(), name: 'Bot ' + n, ws: null, bot: true });
      return broadcastState(room);
    }
    case 'kick': {
      if (!isHost) throw new Error('Only the host can do that');
      if (room.game) throw new Error('Game already started');
      const t = room.players[msg.seat];
      if (!t || t.id === id) return;
      if (t.ws) send(t.ws, { type: 'kicked' });
      room.players.splice(msg.seat, 1);
      return broadcastState(room);
    }
    case 'botify': {
      // Host lets a bot take over a disconnected player's seat.
      if (!isHost) throw new Error('Only the host can do that');
      const t = room.players[msg.seat];
      if (!t || t.bot || t.ws) throw new Error('That player is connected');
      t.bot = true; t.name = t.name + ' (bot)'; t.id = 'bot-' + crypto.randomUUID();
      broadcastState(room);
      return schedule(room);
    }
    case 'start': {
      if (!isHost) throw new Error('Only the host can start');
      if (room.game) throw new Error('Already started');
      if (room.players.length !== 4) throw new Error('Need exactly 4 players (add bots to fill seats)');
      room.game = new Game(room.players.map((p) => p.name));
      broadcastState(room);
      return schedule(room);
    }
    case 'again': {
      if (!isHost) throw new Error('Only the host can do that');
      if (!room.game || room.game.phase !== 'gameEnd') throw new Error('Game not finished');
      clearTimers(room);
      room.game = new Game(room.players.map((p) => p.name));
      broadcastState(room);
      return schedule(room);
    }
  }

  const g = room.game;
  if (!g) throw new Error('Game not started');
  switch (msg.type) {
    case 'trump': g.chooseTrump(seat, msg.suit); break;
    case 'bid': g.placeBid(seat, msg.n); break;
    case 'play': g.playCard(seat, msg.cardId, { mode: msg.mode, suit: msg.suit }); break;
    case 'continue': return skipDealEnd(room);
    default: throw new Error('Unknown message');
  }
  broadcastState(room);
  schedule(room);
}

server.listen(PORT, () => {
  console.log(`Joker running at http://localhost:${PORT}`);
});
