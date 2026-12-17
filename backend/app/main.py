"""NutriVision AI FastAPI Application Entrypoint."""

from contextlib import asynccontextmanager
import logging
import time

from fastapi import FastAPI, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from pymongo.errors import DuplicateKeyError, PyMongoError, WriteError

from app.api.v1 import (
    admin_ai_config,
    admin_auth,
    admin_categories,
    admin_dashboard,
    admin_fitness,
    admin_foods,
    admin_nutrients,
    admin_ops,
    admin_recipes,
    admin_scans,
    admin_users,
    analytics,
    assistant,
    auth,
    fitness,
    foods,
    meal_plans,
    meals,
    nutrition,
    progress,
    recipes,
    scans,
    users,
    water,
    workouts,
)
from app.core.config import get_settings
from app.core.sanitize import SecretRedactingFilter, sanitize_sensitive_text
from app.database.collections import Collections
from app.database.mongodb import MongoDBManager
from app.database.schema_init import ensure_collections_and_indexes
from app.database.seed_nutrition import seed_nutrition_into_db

logger = logging.getLogger(__name__)


def _configure_logging(level_name: str) -> None:
    level = getattr(logging, level_name.upper(), logging.INFO)
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
    )
    redactor = SecretRedactingFilter()
    root_logger = logging.getLogger()
    if not any(isinstance(f, SecretRedactingFilter) for f in root_logger.filters):
        root_logger.addFilter(redactor)
    for handler in root_logger.handlers:
        if not any(isinstance(f, SecretRedactingFilter) for f in handler.filters):
            handler.addFilter(redactor)


def _validate_production_secrets(settings) -> None:
    if settings.APP_ENV not in ("production", "staging"):
        return
    insecure_prefixes = ("dev-only-insecure", "CHANGE_ME")
    if settings.JWT_SECRET_KEY.startswith(insecure_prefixes) or len(settings.JWT_SECRET_KEY) < 32:
        raise RuntimeError(f"{settings.APP_ENV} startup refused: JWT_SECRET_KEY must be a strong 32+ char secret.")
    if settings.JWT_REFRESH_SECRET_KEY.startswith(insecure_prefixes) or len(settings.JWT_REFRESH_SECRET_KEY) < 32:
        raise RuntimeError(f"{settings.APP_ENV} startup refused: JWT_REFRESH_SECRET_KEY must be a strong 32+ char secret.")
    if settings.JWT_SECRET_KEY == settings.JWT_REFRESH_SECRET_KEY:
        raise RuntimeError(f"{settings.APP_ENV} startup refused: JWT_SECRET_KEY and JWT_REFRESH_SECRET_KEY must differ.")
    if settings.APP_ENV == "production":
        if not settings.MONGODB_URI.strip():
            raise RuntimeError("production startup refused: MONGODB_URI must be configured.")
        if settings.DEBUG:
            raise RuntimeError("production startup refused: DEBUG must be false in production.")
        if settings.COOKIE_SAMESITE == "none" and not settings.COOKIE_SECURE:
            raise RuntimeError("production startup refused: COOKIE_SECURE must be true when COOKIE_SAMESITE=none.")
        if settings.IMAGE_STORAGE_PROVIDER == "cloudinary" and not (
            settings.CLOUDINARY_CLOUD_NAME and settings.CLOUDINARY_API_KEY and settings.CLOUDINARY_API_SECRET
        ):
            raise RuntimeError("production startup refused: Cloudinary credentials are required when IMAGE_STORAGE_PROVIDER=cloudinary.")
        if settings.IMAGE_STORAGE_PROVIDER == "s3" and not (
            settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY and settings.AWS_S3_BUCKET
        ):
            raise RuntimeError("production startup refused: AWS S3 credentials are required when IMAGE_STORAGE_PROVIDER=s3.")
        if any(host in settings.MONGODB_URI.lower() for host in ("127.0.0.1", "localhost")):
            logger.warning("MONGODB_URI uses localhost/127.0.0.1 while APP_ENV=production.")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    _configure_logging(settings.LOG_LEVEL)
    _validate_production_secrets(settings)
    db = await MongoDBManager.connect()
    try:
        summary = await ensure_collections_and_indexes(db, apply_coll_mod=False)
        logger.info("MongoDB schema initialized: %s", summary)
        if settings.AUTO_SEED_ON_EMPTY and settings.APP_ENV != "test":
            has_nutrients = await db[Collections.NUTRIENTS].find_one({}, {"_id": 1})
            has_exercises = await db[Collections.EXERCISES].find_one({}, {"_id": 1})
            if has_nutrients is None or has_exercises is None:
                seeded = await seed_nutrition_into_db(db)
                logger.info("Auto-seeded empty MongoDB catalog: %s", seeded)
    except Exception as exc:
        logger.warning("Schema/seed initialization check skipped/warned: %s", sanitize_sensitive_text(exc, 200))
    yield
    await MongoDBManager.close()


