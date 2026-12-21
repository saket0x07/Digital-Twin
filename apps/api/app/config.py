from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    openrouter_api_key: str = ""
    llm_base_url: str = "https://openrouter.ai/api/v1"
    triage_model: str = "google/gemini-2.5-flash"
    draft_model: str = "google/gemini-2.5-pro"
    vision_model: str = "google/gemini-2.5-pro"
    embedding_model: str = "BAAI/bge-base-en-v1.5"

    tavily_api_key: str = ""
    searxng_base_url: str = "http://localhost:8080"
    jina_reader_base_url: str = "https://r.jina.ai"

    allowed_origins: str = "*"
    rate_limit_per_min: int = 120


@lru_cache
def get_settings() -> Settings:
    return Settings()
