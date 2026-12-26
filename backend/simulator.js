const db = require('./db');
const { broadcast } = require('./ws');
const { scoreCompletedOvers } = require('./predictions');
const BATTERS = ['V. Kohli', 'R. Sharma', 'S. Gill', 'S. Iyer', 'K. Rahul', 'H. Pandya'];
const BOWLERS = ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell'];
const { generateBallCommentary } = require('./ai');
let timer = null;

function getScoreboard(matchId) {
  const balls = db
    .prepare('SELECT runs, extras, is_legal, is_wicket, innings FROM balls WHERE match_id = ? ORDER BY seq ASC')
    .all(matchId);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const b of balls) {
    runs += b.runs + b.extras;
    if (b.is_wicket) wickets += 1;
    if (b.is_legal) legalBalls += 1;
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  const oversDisplay = `${completedOvers}.${ballsInCurrentOver}`;
  const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00';

  return { runs, wickets, legalBalls, overs: oversDisplay, runRate };
}

function generateNextBall(matchId = 'demo') {
  const lastBall = db
    .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq DESC LIMIT 1')
    .get(matchId);

  let seq = lastBall ? lastBall.seq + 1 : 1;
  let innings = lastBall ? lastBall.innings : 1;
  let overNum = lastBall ? lastBall.over_num : 0;
  let ballInOver = lastBall ? lastBall.ball_in_over : 0;

  // Determine random outcome
  const roll = Math.random();
  let runs = 0;
  let extras = 0;
  let extraType = null;
  let isLegal = 1;
  let isWicket = 0;
  let wicketType = null;

  if (roll < 0.05) {
    isWicket = 1;
    wicketType = 'caught';
  } else if (roll < 0.10) {
    extras = 1;
    extraType = 'WD';
    isLegal = 0;
  } else if (roll < 0.14) {
    extras = 1;
    extraType = 'NB';
    isLegal = 0;
  } else if (roll < 0.35) {
    runs = 0;
  } else if (roll < 0.65) {
    runs = 1;
  } else if (roll < 0.78) {
    runs = 2;
  } else if (roll < 0.90) {
    runs = 4;
  } else {
    runs = 6;
  }

  if (isLegal) {
    ballInOver += 1;
    if (ballInOver > 6) {
      overNum += 1;
      ballInOver = 1;
    }
  }

  // Loop demo match cleanly after 20 overs
  if (overNum >= 20) {
    db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
    seq = 1;
    innings = 1;
    overNum = 0;
    ballInOver = isLegal ? 1 : 0;
  }

  const batter = BATTERS[Math.floor(Math.random() * BATTERS.length)];
  const bowler = BOWLERS[overNum % BOWLERS.length];

  const info = db
    .prepare(`
      INSERT INTO balls (
        match_id, seq, innings, over_num, ball_in_over,
        batter, bowler, runs, extras, extra_type, is_legal, is_wicket, wicket_type
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      matchId,
      seq,
      innings,
      overNum,
      ballInOver,
      batter,
      bowler,
      runs,
      extras,
      extraType,
      isLegal,
      isWicket,
      wicketType
    );

  const savedBall = db.prepare('SELECT * FROM balls WHERE id = ?').get(info.lastInsertRowid);
  const scoreboard = getScoreboard(matchId);
if (isLegal && ballInOver === 6) {
    scoreCompletedOvers(matchId);
  }
  broadcast(matchId, {
    type: 'ball',
    ...savedBall,
    scoreboard,
  });
// Fire-and-forget: never blocks the live ball feed
  generateBallCommentary(savedBall);
  return { ball: savedBall, scoreboard };
}

function startDemoSimulator(intervalMs = 3000) {
  if (timer) return;
  console.log(`Demo ball simulator started (every ${intervalMs / 1000}s)`);
  timer = setInterval(() => {
    try {
      generateNextBall('demo');
    } catch (err) {
      console.error('Simulator error:', err.message);
    }
  }, intervalMs);
}

module.exports = { startDemoSimulator, generateNextBall, getScoreboard };