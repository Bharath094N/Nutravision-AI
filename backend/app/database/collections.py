"""Canonical collection names, JSON Schema validators, and indexes for nutrivision_db."""

from pymongo import ASCENDING, DESCENDING, TEXT, IndexModel


class Collections:
    USERS = "users"
    USER_PROFILES = "user_profiles"
    USER_PREFERENCES = "user_preferences"
    NUTRITION_GOALS = "nutrition_goals"
    WEIGHT_LOGS = "weight_logs"
    FOODS = "foods"
    NUTRIENTS = "nutrients"
    FOOD_NUTRIENTS = "food_nutrients"
    FOOD_CATEGORIES = "food_categories"
    MEALS = "meals"
    FOOD_SCANS = "food_scans"
    FOOD_IMAGES = "food_images"
    AI_ANALYSES = "ai_analyses"
    RECIPES = "recipes"
    RECIPE_INGREDIENTS = "recipe_ingredients"
    MEAL_PLANS = "meal_plans"
    RECOMMENDATIONS = "recommendations"
    DAILY_SUMMARIES = "daily_summaries"
    WEEKLY_REPORTS = "weekly_reports"
    WATER_LOGS = "water_logs"
    BARCODE_PRODUCTS = "barcode_products"
    ALLERGENS = "allergens"
    AI_CONFIGURATIONS = "ai_configurations"
    API_USAGE_LOGS = "api_usage_logs"
    ADMIN_ACTIVITY_LOGS = "admin_activity_logs"
    NOTIFICATIONS = "notifications"
    SUPPORT_REQUESTS = "support_requests"
    AI_SCAN_LOGS = "ai_scan_logs"
    # Fitness & Workout Module
    EXERCISES = "exercises"
    EXERCISE_CATEGORIES = "exercise_categories"
    EXERCISE_MEDIA = "exercise_media"
    EXERCISE_ANIMATIONS = "exercise_animations"
    WORKOUT_PLANS = "workout_plans"
    WEEKLY_WORKOUT_SCHEDULES = "weekly_workout_schedules"
    WORKOUT_EXERCISES = "workout_exercises"
    DAILY_WORKOUT_SESSIONS = "daily_workout_sessions"
    USER_WORKOUT_ASSIGNMENTS = "user_workout_assignments"
    WORKOUT_COMPLETIONS = "workout_completions"
    EXERCISE_PROGRESS = "exercise_progress"
    WORKOUT_FEEDBACK = "workout_feedback"
    FITNESS_GOALS = "fitness_goals"
    WORKOUT_ANALYTICS = "workout_analytics"
    WORKOUTS = "workouts"
    AI_CONVERSATIONS = "ai_conversations"
    REFRESH_TOKENS = "refresh_tokens"
    STORED_ASSETS = "stored_assets"


ALL_COLLECTIONS: list[str] = [
    Collections.USERS,
    Collections.USER_PROFILES,
    Collections.USER_PREFERENCES,
    Collections.NUTRITION_GOALS,
    Collections.WEIGHT_LOGS,
    Collections.FOODS,
    Collections.NUTRIENTS,
    Collections.FOOD_NUTRIENTS,
    Collections.FOOD_CATEGORIES,
    Collections.MEALS,
    Collections.FOOD_SCANS,
    Collections.FOOD_IMAGES,
    Collections.AI_ANALYSES,
    Collections.RECIPES,
    Collections.RECIPE_INGREDIENTS,
    Collections.MEAL_PLANS,
    Collections.RECOMMENDATIONS,
    Collections.DAILY_SUMMARIES,
    Collections.WEEKLY_REPORTS,
    Collections.WATER_LOGS,
    Collections.BARCODE_PRODUCTS,
    Collections.ALLERGENS,
    Collections.AI_CONFIGURATIONS,
    Collections.API_USAGE_LOGS,
    Collections.ADMIN_ACTIVITY_LOGS,
    Collections.NOTIFICATIONS,
    Collections.SUPPORT_REQUESTS,
    Collections.AI_SCAN_LOGS,
    Collections.EXERCISES,
    Collections.EXERCISE_CATEGORIES,
    Collections.EXERCISE_MEDIA,
    Collections.EXERCISE_ANIMATIONS,
    Collections.WORKOUT_PLANS,
    Collections.WEEKLY_WORKOUT_SCHEDULES,
    Collections.WORKOUT_EXERCISES,
    Collections.DAILY_WORKOUT_SESSIONS,
    Collections.USER_WORKOUT_ASSIGNMENTS,
    Collections.WORKOUT_COMPLETIONS,
    Collections.EXERCISE_PROGRESS,
    Collections.WORKOUT_FEEDBACK,
    Collections.FITNESS_GOALS,
    Collections.WORKOUT_ANALYTICS,
    Collections.WORKOUTS,
    Collections.AI_CONVERSATIONS,
    Collections.REFRESH_TOKENS,
    Collections.STORED_ASSETS,
]


