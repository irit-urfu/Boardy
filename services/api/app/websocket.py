import json
import logging
from fastapi import WebSocket, WebSocketDisconnect


logger = logging.getLogger(__name__)


class ConnectionManager:
    def __init__(self):
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.active.append(ws)
        logger.info(f"Client connected. Total active: {len(self.active)}")

    def disconnect(self, ws: WebSocket):
        if ws in self.active:
            self.active.remove(ws)
        logger.info(f"Client disconnected. Total active: {len(self.active)}")

    async def broadcast(self, data: dict):
        message = json.dumps(data)
        logger.info(f"Broadcasting to {len(self.active)} clients: {message}")

        dead_connections = []
        for ws in self.active:
            try:
                await ws.send_text(message)
            except Exception as e:
                logger.error(f"Failed to send to client: {e}")
                dead_connections.append(ws)

        for ws in dead_connections:
            self.disconnect(ws)


manager = ConnectionManager()
