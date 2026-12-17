"""Seed script for Exercise Library, 3D Humanoid Animations, Categories, and Default Weekly Workout Plan."""

import asyncio
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR / "backend"))

from app.database.seed_fitness import (  # noqa: E402, F401
    EXERCISE_CATEGORIES,
    SEED_EXERCISES,
    seed_fitness_into_db,
    seed_fitness_standalone,
)

if __name__ == "__main__":
    asyncio.run(seed_fitness_standalone())