COLLECTION_VALIDATORS: dict[str, dict] = {
    Collections.USERS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["email", "password_hash", "full_name", "role", "status", "created_at"],
            "properties": {
                "email": {"bsonType": "string"},
                "password_hash": {"bsonType": "string"},
                "full_name": {"bsonType": "string"},
                "role": {"enum": ["user", "admin", "staff_reviewer"]},
                "status": {"enum": ["active", "suspended", "deleted"]},
            },
        }
    },
    Collections.USER_PROFILES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.USER_PREFERENCES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.NUTRITION_GOALS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "daily_calories", "is_active"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "daily_calories": {"bsonType": ["double", "int"]},
                "is_active": {"bsonType": "bool"},
            },
        }
    },
    Collections.WEIGHT_LOGS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "weight_kg", "logged_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "weight_kg": {"bsonType": ["double", "int"]},
            },
        }
    },
    Collections.FOODS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "category_name", "diet_classification", "source", "verification_status", "is_published"],
            "properties": {
                "name": {"bsonType": "string"},
                "diet_classification": {"enum": ["vegetarian", "vegan", "eggetarian", "non_vegetarian"]},
                "verification_status": {"enum": ["verified", "pending_review", "draft", "rejected"]},
                "is_published": {"bsonType": "bool"},
            },
        }
    },
    Collections.NUTRIENTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["code", "name", "group", "unit"],
            "properties": {
                "code": {"bsonType": "string"},
                "name": {"bsonType": "string"},
                "group": {"enum": ["macronutrient", "fat_subtype", "vitamin", "mineral"]},
                "unit": {"bsonType": "string"},
            },
        }
    },
    Collections.FOOD_NUTRIENTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["food_id", "nutrient_code", "unit"],
            "properties": {
                "food_id": {"bsonType": "objectId"},
                "nutrient_code": {"bsonType": "string"},
                "amount_per_100g": {"bsonType": ["double", "int", "null"]},
            },
        }
    },
    Collections.FOOD_CATEGORIES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "slug", "is_active"],
            "properties": {
                "name": {"bsonType": "string"},
                "slug": {"bsonType": "string"},
                "is_active": {"bsonType": "bool"},
            },
        }
    },
    Collections.MEALS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "meal_type", "date_str", "items", "total_nutrition", "status"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "meal_type": {"enum": ["breakfast", "lunch", "dinner", "snacks"]},
                "date_str": {"bsonType": "string"},
                "status": {"enum": ["confirmed", "draft"]},
            },
        }
    },
    Collections.FOOD_SCANS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "status", "created_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "status": {
                    "enum": [
                        "pending",
                        "analyzing",
                        "completed",
                        "low_confidence",
                        "failed",
                        "confirmed",
                        "flagged_for_review",
                    ]
                },
            },
        }
    },
    Collections.FOOD_IMAGES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "storage_provider", "storage_key", "processing_status"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "storage_provider": {"enum": ["local_private", "cloudinary", "s3"]},
            },
        }
    },
    Collections.AI_ANALYSES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["scan_id", "user_id", "provider", "status", "created_at"],
            "properties": {
                "scan_id": {"bsonType": "objectId"},
                "user_id": {"bsonType": "objectId"},
                "status": {"enum": ["success", "failed", "timeout"]},
            },
        }
    },
    Collections.RECIPES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["title", "servings", "is_published"],
            "properties": {
                "title": {"bsonType": "string"},
                "servings": {"bsonType": ["int", "double"]},
                "is_published": {"bsonType": "bool"},
            },
        }
    },
    Collections.RECIPE_INGREDIENTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["recipe_id", "food_id", "weight_grams"],
            "properties": {
                "recipe_id": {"bsonType": "objectId"},
                "food_id": {"bsonType": "objectId"},
                "weight_grams": {"bsonType": ["double", "int"]},
            },
        }
    },
    Collections.MEAL_PLANS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "start_date", "days"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "days": {"bsonType": "array"},
            },
        }
    },
    Collections.RECOMMENDATIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "type", "title"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "title": {"bsonType": "string"},
            },
        }
    },
    Collections.DAILY_SUMMARIES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "date_str", "total_nutrition"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "date_str": {"bsonType": "string"},
            },
        }
    },
    Collections.WEEKLY_REPORTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "week_start", "week_end"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "week_start": {"bsonType": "string"},
            },
        }
    },
    Collections.WATER_LOGS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "amount_ml", "date_str"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "amount_ml": {"bsonType": ["int", "double"]},
            },
        }
    },
    Collections.BARCODE_PRODUCTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["barcode", "product_name"],
            "properties": {
                "barcode": {"bsonType": "string"},
                "product_name": {"bsonType": "string"},
            },
        }
    },
    Collections.ALLERGENS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["code", "name"],
            "properties": {
                "code": {"bsonType": "string"},
                "name": {"bsonType": "string"},
            },
        }
    },
    Collections.AI_CONFIGURATIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["config_key", "primary_provider", "model_name"],
            "properties": {
                "config_key": {"bsonType": "string"},
                "primary_provider": {"enum": ["gemini", "openai"]},
                "model_name": {"bsonType": "string"},
            },
        }
    },
    Collections.API_USAGE_LOGS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["service", "success", "created_at"],
            "properties": {
                "service": {"bsonType": "string"},
                "success": {"bsonType": "bool"},
            },
        }
    },
    Collections.ADMIN_ACTIVITY_LOGS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["admin_id", "action", "resource_type", "created_at"],
            "properties": {
                "admin_id": {"bsonType": "objectId"},
                "action": {"bsonType": "string"},
                "resource_type": {"bsonType": "string"},
            },
        }
    },
    Collections.NOTIFICATIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["title", "message", "created_at"],
            "properties": {
                "title": {"bsonType": "string"},
                "message": {"bsonType": "string"},
            },
        }
    },
    Collections.SUPPORT_REQUESTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "subject", "message", "status"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "status": {"enum": ["open", "in_progress", "resolved", "closed"]},
            },
        }
    },
    Collections.AI_SCAN_LOGS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "event_type", "created_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "event_type": {"bsonType": "string"},
            },
        }
    },
    Collections.EXERCISES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "difficulty", "is_published"],
            "properties": {
                "name": {"bsonType": "string"},
                "difficulty": {"enum": ["beginner", "intermediate", "advanced"]},
                "is_published": {"bsonType": "bool"},
            },
        }
    },
    Collections.EXERCISE_CATEGORIES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "slug", "is_active"],
            "properties": {
                "name": {"bsonType": "string"},
                "slug": {"bsonType": "string"},
                "is_active": {"bsonType": "bool"},
            },
        }
    },
    Collections.EXERCISE_MEDIA: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["media_type", "storage_provider", "storage_key"],
            "properties": {
                "media_type": {"enum": ["image", "video", "model_3d"]},
            },
        }
    },
    Collections.EXERCISE_ANIMATIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["name", "clip_key", "source_type", "status"],
            "properties": {
                "clip_key": {"bsonType": "string"},
                "source_type": {"enum": ["procedural_rig", "glb_asset"]},
                "status": {"enum": ["active", "placeholder", "draft"]},
            },
        }
    },
    Collections.WORKOUT_PLANS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["title", "is_published"],
            "properties": {
                "title": {"bsonType": "string"},
                "is_published": {"bsonType": "bool"},
            },
        }
    },
    Collections.WEEKLY_WORKOUT_SCHEDULES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["plan_id", "day_of_week", "day_index"],
            "properties": {
                "plan_id": {"bsonType": "objectId"},
                "day_of_week": {"enum": ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]},
            },
        }
    },
    Collections.WORKOUT_EXERCISES: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["plan_id", "schedule_id", "exercise_id", "sets"],
            "properties": {
                "plan_id": {"bsonType": "objectId"},
                "schedule_id": {"bsonType": "objectId"},
                "exercise_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.DAILY_WORKOUT_SESSIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "date_str", "status"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "status": {"enum": ["in_progress", "paused", "completed", "skipped"]},
            },
        }
    },
    Collections.USER_WORKOUT_ASSIGNMENTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "plan_id", "is_active"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "plan_id": {"bsonType": "objectId"},
                "is_active": {"bsonType": "bool"},
            },
        }
    },
    Collections.WORKOUT_COMPLETIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "session_id", "date_str"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "session_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.EXERCISE_PROGRESS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "session_id", "exercise_id"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "session_id": {"bsonType": "objectId"},
                "exercise_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.WORKOUT_FEEDBACK: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "session_id"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "session_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.FITNESS_GOALS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "goal_type"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.WORKOUT_ANALYTICS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "week_start"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
            },
        }
    },
    Collections.WORKOUTS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "workout_name", "exercise_name", "workout_date", "created_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "workout_name": {"bsonType": "string"},
                "exercise_name": {"bsonType": "string"},
                "workout_date": {"bsonType": "string"},
            },
        }
    },
    Collections.AI_CONVERSATIONS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "question", "answer", "created_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "question": {"bsonType": "string"},
                "answer": {"bsonType": "string"},
            },
        }
    },
    Collections.REFRESH_TOKENS: {
        "$jsonSchema": {
            "bsonType": "object",
            "required": ["user_id", "jti", "token_hash", "portal", "expires_at"],
            "properties": {
                "user_id": {"bsonType": "objectId"},
                "jti": {"bsonType": "string"},
                "token_hash": {"bsonType": "string"},
                "portal": {"enum": ["user", "admin"]},
            },
        }
    },
}


