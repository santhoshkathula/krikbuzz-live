const db = require('./db');

const BUCKETS = ['0-5', '6-10', '11+'];

function getBucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

function getPoints(predicted, actual) {
  if (predicted === actual) return 10;
  const pIdx = BUCKETS.indexOf(predicted);
  const aIdx = BUCKETS.indexOf(actual);
  if (Math.abs(pIdx - aIdx) === 1) return 3;
  return 0;
}

// Score any completed overs that still have unscored predictions
function scoreCompletedOvers(matchId) {
  const unscored = db
    .prepare('SELECT DISTINCT innings, over_num FROM predictions WHERE match_id = ? AND scored = 0')
    .all(matchId);

  for (const row of unscored) {
    const balls = db
      .prepare('SELECT runs, extras, is_legal FROM balls WHERE match_id = ? AND innings = ? AND over_num = ?')
      .all(matchId, row.innings, row.over_num);

    const legalCount = balls.filter((b) => b.is_legal === 1).length;
    if (legalCount < 6) continue; // over not finished yet

    const totalRuns = balls.reduce((sum, b) => sum + b.runs + b.extras, 0);
    const actualBucket = getBucketForRuns(totalRuns);

    const preds = db
      .prepare('SELECT id, bucket FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND scored = 0')
      .all(matchId, row.innings, row.over_num);

    const updateStmt = db.prepare('UPDATE predictions SET points = ?, scored = 1 WHERE id = ?');
    for (const p of preds) {
      updateStmt.run(getPoints(p.bucket, actualBucket), p.id);
    }
  }
}

function getLeaderboard(matchId) {
  scoreCompletedOvers(matchId);
  return db
    .prepare(`
      SELECT
        u.id AS user_id,
        u.name,
        COALESCE(SUM(p.points), 0) AS total_points,
        COUNT(CASE WHEN p.scored = 1 THEN 1 END) AS scored_predictions
      FROM predictions p
      JOIN users u ON u.id = p.user_id
      WHERE p.match_id = ?
      GROUP BY u.id, u.name
      ORDER BY total_points DESC, u.name ASC
      LIMIT 50
    `)
    .all(matchId);
}

module.exports = { BUCKETS, scoreCompletedOvers, getLeaderboard };