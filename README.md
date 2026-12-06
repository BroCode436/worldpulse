# WorldPulse — Real-Time Global Intelligence Platform

WorldPulse is an interactive 3D planetary telemetry platform combining a Three.js Earth globe (real-time solar day/night terminator, city lights, atmospheric scattering, clouds, instanced data markers, and great-circle trajectories) with a FastAPI multi-provider ingestion backend.

## Architecture

```
API Providers ─▶ Modular Async Adapters (retries, throttling, dedup)
                         │
                         ▼
         In-Memory Spatial Index + Redis (opt.) + PostGIS / SQLite
                         │
                         ▼
         FastAPI REST + Throttled WebSocket (/ws/telemetry)
                         │
                         ▼
   React + TypeScript + Three.js + Web Worker Spatial Clustering
```

## Quick Start (Local Development)

### 1. Environment Configuration
Copy `.env.example` to `.env` if you want to customize intervals or add optional keys (`NASA_FIRMS_MAP_KEY`, `OPENSKY_CLIENT_ID`/`SECRET`, `REDIS_URL`, `DATABASE_URL`). All 13 core layers run out-of-the-box without mandatory API keys.

### 2. Run the Backend (FastAPI)
```powershell
cd backend
.\.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

### 3. Run the Frontend (Vite + React)
```powershell
cd frontend
npm run dev
```
Open `http://localhost:5173`.

### 4. Run with Docker Compose (with Redis + PostgreSQL/PostGIS)
```powershell
docker compose up --build
```

## Verification Tests
```powershell
cd backend
.\.venv\Scripts\pytest -v

cd ..\frontend
npm run build
```

See [docs/API_PROVIDERS.md](docs/API_PROVIDERS.md) for provider rate limits, licensing, and Maritime AIS coverage notes.
