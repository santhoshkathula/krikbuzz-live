require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { GoogleGenAI } = require('@google/genai');
const db = require('./db');
const { requireAuth, requireAdmin, JWT_SECRET } = require('./middleware/auth');
const { initWebSocket, broadcast } = require('./ws');
const { startDemoSimulator, generateNextBall, getScoreboard } = require('./simulator');
const { BUCKETS, getLeaderboard } = require('./predictions');
const { askTheMatch } = require('./ai');
const app = express();
app.use(cors());
app.use(express.json());

// Gemini AI client (used for moderation in Stage 3, commentary & ask in Stage 4)
const ai = process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here'
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

// In-memory rate limiter for chat: 5 messages per 10 seconds per user
const chatTimestamps = new Map();
function isRateLimited(userId) {
  const now = Date.now();
  const windowMs = 10000;
  const maxMsgs = 5;
  const list = (chatTimestamps.get(userId) || []).filter((t) => now - t < windowMs);
  if (list.length >= maxMsgs) {
    chatTimestamps.set(userId, list);
    return true;
  }
  list.push(now);
  chatTimestamps.set(userId, list);
  return false;
}

// Basic fallback abuse filter if GEMINI_API_KEY is not set yet
const BAD_WORDS = ['idiot', 'stupid', 'fuck', 'shit', 'bastard', 'bitch', 'asshole', 'abuse'];
async function isAbusiveMessage(text) {
  const lower = text.toLowerCase();
  if (BAD_WORDS.some((w) => lower.includes(w))) return true;
  if (!ai) return false;

  try {
    const resp = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: `You are a chat moderator for a live cricket app. Reply with ONLY "YES" if the following message contains hate speech, severe abuse, threats, or explicit profanity, otherwise reply "NO".\n\nMessage: "${text}"`,
    });
    return String(resp.text || '').trim().toUpperCase().startsWith('YES');
  } catch {
    return false;
  }
}

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Auth: Signup
app.post('/api/auth/signup', (req, res) => {
  const { email, password, name } = req.body || {};
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'email, password, and name are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(normalizedEmail);
  if (existing) {
    return res.status(409).json({ error: 'Email already registered' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const result = db
    .prepare('INSERT INTO users (email, password_hash, name, role) VALUES (?, ?, ?, ?)')
    .run(normalizedEmail, passwordHash, String(name).trim(), 'fan');

  const user = { id: result.lastInsertRowid, email: normalizedEmail, name: String(name).trim(), role: 'fan' };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

  res.status(201).json({ token, user });
});

// Auth: Login
app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(normalizedEmail);
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const user = { id: row.id, email: row.email, name: row.name, role: row.role };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '7d' });

  res.json({ token, user });
});

// Matches list
app.get('/api/matches', (req, res) => {
  const matches = db.prepare('SELECT * FROM matches ORDER BY created_at DESC').all();
  res.json({ matches });
});

// Balls replay endpoint
app.get('/api/matches/:id/balls', (req, res) => {
  const matchId = req.params.id;
  const since = req.query.since !== undefined ? parseInt(req.query.since, 10) : 0;
  const safeSince = Number.isNaN(since) ? 0 : since;

  const balls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, safeSince);

  res.json({ balls, scoreboard: getScoreboard(matchId) });
});

// Manual simulate endpoint (Admin only)
app.post('/api/matches/:id/simulate', requireAdmin, (req, res) => {
  const matchId = req.params.id;
  const result = generateNextBall(matchId);
  res.status(201).json(result);
});

// Predictions: Submit prediction for an upcoming over
app.post('/api/matches/:id/predictions', requireAuth, (req, res) => {
  const matchId = req.params.id;
  const { innings, over, bucket } = req.body || {};

  if (innings === undefined || over === undefined || !BUCKETS.includes(bucket)) {
    return res.status(400).json({ error: 'innings, over, and valid bucket (0-5, 6-10, 11+) are required' });
  }

  const inningsNum = parseInt(innings, 10);
  const overNum = parseInt(over, 10);

  // Lock check: if any ball of that over has already been bowled, reject
  const alreadyStarted = db
    .prepare('SELECT id FROM balls WHERE match_id = ? AND innings = ? AND over_num = ? LIMIT 1')
    .get(matchId, inningsNum, overNum);
  if (alreadyStarted) {
    return res.status(409).json({ error: 'Predictions for this over are locked' });
  }

  try {
    const info = db
      .prepare('INSERT INTO predictions (user_id, match_id, innings, over_num, bucket) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, matchId, inningsNum, overNum, bucket);

    res.status(201).json({
      prediction: { id: info.lastInsertRowid, innings: inningsNum, over: overNum, bucket },
    });
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'You already predicted this over' });
    }
    return res.status(500).json({ error: 'Failed to save prediction' });
  }
});

// Leaderboard endpoint
app.get('/api/matches/:id/leaderboard', (req, res) => {
  const matchId = req.params.id;
  res.json({ leaderboard: getLeaderboard(matchId) });
});

// Fan Chat: list recent messages
app.get('/api/matches/:id/chat', (req, res) => {
  const matchId = req.params.id;
  const messages = db
    .prepare('SELECT id, user_id, user_name, text, created_at FROM chat_messages WHERE match_id = ? ORDER BY id DESC LIMIT 50')
    .all(matchId)
    .reverse();
  res.json({ messages });
});

// Fan Chat: post message with rate limit + AI moderation
app.post('/api/matches/:id/chat', requireAuth, async (req, res) => {
  const matchId = req.params.id;
  const text = String((req.body && req.body.text) || '').trim();
  if (!text) return res.status(400).json({ error: 'text is required' });
  if (text.length > 300) return res.status(400).json({ error: 'Message too long (max 300 chars)' });

  if (isRateLimited(req.user.id)) {
    return res.status(429).json({ error: 'Rate limit exceeded: max 5 messages per 10 seconds' });
  }

  const abusive = await isAbusiveMessage(text);
  if (abusive) {
    return res.status(422).json({ error: 'Message blocked by moderation policy' });
  }

  const info = db
    .prepare('INSERT INTO chat_messages (match_id, user_id, user_name, text) VALUES (?, ?, ?, ?)')
    .run(matchId, req.user.id, req.user.name, text);

  const msg = {
    type: 'chat',
    id: info.lastInsertRowid,
    match_id: matchId,
    user_id: req.user.id,
    user_name: req.user.name,
    text,
    created_at: new Date().toISOString(),
  };

  broadcast(matchId, msg);
  res.status(201).json({ message: msg });
});
// Ask the Match (grounded AI Q&A)
app.post('/api/matches/:id/ask', async (req, res) => {
  const matchId = req.params.id;
  const question = String((req.body && req.body.question) || '').trim();
  if (!question) {
    return res.status(400).json({ error: 'question is required' });
  }

  const answer = await askTheMatch(matchId, question);
  res.json({ answer });
});
const server = http.createServer(app);
initWebSocket(server);
startDemoSimulator(3000);

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Krikbuzz Live backend running on http://localhost:${PORT}`);
});