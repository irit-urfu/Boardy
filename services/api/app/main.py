import logging
import contextvars
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from starlette.middleware.base import BaseHTTPMiddleware
from app.database import get_connection
from app.websocket import manager
from app.tasks import start_background_tasks, stop_background_tasks
from app.comments import router as comments_router


request_id_var = contextvars.ContextVar("request_id", default="-")
logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)


class RequestIdFilter(logging.Filter):
    def filter(self, record):
        record.request_id = request_id_var.get()
        return True


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    logger.info("Starting up FastAPI and background tasks...")
    start_background_tasks()
    yield
    # Shutdown
    logger.info("Shutting down FastAPI...")
    stop_background_tasks()

# ВАЖНО: передаем lifespan в FastAPI
app = FastAPI(title="Boardy Notifications", root_path="/api", lifespan=lifespan)
app.include_router(comments_router)

@app.middleware("http")
async def request_id_middleware(request: Request, call_next):
    req_id = request.headers.get("X-Request-Id", "-")
    request_id_var.set(req_id)
    response = await call_next(request)
    response.headers["X-Request-Id"] = req_id
    return response

@app.get("/health")
def health():
    return {"status": "ok"}

@app.get("/feed")
def feed():
    db = get_connection("boardy", read_only=True)
    with db.cursor() as cur:
        cur.execute("SELECT id, title, price FROM ads ORDER BY id DESC LIMIT 20")
        rows = cur.fetchall()
    db.close()
    logger.info("Feed requested, size: %d", len(rows))
    return {"items": rows}

@app.websocket("/ws")
async def ws(ws: WebSocket):
    await manager.connect(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(ws)
