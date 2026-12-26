# Krikbuzz Live
Real-time cricket match centre with live ball-by-ball updates, WebSocket streaming, JWT authentication, and grounded AI Q&A powered by Gemini.
## Live Links
- **Frontend (Web App):** https://krikbuzz-live-wf3a.onrender.com
- **Backend (API & WebSockets):** https://krikbuzz-live-backend-h0tr.onrender.com
- **GitHub Repository:** https://github.com/santhoshkathula/krikbuzz-live
## Features
- **Real-time Scoreboard:** Ball-by-ball match updates every 3 seconds over WebSockets (`/ws`) with color-coded delivery pills.
- **Grounded AI Match Q&A (`Ask AI`):** Powered by Google Gemini API; answers questions strictly from live match data to prevent hallucinations.
- **Interactive Tabs:** Live commentary, Predict, Top performers, Fan Chat, and Ask AI.
- **Authentication:** JWT-based login flow for user interactions.
- **Persistent State:** SQLite backend storage for match state and events.
## Tech Stack
- **Frontend:** React (Vite), Tailwind CSS
- **Backend:** Node.js, Express, `ws` (WebSockets), SQLite (`better-sqlite3`), JWT
- **AI:** Google Gemini API
- **Deployment:** Render (Static Site for Frontend, Web Service for Backend)
## Environment Variables
### Backend (`krikbuzz-live-backend`)
- `GEMINI_API_KEY` – Google Gemini API key
- `JWT_SECRET` – Secret string for JWT signing
### Frontend (`krikbuzz-live`)
- `VITE_API_BASE` – `https://krikbuzz-live-backend-h0tr.onrender.com`
- `VITE_WS_BASE` – `wss://krikbuzz-live-backend-h0tr.onrender.com`

## Local Setup

### 1. Backend
```bash
cd backend
npm install
node server.js
```
### 2. Frontend
```bash
cd frontend
npm install
npm run build
```
