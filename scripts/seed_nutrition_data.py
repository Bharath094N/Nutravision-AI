"""Seed canonical nutrients, allergens, categories, foods, recipes, AI config, and fitness plan."""

import asyncio
import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
sys.path.insert(0, str(BACKEND_DIR))

from app.database.seed_nutrition import (  # noqa: E402, F401
    ALLERGENS,
    CATEGORIES,
    SEED_FOODS,
    seed_all,
    seed_nutrition_into_db,
)

if __name__ == "__main__":
    asyncio.run(seed_all())