def create_app() -> FastAPI:
    settings = get_settings()
    is_prod = settings.APP_ENV == "production"
    app = FastAPI(
        title=f"{settings.APP_NAME} API",
        version="2.0.0",
        description="Centralized FastAPI + PyMongo Async backend for NutriVision AI User & Admin Portals.",
        lifespan=lifespan,
        docs_url=None if is_prod else "/docs",
        redoc_url=None if is_prod else "/redoc",
        openapi_url=None if is_prod else "/openapi.json",
    )

    cors_kwargs: dict = {
        "allow_origins": settings.cors_origins_list,
        "allow_credentials": True,
        "allow_methods": ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        "allow_headers": ["Content-Type", "Authorization", "X-CSRF-Token", "X-Client-Type"],
        "expose_headers": ["Retry-After", "X-Process-Time-Ms"],
    }
    if settings.APP_ENV in ("development", "test"):
        cors_kwargs["allow_origin_regex"] = (
            r"^https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|"
            r"172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+)(:\d+)?$"
        )

    app.add_middleware(CORSMiddleware, **cors_kwargs)
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    @app.middleware("http")
    async def security_and_timing_middleware(request: Request, call_next):
        t0 = time.perf_counter()
        response = await call_next(request)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        response.headers["X-Process-Time-Ms"] = f"{elapsed_ms:.2f}"
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(self), microphone=()")
        if is_prod:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response

    @app.exception_handler(PyMongoError)
    async def pymongo_error_handler(request: Request, exc: PyMongoError) -> JSONResponse:
        if isinstance(exc, DuplicateKeyError):
            return JSONResponse(
                status_code=status.HTTP_409_CONFLICT,
                content={"detail": "A record with this unique identifier already exists."},
            )
        if isinstance(exc, WriteError) and (getattr(exc, "code", None) == 121 or "validation" in str(exc).lower()):
            logger.warning("MongoDB schema validation failed on %s: %s", request.url.path, sanitize_sensitive_text(exc, 240))
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"detail": "Submitted record failed database validation rules."},
            )
        logger.error("MongoDB operation error on %s: %s", request.url.path, sanitize_sensitive_text(exc, 300))
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={"detail": "Database service temporarily unavailable."},
        )

    prefix = settings.API_V1_PREFIX

    # Healthcheck
    async def _health_payload() -> dict[str, str]:
        db = MongoDBManager.db
        db_status = "connected" if db is not None else "disconnected"
        if db is not None:
            await db.command("ping")
        return {"status": "ok", "database": db_status, "service": settings.APP_NAME}

    @app.get("/health", tags=["Health"])
    async def health_check() -> dict[str, str]:
        return await _health_payload()

    @app.get(f"{prefix}/health", tags=["Health"])
    async def api_v1_health_check() -> dict[str, str]:
        return await _health_payload()

    @app.get(f"{prefix}/health/ready", tags=["Health"])
    async def readiness_check() -> JSONResponse:
        try:
            db = MongoDBManager.db if MongoDBManager.db is not None else await MongoDBManager.connect()
            await db.command("ping")
            return JSONResponse(
                status_code=status.HTTP_200_OK,
                content={"status": "ready", "database": "connected", "service": settings.APP_NAME, "env": settings.APP_ENV},
            )
        except PyMongoError:
            return JSONResponse(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                content={"status": "not_ready", "database": "disconnected", "service": settings.APP_NAME},
            )

    # User Portal APIs
    app.include_router(auth.router, prefix=prefix)
    app.include_router(users.router, prefix=prefix)
    app.include_router(foods.router, prefix=prefix)
    app.include_router(scans.router, prefix=prefix)
    app.include_router(meals.router, prefix=prefix)
    app.include_router(nutrition.router, prefix=prefix)
    app.include_router(analytics.router, prefix=prefix)
    app.include_router(recipes.router, prefix=prefix)
    app.include_router(meal_plans.router, prefix=prefix)
    app.include_router(assistant.router, prefix=prefix)
    app.include_router(water.router, prefix=prefix)
    app.include_router(progress.router, prefix=prefix)
    app.include_router(fitness.router, prefix=prefix)
    app.include_router(workouts.router, prefix=prefix)

    # Admin Portal APIs
    app.include_router(admin_auth.router, prefix=prefix)
    app.include_router(admin_dashboard.router, prefix=prefix)
    app.include_router(admin_users.router, prefix=prefix)
    app.include_router(admin_foods.router, prefix=prefix)
    app.include_router(admin_nutrients.router, prefix=prefix)
    app.include_router(admin_categories.router, prefix=prefix)
    app.include_router(admin_recipes.router, prefix=prefix)
    app.include_router(admin_scans.router, prefix=prefix)
    app.include_router(admin_ai_config.router, prefix=prefix)
    app.include_router(admin_ops.router, prefix=prefix)
    app.include_router(admin_fitness.router, prefix=prefix)

    return app


app = create_app()
