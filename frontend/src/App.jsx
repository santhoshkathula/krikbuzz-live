import { useEffect, useRef, useState } from 'react';

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000';
const WS_BASE = import.meta.env.VITE_WS_BASE || 'ws://localhost:4000';
const MATCH_ID = 'demo';

export default function App() {
  const [tab, setTab] = useState('live');
  const [wsStatus, setWsStatus] = useState('connecting');
  const [scoreboard, setScoreboard] = useState({ runs: 0, wickets: 0, overs: '0.0', runRate: '0.00' });
  const [balls, setBalls] = useState([]);
  const [chat, setChat] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);

  // Auth
  const [token, setToken] = useState(() => localStorage.getItem('kb_token') || '');
  const [user, setUser] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('kb_user') || 'null');
    } catch {
      return null;
    }
  });
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [authMsg, setAuthMsg] = useState('');

  // Inputs
  const [predBucket, setPredBucket] = useState('6-10');
  const [predMsg, setPredMsg] = useState('');
  const [chatText, setChatText] = useState('');
  const [chatMsg, setChatMsg] = useState('');
  const [askQuestion, setAskQuestion] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [askLoading, setAskLoading] = useState(false);

  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimer = useRef(null);

  const fetchInitialData = async () => {
    try {
      const [bRes, cRes, lRes] = await Promise.all([
        fetch(`${API_BASE}/api/matches/${MATCH_ID}/balls?since=0`),
        fetch(`${API_BASE}/api/matches/${MATCH_ID}/chat`),
        fetch(`${API_BASE}/api/matches/${MATCH_ID}/leaderboard`),
      ]);
      if (bRes.ok) {
        const data = await bRes.json();
        setBalls(data.balls || []);
        if (data.scoreboard) setScoreboard(data.scoreboard);
        if (data.balls?.length) {
          lastSeqRef.current = data.balls[data.balls.length - 1].seq;
        }
      }
      if (cRes.ok) {
        const data = await cRes.json();
        setChat(data.messages || []);
      }
      if (lRes.ok) {
        const data = await lRes.json();
        setLeaderboard(data.leaderboard || []);
      }
    } catch {
      // Backend might be restarting
    }
  };

  const fetchLeaderboard = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/leaderboard`);
      if (res.ok) {
        const data = await res.json();
        setLeaderboard(data.leaderboard || []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    let unmounted = false;

    const connectWs = () => {
      if (unmounted) return;
      setWsStatus('connecting');
      const ws = new WebSocket(`${WS_BASE}/ws?matchId=${MATCH_ID}&since=${lastSeqRef.current}`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsStatus('live');
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ball') {
            if (msg.seq > lastSeqRef.current) lastSeqRef.current = msg.seq;
            setBalls((prev) => {
              if (prev.some((b) => b.seq === msg.seq)) return prev;
              return [...prev, msg];
            });
            if (msg.scoreboard) setScoreboard(msg.scoreboard);
            if (msg.is_legal && msg.ball_in_over === 6) {
              fetchLeaderboard();
            }
          } else if (msg.type === 'commentary') {
            setBalls((prev) =>
              prev.map((b) => (b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b))
            );
          } else if (msg.type === 'chat') {
            setChat((prev) => [...prev.slice(-49), msg]);
          }
        } catch {
          // ignore malformed event
        }
      };

      ws.onclose = () => {
        if (unmounted) return;
        setWsStatus('reconnecting');
        reconnectTimer.current = setTimeout(connectWs, 2000);
      };
    };

    fetchInitialData().then(connectWs);

    return () => {
      unmounted = true;
      clearTimeout(reconnectTimer.current);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthMsg('');
    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/signup';
    const body =
      authMode === 'login'
        ? { email: authForm.email, password: authForm.password }
        : authForm;

    try {
      const res = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthMsg(data.error || 'Auth failed');
        return;
      }
      setToken(data.token);
      setUser(data.user);
      localStorage.setItem('kb_token', data.token);
      localStorage.setItem('kb_user', JSON.stringify(data.user));
      setAuthForm({ name: '', email: '', password: '' });
      setAuthMsg(`Welcome, ${data.user.name}!`);
    } catch {
      setAuthMsg('Network error');
    }
  };

  const handleLogout = () => {
    setToken('');
    setUser(null);
    localStorage.removeItem('kb_token');
    localStorage.removeItem('kb_user');
  };

  const lastBall = balls[balls.length - 1];
  const currentOver = lastBall ? lastBall.over_num : 0;
  const nextOver = currentOver + 1;
  const currentInnings = lastBall ? lastBall.innings : 1;

  const handlePredict = async () => {
    setPredMsg('');
    if (!token) {
      setPredMsg('Please login first (Auth tab or button).');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/predictions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ innings: currentInnings, over: nextOver, bucket: predBucket }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPredMsg(data.error || 'Prediction failed');
        return;
      }
      setPredMsg(`Saved! Predicted ${predBucket} runs for Over ${nextOver + 1}.`);
    } catch {
      setPredMsg('Network error');
    }
  };

  const handleChatSend = async (e) => {
    e.preventDefault();
    setChatMsg('');
    if (!token) {
      setChatMsg('Login required to send chat messages.');
      return;
    }
    if (!chatText.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: chatText.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setChatMsg(data.error || `Error ${res.status}`);
        return;
      }
      setChatText('');
    } catch {
      setChatMsg('Network error');
    }
  };

  const handleAsk = async (e) => {
    e.preventDefault();
    if (!askQuestion.trim()) return;
    setAskLoading(true);
    setAskAnswer('');
    try {
      const res = await fetch(`${API_BASE}/api/matches/${MATCH_ID}/ask`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: askQuestion.trim() }),
      });
      const data = await res.json();
      setAskAnswer(data.answer || data.error || 'No answer returned.');
    } catch {
      setAskAnswer('Network error');
    } finally {
      setAskLoading(false);
    }
  };

  const ballBadge = (b) => {
    if (b.is_wicket) return 'W';
    if (b.extra_type) return b.extra_type;
    return String(b.runs);
  };

  const ballBadgeClass = (b) => {
    if (b.is_wicket) return 'bg-red-600 text-white';
    if (b.runs === 6) return 'bg-purple-600 text-white';
    if (b.runs === 4) return 'bg-emerald-600 text-white';
    if (b.extra_type) return 'bg-amber-500 text-black';
    return 'bg-slate-700 text-slate-100';
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="mx-auto max-w-md min-h-screen flex flex-col bg-slate-900 shadow-2xl">
        {/* Header */}
        <header className="px-4 py-3 bg-emerald-700 flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold tracking-tight">Krikbuzz Live</h1>
            <p className="text-xs text-emerald-100">IND vs AUS • Demo Match</p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                wsStatus === 'live'
                  ? 'bg-red-600 text-white'
                  : 'bg-amber-400 text-slate-900'
              }`}
            >
              {wsStatus === 'live' ? '● Live' : wsStatus}
            </span>
            {user ? (
              <button
                onClick={handleLogout}
                className="text-xs bg-emerald-900/60 px-2 py-1 rounded"
                aria-label="Log out"
              >
                Logout
              </button>
            ) : (
              <button
                onClick={() => setTab('auth')}
                className="text-xs bg-white text-emerald-800 font-semibold px-2.5 py-1 rounded"
              >
                Login
              </button>
            )}
          </div>
        </header>

        {/* Scoreboard */}
        <section className="px-4 py-4 bg-slate-800 border-b border-slate-700">
          <div className="flex items-baseline justify-between">
            <div>
              <p className="text-xs text-slate-400 uppercase">IND</p>
              <p className="text-3xl font-extrabold">
                {scoreboard.runs}/{scoreboard.wickets}
              </p>
            </div>
            <div className="text-right">
              <p className="text-sm font-semibold">Overs: {scoreboard.overs}</p>
              <p className="text-xs text-slate-400">CRR: {scoreboard.runRate}</p>
            </div>
          </div>

          <div className="mt-3 flex gap-1.5 overflow-x-auto">
            {balls.slice(-6).map((b) => (
              <span
                key={b.seq}
                className={`min-w-7 h-7 px-1.5 rounded-full text-xs font-bold flex items-center justify-center ${ballBadgeClass(b)}`}
              >
                {ballBadge(b)}
              </span>
            ))}
          </div>
        </section>

        {/* Tabs */}
        <nav className="grid grid-cols-5 border-b border-slate-700 bg-slate-850 text-xs font-medium" aria-label="Match sections">
          {[
            ['live', 'Live'],
            ['predict', 'Predict'],
            ['leaders', 'Top'],
            ['chat', 'Chat'],
            ['ask', 'Ask AI'],
          ].map(([key, label]) => (
            <button
              key={key}
              onClick={() => {
                setTab(key);
                if (key === 'leaders') fetchLeaderboard();
              }}
              className={`py-2.5 border-b-2 transition ${
                tab === key
                  ? 'border-emerald-400 text-emerald-300 bg-slate-800'
                  : 'border-transparent text-slate-400'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        {/* Main Content */}
        <main className="flex-1 p-4 overflow-y-auto space-y-3">
          {tab === 'live' && (
            <div className="space-y-2.5">
              {balls.length === 0 ? (
                <p className="text-sm text-slate-400 text-center py-8">Waiting for the next ball...</p>
              ) : (
                [...balls].reverse().slice(0, 25).map((b) => (
                  <article key={b.seq} className="p-3 rounded-lg bg-slate-800 border border-slate-700 flex gap-3">
                    <span className={`w-8 h-8 shrink-0 rounded-full text-xs font-bold flex items-center justify-center ${ballBadgeClass(b)}`}>
                      {ballBadge(b)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-slate-400">
                        Ov {b.over_num}.{b.ball_in_over} • {b.bowler} to {b.batter}
                      </p>
                      <p className="text-sm text-slate-100 mt-0.5">
                        {b.commentary || 'Generating commentary...'}
                      </p>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}

          {tab === 'predict' && (
            <div className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-4">
              <div>
                <h2 className="font-bold text-base">Predict Over {nextOver + 1} Runs</h2>
                <p className="text-xs text-slate-400 mt-1">
                  Exact bucket: 10 pts • Adjacent bucket: 3 pts. Locks when the over begins.
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {['0-5', '6-10', '11+'].map((bucket) => (
                  <button
                    key={bucket}
                    onClick={() => setPredBucket(bucket)}
                    className={`py-2.5 rounded-lg font-semibold text-sm border ${
                      predBucket === bucket
                        ? 'bg-emerald-600 border-emerald-400 text-white'
                        : 'bg-slate-900 border-slate-600 text-slate-300'
                    }`}
                  >
                    {bucket}
                  </button>
                ))}
              </div>
              <button
                onClick={handlePredict}
                className="w-full py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm"
              >
                Lock In Prediction
              </button>
              {predMsg && <p className="text-xs text-emerald-300">{predMsg}</p>}
            </div>
          )}

          {tab === 'leaders' && (
            <div className="space-y-2">
              <h2 className="font-bold text-sm text-slate-300">Live Leaderboard</h2>
              {leaderboard.length === 0 ? (
                <p className="text-sm text-slate-400 py-6 text-center">No scored predictions yet.</p>
              ) : (
                leaderboard.map((row, idx) => (
                  <div key={row.user_id} className="p-3 rounded-lg bg-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <span className="text-sm font-bold text-emerald-400">#{idx + 1}</span>
                      <span className="text-sm font-medium">{row.name}</span>
                    </div>
                    <span className="text-sm font-bold">{row.total_points} pts</span>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'chat' && (
            <div className="flex flex-col h-[55vh]">
              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {chat.length === 0 ? (
                  <p className="text-sm text-slate-400 text-center py-6">No messages yet. Say hi!</p>
                ) : (
                  chat.map((m) => (
                    <div key={m.id} className="p-2.5 rounded-lg bg-slate-800 text-sm">
                      <span className="font-semibold text-emerald-400">{m.user_name}: </span>
                      <span>{m.text}</span>
                    </div>
                  ))
                )}
              </div>
              <form onSubmit={handleChatSend} className="mt-3 flex gap-2">
                <input
                  value={chatText}
                  onChange={(e) => setChatText(e.target.value)}
                  placeholder="Write a message..."
                  aria-label="Chat message"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-800 border border-slate-600 text-sm outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm"
                >
                  Send
                </button>
              </form>
              {chatMsg && <p className="text-xs text-amber-300 mt-1.5">{chatMsg}</p>}
            </div>
          )}

          {tab === 'ask' && (
            <div className="space-y-3">
              <h2 className="font-bold text-sm">Ask the Match (Grounded AI)</h2>
              <form onSubmit={handleAsk} className="flex gap-2">
                <input
                  value={askQuestion}
                  onChange={(e) => setAskQuestion(e.target.value)}
                  placeholder="e.g. Who is the top scorer?"
                  aria-label="Ask a question about the match"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-800 border border-slate-600 text-sm outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  disabled={askLoading}
                  className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm disabled:opacity-50"
                >
                  {askLoading ? '...' : 'Ask'}
                </button>
              </form>
              {askAnswer && (
                <div className="p-3 rounded-lg bg-slate-800 border border-emerald-500/40 text-sm">
                  {askAnswer}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-1">
                {['Who is the top scorer?', 'Who took the most wickets?', 'What is the run rate?'].map((q) => (
                  <button
                    key={q}
                    onClick={() => setAskQuestion(q)}
                    className="text-xs px-2.5 py-1 rounded-full bg-slate-800 border border-slate-600 text-slate-300"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}

          {tab === 'auth' && (
            <div className="p-4 rounded-xl bg-slate-800 border border-slate-700 space-y-3">
              <div className="flex gap-2">
                <button
                  onClick={() => setAuthMode('login')}
                  className={`flex-1 py-1.5 rounded text-sm font-semibold ${
                    authMode === 'login' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  Login
                </button>
                <button
                  onClick={() => setAuthMode('signup')}
                  className={`flex-1 py-1.5 rounded text-sm font-semibold ${
                    authMode === 'signup' ? 'bg-emerald-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  Sign Up
                </button>
              </div>
              <form onSubmit={handleAuth} className="space-y-2.5">
                {authMode === 'signup' && (
                  <input
                    required
                    placeholder="Full Name"
                    value={authForm.name}
                    onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-sm"
                  />
                )}
                <input
                  required
                  type="email"
                  placeholder="Email"
                  value={authForm.email}
                  onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-sm"
                />
                <input
                  required
                  type="password"
                  placeholder="Password"
                  value={authForm.password}
                  onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-600 text-sm"
                />
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-lg bg-emerald-500 text-slate-950 font-bold text-sm"
                >
                  {authMode === 'login' ? 'Log In' : 'Create Account'}
                </button>
              </form>
              {authMsg && <p className="text-xs text-emerald-300">{authMsg}</p>}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}