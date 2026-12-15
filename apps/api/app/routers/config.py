from fastapi import APIRouter, Depends
from supabase import Client
from app.auth import get_supabase_admin

router = APIRouter(prefix="/api/config", tags=["config"])


@router.get("/selectors")
def get_selectors(db: Client = Depends(get_supabase_admin)) -> dict[str, dict]:
    res = db.table("remote_selector_configs").select("platform,version,selectors").execute()
    return {
        row["platform"]: {"version": row["version"], "selectors": row["selectors"]}
        for row in (res.data or [])
    }
