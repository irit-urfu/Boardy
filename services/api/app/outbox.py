import asyncio
import json
import os
import uuid

from app.database import get_connection
from app.rabbitmq import publish_event


def ensure_outbox_table(db):
    with db.cursor() as cur:
        cur.execute(
            "CREATE TABLE IF NOT EXISTS outbox_events ("
            "id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, "
            "event_id VARCHAR(64) NOT NULL UNIQUE, "
            "event_type VARCHAR(64) NOT NULL, "
            "payload JSON NOT NULL, "
            "status VARCHAR(16) NOT NULL DEFAULT 'NEW', "
            "attempts INT NOT NULL DEFAULT 0, "
            "created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, "
            "published_at TIMESTAMP NULL)"
        )
    db.commit()


def put_event(db, event_type, payload):
    event_id = payload.get("event_id") or str(uuid.uuid4())
    payload = {**payload, "event_id": event_id}
    with db.cursor() as cur:
        cur.execute(
            "INSERT INTO outbox_events (event_id, event_type, payload) VALUES (%s, %s, %s)",
            (event_id, event_type, json.dumps(payload, ensure_ascii=False)),
        )
    return event_id


async def outbox_relay():
    initialized = set()
    while True:
        try:
            for database in ("boardy", "boardy_api"):
                db = get_connection(database)
                try:
                    if database not in initialized:
                        ensure_outbox_table(db)
                        initialized.add(database)
                    with db.cursor() as cur:
                        cur.execute(
                            "SELECT id, event_id, event_type, payload FROM outbox_events "
                            "WHERE status='NEW' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED"
                        )
                        row = cur.fetchone()
                        if row:
                            try:
                                payload = json.loads(row["payload"])
                                await publish_event(row["event_type"], payload)
                                cur.execute(
                                    "UPDATE outbox_events SET status='PUBLISHED', attempts=attempts+1, published_at=CURRENT_TIMESTAMP WHERE id=%s",
                                    (row["id"],),
                                )
                            except Exception:
                                cur.execute(
                                    "UPDATE outbox_events SET attempts=attempts+1, status='NEW' WHERE id=%s",
                                    (row["id"],),
                                )
                    db.commit()
                finally:
                    db.close()
            await asyncio.sleep(0.5)
        except asyncio.CancelledError:
            raise
        except Exception:
            await asyncio.sleep(1)


if __name__ == "__main__":
    asyncio.run(outbox_relay())