COLLECTION_INDEXES: dict[str, list[IndexModel]] = {
    Collections.USERS: [
        IndexModel([("email", ASCENDING)], unique=True, name="idx_users_email_unique"),
        IndexModel([("role", ASCENDING), ("status", ASCENDING)], name="idx_users_role_status"),
        IndexModel([("created_at", DESCENDING)], name="idx_users_created_at"),
    ],
    Collections.USER_PROFILES: [
        IndexModel([("user_id", ASCENDING)], unique=True, name="idx_profiles_user_id"),
    ],
    Collections.USER_PREFERENCES: [
        IndexModel([("user_id", ASCENDING)], unique=True, name="idx_prefs_user_id"),
    ],
    Collections.NUTRITION_GOALS: [
        IndexModel([("user_id", ASCENDING), ("is_active", DESCENDING)], name="idx_goals_user_active"),
    ],
    Collections.WEIGHT_LOGS: [
        IndexModel([("user_id", ASCENDING), ("logged_at", DESCENDING)], name="idx_weight_user_date"),
    ],
    Collections.FOODS: [
        IndexModel([("name", TEXT), ("aliases", TEXT), ("category_name", TEXT)], name="idx_foods_text_search"),
        IndexModel([("name", ASCENDING)], name="idx_foods_name"),
        IndexModel([("category_id", ASCENDING)], name="idx_foods_category_id"),
        IndexModel([("category_name", ASCENDING), ("is_published", ASCENDING)], name="idx_foods_cat_published"),
        IndexModel([("source", ASCENDING), ("external_source_id", ASCENDING)], name="idx_foods_source_ext_id"),
        IndexModel([("diet_classification", ASCENDING), ("cuisine", ASCENDING)], name="idx_foods_diet_cuisine"),
        IndexModel([("updated_at", DESCENDING)], name="idx_foods_updated_v2"),
        IndexModel([("is_published", ASCENDING), ("verification_status", ASCENDING), ("name", ASCENDING)], name="idx_foods_pub_ver_name_v2"),
    ],
    Collections.NUTRIENTS: [
        IndexModel([("code", ASCENDING)], unique=True, name="idx_nutrients_code_unique"),
        IndexModel([("group", ASCENDING), ("display_order", ASCENDING)], name="idx_nutrients_group_order"),
    ],
    Collections.FOOD_NUTRIENTS: [
        IndexModel([("food_id", ASCENDING), ("nutrient_code", ASCENDING)], unique=True, name="idx_food_nutrients_unique"),
        IndexModel([("nutrient_code", ASCENDING)], name="idx_food_nutrients_code"),
    ],
    Collections.FOOD_CATEGORIES: [
        IndexModel([("slug", ASCENDING)], unique=True, name="idx_categories_slug_unique"),
        IndexModel([("display_order", ASCENDING)], name="idx_categories_order"),
    ],
    Collections.MEALS: [
        IndexModel([("user_id", ASCENDING), ("date_str", DESCENDING)], name="idx_meals_user_date"),
        IndexModel([("user_id", ASCENDING), ("consumed_at", DESCENDING)], name="idx_meals_user_consumed"),
        IndexModel([("user_id", ASCENDING), ("status", ASCENDING)], name="idx_meals_user_status"),
    ],
    Collections.FOOD_SCANS: [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_scans_user_created"),
        IndexModel([("status", ASCENDING), ("admin_review_status", ASCENDING)], name="idx_scans_status_review"),
    ],
    Collections.FOOD_IMAGES: [
        IndexModel([("user_id", ASCENDING), ("uploaded_at", DESCENDING)], name="idx_images_user_uploaded"),
        IndexModel([("scan_id", ASCENDING)], name="idx_images_scan_id"),
        IndexModel([("meal_id", ASCENDING)], name="idx_images_meal_id"),
    ],
    Collections.AI_ANALYSES: [
        IndexModel([("scan_id", ASCENDING)], name="idx_ai_analyses_scan_id"),
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_ai_analyses_user_created"),
        IndexModel([("status", ASCENDING), ("provider", ASCENDING)], name="idx_ai_analyses_status_provider"),
        IndexModel([("sha256", ASCENDING), ("user_id", ASCENDING), ("scan_mode", ASCENDING), ("status", ASCENDING)], name="idx_ai_analyses_sha256_cache_v2"),
    ],
    Collections.RECIPES: [
        IndexModel([("slug", ASCENDING)], unique=True, name="idx_recipes_slug_unique"),
        IndexModel([("category", ASCENDING), ("cuisine", ASCENDING), ("is_published", ASCENDING)], name="idx_recipes_cat_cuisine_pub"),
        IndexModel([("popularity_score", DESCENDING)], name="idx_recipes_popularity"),
    ],
    Collections.RECIPE_INGREDIENTS: [
        IndexModel([("recipe_id", ASCENDING), ("order_index", ASCENDING)], name="idx_recipe_ingredients_recipe"),
        IndexModel([("food_id", ASCENDING)], name="idx_recipe_ingredients_food"),
    ],
    Collections.MEAL_PLANS: [
        IndexModel([("user_id", ASCENDING), ("start_date", DESCENDING)], name="idx_meal_plans_user_start"),
    ],
    Collections.RECOMMENDATIONS: [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_recommendations_user_created"),
    ],
    Collections.DAILY_SUMMARIES: [
        IndexModel([("user_id", ASCENDING), ("date_str", DESCENDING)], unique=True, name="idx_daily_summary_user_date_unique"),
    ],
    Collections.WEEKLY_REPORTS: [
        IndexModel([("user_id", ASCENDING), ("week_start", DESCENDING)], unique=True, name="idx_weekly_reports_user_week_unique"),
    ],
    Collections.WATER_LOGS: [
        IndexModel([("user_id", ASCENDING), ("date_str", DESCENDING)], name="idx_water_logs_user_date"),
    ],
    Collections.BARCODE_PRODUCTS: [
        IndexModel([("barcode", ASCENDING)], unique=True, name="idx_barcode_unique"),
        IndexModel([("food_id", ASCENDING)], name="idx_barcode_food_id"),
    ],
    Collections.ALLERGENS: [
        IndexModel([("code", ASCENDING)], unique=True, name="idx_allergens_code_unique"),
    ],
    Collections.AI_CONFIGURATIONS: [
        IndexModel([("config_key", ASCENDING)], unique=True, name="idx_ai_config_key_unique"),
    ],
    Collections.API_USAGE_LOGS: [
        IndexModel([("created_at", DESCENDING)], name="idx_api_usage_created"),
        IndexModel([("service", ASCENDING), ("success", ASCENDING)], name="idx_api_usage_service_success"),
        IndexModel([("user_id", ASCENDING)], name="idx_api_usage_user"),
        IndexModel([("success", ASCENDING), ("created_at", DESCENDING)], name="idx_api_usage_succ_created_v2"),
    ],
    Collections.ADMIN_ACTIVITY_LOGS: [
        IndexModel([("created_at", DESCENDING)], name="idx_audit_created_at"),
        IndexModel([("admin_id", ASCENDING), ("created_at", DESCENDING)], name="idx_audit_admin_created"),
        IndexModel([("resource_type", ASCENDING)], name="idx_audit_resource"),
    ],
    Collections.NOTIFICATIONS: [
        IndexModel([("recipient_user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_notifications_user_created"),
        IndexModel([("target_role", ASCENDING), ("created_at", DESCENDING)], name="idx_notifications_role_created"),
    ],
    Collections.SUPPORT_REQUESTS: [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_support_user_created"),
        IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="idx_support_status_created"),
    ],
    Collections.AI_SCAN_LOGS: [
        IndexModel([("scan_id", ASCENDING), ("created_at", DESCENDING)], name="idx_scan_logs_scan"),
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_scan_logs_user"),
        IndexModel([("event_type", ASCENDING)], name="idx_scan_logs_event"),
    ],
    Collections.EXERCISES: [
        IndexModel([("slug", ASCENDING)], unique=True, name="idx_exercises_slug_unique"),
        IndexModel([("category_name", ASCENDING), ("is_published", ASCENDING)], name="idx_exercises_cat_pub"),
        IndexModel([("target_muscles", ASCENDING)], name="idx_exercises_muscles"),
        IndexModel([("category", ASCENDING), ("is_published", ASCENDING)], name="idx_exercises_category_pub_v2"),
        IndexModel([("muscle_groups", ASCENDING)], name="idx_exercises_muscle_groups_v2"),
    ],
    Collections.EXERCISE_CATEGORIES: [
        IndexModel([("slug", ASCENDING)], unique=True, name="idx_ex_cat_slug_unique"),
    ],
    Collections.EXERCISE_MEDIA: [
        IndexModel([("exercise_id", ASCENDING)], name="idx_ex_media_exercise"),
    ],
    Collections.EXERCISE_ANIMATIONS: [
        IndexModel([("clip_key", ASCENDING)], name="idx_ex_anim_clip"),
        IndexModel([("exercise_id", ASCENDING)], name="idx_ex_anim_exercise"),
    ],
    Collections.WORKOUT_PLANS: [
        IndexModel([("is_published", ASCENDING), ("updated_at", DESCENDING)], name="idx_workout_plans_pub"),
        IndexModel([("target_user_id", ASCENDING)], name="idx_workout_plans_target_user"),
        IndexModel([("owner_user_id", ASCENDING)], name="idx_workout_plans_owner_v2"),
        IndexModel([("is_published", ASCENDING), ("is_personalized", ASCENDING), ("is_default", ASCENDING), ("updated_at", DESCENDING)], name="idx_workout_plans_feed_v2"),
    ],
    Collections.WEEKLY_WORKOUT_SCHEDULES: [
        IndexModel([("plan_id", ASCENDING), ("day_index", ASCENDING)], unique=True, name="idx_weekly_sched_plan_day"),
    ],
    Collections.WORKOUT_EXERCISES: [
        IndexModel([("schedule_id", ASCENDING), ("order_index", ASCENDING)], name="idx_workout_ex_sched_order"),
        IndexModel([("plan_id", ASCENDING)], name="idx_workout_ex_plan"),
    ],
    Collections.DAILY_WORKOUT_SESSIONS: [
        IndexModel([("user_id", ASCENDING), ("date_str", DESCENDING)], name="idx_workout_sess_user_date"),
        IndexModel([("user_id", ASCENDING), ("status", ASCENDING)], name="idx_workout_sess_user_status"),
    ],
    Collections.USER_WORKOUT_ASSIGNMENTS: [
        IndexModel([("user_id", ASCENDING), ("is_active", DESCENDING)], name="idx_workout_assign_user_active"),
        IndexModel([("plan_id", ASCENDING)], name="idx_workout_assign_plan"),
    ],
    Collections.WORKOUT_COMPLETIONS: [
        IndexModel([("user_id", ASCENDING), ("date_str", DESCENDING)], name="idx_workout_comp_user_date"),
        IndexModel([("session_id", ASCENDING)], unique=True, name="idx_workout_comp_session"),
    ],
    Collections.EXERCISE_PROGRESS: [
        IndexModel([("user_id", ASCENDING), ("exercise_id", ASCENDING), ("logged_at", DESCENDING)], name="idx_ex_prog_user_ex"),
    ],
    Collections.WORKOUT_FEEDBACK: [
        IndexModel([("session_id", ASCENDING)], name="idx_workout_fb_session"),
    ],
    Collections.FITNESS_GOALS: [
        IndexModel([("user_id", ASCENDING), ("is_active", DESCENDING)], name="idx_fitness_goals_user"),
    ],
    Collections.WORKOUT_ANALYTICS: [
        IndexModel([("user_id", ASCENDING), ("week_start", DESCENDING)], unique=True, name="idx_workout_analytics_user_week"),
    ],
    Collections.WORKOUTS: [
        IndexModel([("user_id", ASCENDING), ("workout_date", DESCENDING)], name="idx_workouts_user_date"),
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_workouts_user_created"),
    ],
    Collections.AI_CONVERSATIONS: [
        IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="idx_ai_conv_user_created"),
    ],
    Collections.REFRESH_TOKENS: [
        IndexModel([("jti", ASCENDING)], unique=True, name="idx_refresh_jti_unique"),
        IndexModel([("user_id", ASCENDING), ("revoked_at", ASCENDING)], name="idx_refresh_user_revoked"),
        IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0, name="idx_refresh_expires_ttl"),
    ],
    Collections.STORED_ASSETS: [
        IndexModel([("storage_key", ASCENDING)], unique=True, name="idx_stored_assets_key_unique"),
        IndexModel([("created_at", DESCENDING)], name="idx_stored_assets_created"),
    ],
}
