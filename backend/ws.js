const { WebSocketServer } = require('ws');
const db = require('./db');

// Map<matchId, Set<WebSocket>>
const rooms = new Map();

function initWebSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const sinceSeq = sinceParam !== null ? parseInt(sinceParam, 10) : 0;

    // 1. Send missed balls in order BEFORE subscribing to live events
    if (!Number.isNaN(sinceSeq)) {
      const missedBalls = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
        .all(matchId, sinceSeq);

      for (const ball of missedBalls) {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'ball', ...ball }));
        }
      }
    }

    // 2. Join match room for live updates
    if (!rooms.has(matchId)) {
      rooms.set(matchId, new Set());
    }
    rooms.get(matchId).add(ws);

    ws.on('close', () => {
      const room = rooms.get(matchId);
      if (room) {
        room.delete(ws);
        if (room.size === 0) rooms.delete(matchId);
      }
    });
  });

  console.log('WebSocket hub ready at /ws');
  return wss;
}

function broadcast(matchId, payload) {
  const room = rooms.get(matchId);
  if (!room) return;
  const message = JSON.stringify(payload);
  for (const client of room) {
    if (client.readyState === client.OPEN) {
      client.send(message);
    }
  }
}

module.exports = { initWebSocket, broadcast };