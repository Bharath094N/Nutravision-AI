"""Application settings loaded strictly from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]
BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Central configuration for NutriVision AI backend."""

    model_config = SettingsConfigDict(
        env_file=[str(ROOT_DIR / ".env"), str(BACKEND_DIR / ".env")],
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    APP_NAME: str = "NutriVision AI"
    APP_ENV: Literal["development", "staging", "production", "test"] = "development"
    DEBUG: bool = False
    LOG_LEVEL: str = "INFO"
    API_V1_PREFIX: str = "/api/v1"
    BACKEND_PUBLIC_URL: str = ""
    TRUSTED_PROXY_IPS: str = "127.0.0.1"

    # MongoDB
    MONGODB_URI: str = "mongodb://127.0.0.1:27017"
    MONGODB_DB_NAME: str = "nutrivision_db"

    # JWT & Cookies
    JWT_SECRET_KEY: str = Field(default="dev-only-insecure-change-in-production-secret-key-64chars-min")
    JWT_REFRESH_SECRET_KEY: str = Field(default="dev-only-insecure-change-in-production-refresh-key-64chars")
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: Literal["lax", "strict", "none"] = "lax"
    COOKIE_DOMAIN: str = ""

    # Separate cookie namespaces prevent localhost cross-port session collision
    USER_ACCESS_COOKIE: str = "nv_user_access"
    USER_REFRESH_COOKIE: str = "nv_user_refresh"
    USER_CSRF_COOKIE: str = "nv_user_csrf"
    ADMIN_ACCESS_COOKIE: str = "nv_admin_access"
    ADMIN_REFRESH_COOKIE: str = "nv_admin_refresh"
    ADMIN_CSRF_COOKIE: str = "nv_admin_csrf"

    # Protected Admin Bootstrap
    ADMIN_BOOTSTRAP_SECRET: str = ""
    REQUIRE_EMAIL_VERIFICATION: bool = False
    MOBILE_APP_SCHEME: str = "nutrivision"

    # CORS
    USER_PORTAL_ORIGIN: str = "http://localhost:3000"
    ADMIN_PORTAL_ORIGIN: str = "http://localhost:3001"
    ALLOWED_ORIGINS: str = (
        "http://localhost:3000,http://localhost:3001,http://localhost:8081,"
        "http://127.0.0.1:3000,http://127.0.0.1:3001,http://127.0.0.1:8081"
    )

    # Optional SMTP Email Delivery (Password Reset & Email Verification)
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    EMAIL_FROM: str = ""
    SMTP_USE_TLS: bool = True

    # AI Providers
    AI_PRIMARY_PROVIDER: Literal["gemini", "openai"] = "gemini"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"
    AI_FALLBACK_PROVIDER: Literal["openai", "gemini", "none"] = "openai"
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    ENABLE_DEMO_AI_FALLBACK: bool = False

    # External Nutrition APIs
    USDA_FDC_API_KEY: str = ""
    EDAMAM_APP_ID: str = ""
    EDAMAM_APP_KEY: str = ""
    OPEN_FOOD_FACTS_USER_AGENT: str = "NutriVisionAI/1.0"

    # Image Storage
    IMAGE_STORAGE_PROVIDER: Literal["local_private", "mongodb", "cloudinary", "s3"] = "local_private"
    AUTO_SEED_ON_EMPTY: bool = True
    LOCAL_STORAGE_DIR: str = str(BACKEND_DIR / "storage" / "food_images")
    MAX_IMAGE_SIZE_BYTES: int = 10 * 1024 * 1024  # 10 MB

    CLOUDINARY_CLOUD_NAME: str = ""
    CLOUDINARY_API_KEY: str = ""
    CLOUDINARY_API_SECRET: str = ""
    CLOUDINARY_FOLDER: str = "nutrivision/private_scans"

    AWS_ACCESS_KEY_ID: str = ""
    AWS_SECRET_ACCESS_KEY: str = ""
    AWS_REGION: str = "ap-south-1"
    AWS_S3_BUCKET: str = ""

    # Security Rate Limits
    LOGIN_RATE_LIMIT_MAX_ATTEMPTS: int = 10
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: int = 300

    @computed_field
    @property
    def cors_origins_list(self) -> list[str]:
        origins = [o.strip() for o in self.ALLOWED_ORIGINS.split(",") if o.strip()]
        for extra in (self.USER_PORTAL_ORIGIN, self.ADMIN_PORTAL_ORIGIN):
            if extra and extra not in origins:
                origins.append(extra)
        if self.APP_ENV == "production":
            origins = [
                o
                for o in origins
                if not any(local in o.lower() for local in ("localhost", "127.0.0.1", "0.0.0.0"))
            ]
        return origins


@lru_cache
def get_settings() -> Settings:
    """Return cached Settings instance."""
    return Settings()
