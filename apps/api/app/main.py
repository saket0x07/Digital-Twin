from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from app.auth import get_current_user_id
from app.config import get_settings
from app.routers import agent, auth, config, ingest, profile
from app.services.llm_router import warm_local_embedder


@asynccontextmanager
async def lifespan(_app: FastAPI):
    settings = get_settings()
    try:
        warm_local_embedder(settings.embedding_model)
    except Exception:
        pass
    yield


app = FastAPI(title="Digital Twin AI Service", version="0.1.0", lifespan=lifespan)

_origins = [o.strip() for o in get_settings().allowed_origins.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_origins if _origins != ["*"] else [],
    allow_origin_regex=".*" if _origins == ["*"] else None,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.exception_handler(Exception)
async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=500, content={"detail": str(exc)})


app.include_router(auth.router)
app.include_router(profile.router)
app.include_router(ingest.router)
app.include_router(agent.router)
app.include_router(config.router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/me")
def me(user_id: str = Depends(get_current_user_id)) -> dict[str, str]:
    return {"user_id": user_id}
