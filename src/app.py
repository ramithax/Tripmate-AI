from pathlib import Path
import traceback
import uvicorn

from fastapi import FastAPI,Request
from fastapi.responses import HTMLResponse,JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

from backend import run_travel_agent

BASE_DIR = Path(__file__).resolve().parent

app = FastAPI(
    title= "TRAVEL AGENT",
    description= "Multi-agent travel planner",
    version="1.0.0"
)

class TravelRequest(BaseModel):
    message: str
    thread_id: str | None= None

