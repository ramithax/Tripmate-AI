from pathlib import Path
import sys
import traceback

import uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel
import nest_asyncio
nest_asyncio.apply()

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from backend import resume_travel_agent, run_travel_agent  # noqa: E402

app = FastAPI(
    title="TRAVEL AGENT",
    description="Multi-agent travel planner",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class TravelRequest(BaseModel):
    message: str
    thread_id: str | None = None


class ApprovalRequest(BaseModel):
    thread_id: str
    approved: bool
    feedback: str = ""


@app.get("/health")
@app.get("/api/health")
async def health_check():
    return {
        "status": "ok",
        "message": "AI Travel Planner API is running",
    }


@app.post("/chat")
@app.post("/api/chat")
async def chat(request: TravelRequest):
    message = request.message.strip()
    if not message:
        raise HTTPException(status_code=400, detail="Message cannot be empty.")

    try:
        result = await run_in_threadpool(
            run_travel_agent,
            message,
            request.thread_id,
        )
        return result
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/chat/resume")
@app.post("/api/chat/resume")
@app.post("/chat/approve")
@app.post("/api/chat/approve")
async def resume_chat(request: ApprovalRequest):
    thread_id = request.thread_id.strip()
    if not thread_id:
        raise HTTPException(status_code=400, detail="thread_id cannot be empty.")

    try:
        result = await run_in_threadpool(
            resume_travel_agent,
            thread_id,
            request.approved,
            request.feedback,
        )
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/favicon.ico")
async def favicon():
    return JSONResponse(content={})


if __name__ == "__main__":
    uvicorn.run(
        "app:app",
        app_dir=str(BASE_DIR),
        host="127.0.0.1",
        port=8000,
        reload=True,
    )
