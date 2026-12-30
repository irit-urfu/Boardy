import os

import jwt
from fastapi import HTTPException, Request

_PUBLIC_KEY = None


def public_key():
    global _PUBLIC_KEY
    if _PUBLIC_KEY is None:
        with open(os.getenv("COMMENT_JWT_PUBLIC_KEY", "/keys/comments-public.pem"), encoding="ascii") as key_file:
            _PUBLIC_KEY = key_file.read()
    return _PUBLIC_KEY


def get_current_user(request: Request):
    header = request.headers.get("authorization", "")
    if not header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")

    try:
        payload = jwt.decode(
            header.removeprefix("Bearer "),
            public_key(),
            algorithms=["RS256"],
            issuer=os.getenv("COMMENT_JWT_ISSUER", "boardy-laravel"),
            audience=os.getenv("COMMENT_JWT_AUDIENCE", "boardy-comments"),
        )
        return {"id": int(payload["sub"]), "name": str(payload["name"])}
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError):
        raise HTTPException(status_code=401, detail="Invalid or expired token") from None
