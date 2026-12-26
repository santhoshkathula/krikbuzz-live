# Krikbuzz Live — Architecture

## System Overview
Krikbuzz Live is a real-time cricket match centre split into a static React frontend and a persistent Node.js backend, connected via REST and WebSockets.

- **Frontend:** React (Vite) + Tailwind CSS (`https://krikbuzz-live-wf3a.onrender.com`)
- **Backend:** Node.js, Express, `ws` WebSocket server, SQLite (`better-sqlite3`), JWT auth (`https://krikbuzz-live-backend-h0tr.onrender.com`)
- **AI Layer:** Google Gemini API for grounded match Q&A (`Ask AI`)

## Data Model (SQLite)
- Stores match state, ball-by-ball events (with sequential IDs), player stats, user accounts, predictions, and chat messages.

## Real-Time Flow & Resilience
- A 3-second demo ball simulator pushes new deliveries to the backend.
- The backend persists each ball in SQLite and broadcasts updates over `/ws` to all connected clients.
- On reconnect, missed sequence events are replayed so the scoreboard stays in sync.
- Non-blocking AI commentary/Q&A keeps the 3-second match loop responsive.

## Key Trade-offs
- **Render Persistent Service vs. Serverless:** Chosen because long-lived WebSocket connections (`/ws`) and local SQLite storage require a persistent runtime.
- **Grounded AI Q&A:** Answers are strictly constrained to live match data to eliminate hallucinations (e.g., declining questions about unprovided Playing XI data).
- **Free-Tier Cold Start:** Render's free web service spins down when idle, causing an initial ~30–50s wake-up delay before resuming real-time updates.
