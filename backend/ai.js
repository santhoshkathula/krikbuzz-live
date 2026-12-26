const { GoogleGenAI } = require('@google/genai');
const db = require('./db');
const { broadcast } = require('./ws');

const ai =
  process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'your_gemini_api_key_here'
    ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
    : null;

function fallbackCommentary(ball) {
  if (ball.is_wicket) return `WICKET! ${ball.batter} is ${ball.wicket_type || 'out'} off ${ball.bowler}!`;
  if (ball.extra_type === 'WD') return `Wide ball from ${ball.bowler}, extra run added.`;
  if (ball.extra_type === 'NB') return `No ball from ${ball.bowler}! Free hit coming up.`;
  if (ball.runs === 6) return `HUGE SIX! ${ball.batter} launches ${ball.bowler} over the ropes!`;
  if (ball.runs === 4) return `FOUR! Crisp boundary by ${ball.batter} off ${ball.bowler}.`;
  if (ball.runs === 0) return `Dot ball. Tight delivery from ${ball.bowler} to ${ball.batter}.`;
  return `${ball.runs} run${ball.runs > 1 ? 's' : ''} taken by ${ball.batter} off ${ball.bowler}.`;
}

// Non-blocking: called AFTER the ball is already broadcast over WebSocket
async function generateBallCommentary(ball) {
  let commentary = fallbackCommentary(ball);

  if (ai) {
    try {
      const prompt = `Write ONE short, exciting cricket commentary sentence (max 15 words) strictly from this delivery data. Do not invent any player or match stats.\nData: ${JSON.stringify({
        over: `${ball.over_num}.${ball.ball_in_over}`,
        batter: ball.batter,
        bowler: ball.bowler,
        runs: ball.runs,
        extras: ball.extras,
        extra_type: ball.extra_type,
        is_wicket: ball.is_wicket,
        wicket_type: ball.wicket_type,
      })}`;

      const resp = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });
      const text = String(resp.text || '').trim().replace(/^["']|["']$/g, '');
      if (text) commentary = text;
    } catch {
      // Fallback commentary stays if Gemini fails or rate-limits
    }
  }

  try {
    db.prepare('UPDATE balls SET commentary = ? WHERE id = ?').run(commentary, ball.id);
    broadcast(ball.match_id, {
      type: 'commentary',
      match_id: ball.match_id,
      seq: ball.seq,
      commentary,
    });
  } catch (err) {
    console.error('Commentary save/broadcast error:', err.message);
  }
}

// Compute exact grounded match stats from SQLite
function buildMatchSnapshot(matchId) {
  const balls = db
    .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC')
    .all(matchId);

  if (balls.length === 0) return null;

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  const batterStats = {};
  const bowlerStats = {};

  for (const b of balls) {
    runs += b.runs + b.extras;
    if (b.is_wicket) wickets += 1;
    if (b.is_legal) legalBalls += 1;

    if (!batterStats[b.batter]) batterStats[b.batter] = { runs: 0, balls: 0 };
    batterStats[b.batter].runs += b.runs;
    if (b.extra_type !== 'WD') batterStats[b.batter].balls += 1;

    if (!bowlerStats[b.bowler]) bowlerStats[b.bowler] = { wickets: 0, runsConceded: 0 };
    bowlerStats[b.bowler].runsConceded += b.runs + b.extras;
    if (b.is_wicket) bowlerStats[b.bowler].wickets += 1;
  }

  const batters = Object.entries(batterStats)
    .map(([name, s]) => ({ name, ...s }))
    .sort((a, b) => b.runs - a.runs);

  const bowlers = Object.entries(bowlerStats)
    .map(([name, s]) => ({ name, ...s }))
    .sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded);

  const recentBalls = balls.slice(-6).map((b) => ({
    over: `${b.over_num}.${b.ball_in_over}`,
    batter: b.batter,
    bowler: b.bowler,
    runs: b.runs,
    extras: b.extras,
    extra_type: b.extra_type,
    is_wicket: b.is_wicket,
  }));

  return {
    totalBallsRecorded: balls.length,
    score: `${runs}/${wickets}`,
    overs: `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`,
    runRate: legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00',
    topScorer: batters[0] || null,
    batters,
    topWicketTaker: bowlers[0] || null,
    bowlers,
    recentBalls,
  };
}

async function askTheMatch(matchId, question) {
  const snapshot = buildMatchSnapshot(matchId);
  if (!snapshot) {
    return "I don't have enough match data yet to answer that question.";
  }

  if (ai) {
    try {
      const prompt = `You are Krikbuzz Live AI. Answer the user's question strictly using ONLY the JSON match data below.
Rules:
1. NEVER invent numbers, players, weather, pitch reports, venue facts, or past history not present in the JSON.
2. If the data cannot answer the question, reply exactly: "I don't have that information in the match data."
3. Keep the answer concise (1-2 sentences).

Match Data:
${JSON.stringify(snapshot, null, 2)}

User Question: "${question}"`;

      const resp = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
      });
      const text = String(resp.text || '').trim();
      if (text) return text;
    } catch {
      // Fall through to deterministic grounded answer
    }
  }

  // Deterministic grounded fallback when GEMINI_API_KEY is missing or fails
  const q = String(question || '').toLowerCase();
  if (q.includes('top scorer') || q.includes('most runs') || q.includes('highest')) {
    const t = snapshot.topScorer;
    return t
      ? `${t.name} is the top scorer with ${t.runs} runs off ${t.balls} balls.`
      : "I don't have batting data yet.";
  }
  if (q.includes('wicket')) {
    const b = snapshot.topWicketTaker;
    return b
      ? `${b.name} leads the wickets with ${b.wickets} wicket(s) (${b.runsConceded} runs conceded).`
      : "I don't have bowling data yet.";
  }
  if (q.includes('score') || q.includes('run rate') || q.includes('over')) {
    return `Current score is ${snapshot.score} in ${snapshot.overs} overs (Run rate: ${snapshot.runRate}).`;
  }
  return "I don't have that information in the match data.";
}

module.exports = { generateBallCommentary, askTheMatch };