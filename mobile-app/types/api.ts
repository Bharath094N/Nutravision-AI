export interface UserSummary {
  id: string;
  email: string;
  full_name: string;
  role: string;
  status: string;
  account_status?: string;
  is_verified?: boolean;
  email_verified?: boolean;
  phone?: string | null;
  onboarding_completed: boolean;
}

export interface AuthSessionResponse {
  user: UserSummary;
  csrf_token: string;
  message: string;
  access_token?: string | null;
  refresh_token?: string | null;
  token_type?: string | null;
}

export interface ForgotPasswordResponse {
  message: string;
  expires_in_minutes: number;
  email_delivery_configured?: boolean;
  dev_reset_code?: string | null;
}

export interface EmailVerificationSendResponse {
  message: string;
  expires_in_minutes: number;
  email_delivery_configured: boolean;
  dev_verification_code?: string | null;
}

export interface NutritionSnapshot {
  macronutrients: Record<string, number | null>;
  vitamins: Record<string, number | null>;
  minerals: Record<string, number | null>;
  unavailable_nutrients?: string[];
  partial_nutrients?: string[];
}

export interface DailyNutritionDashboard {
  date_str: string;
  calories_consumed: number;
  calories_target: number;
  calories_remaining: number;
  water_ml: number;
  water_target_ml: number;
  meal_count: number;
  goal: {
    goal_type?: string;
    daily_calories: number;
    protein_g: number;
    carbs_g: number;
    fiber_g: number;
    fat_g: number;
    healthy_fat_g: number;
    water_ml: number;
  };
  total_nutrition: NutritionSnapshot;
  meals_by_type: Record<
    string,
    Array<{
      id: string;
      meal_name: string;
      meal_type?: string;
      total_nutrition: NutritionSnapshot;
    }>
  >;
  gap_insights: Array<{ nutrient: string; message: string; priority: string }>;
  meal_suggestions: Array<{
    recipe_id: string;
    title: string;
    cuisine: string;
    category: string;
    calories: number | null;
    protein: number | null;
    fiber: number | null;
  }>;
  disclaimer: string;
}

export type ScanMode =
  | "quick"
  | "smart_plate"
  | "deep_nutrition"
  | "restaurant"
  | "packaged"
  | "multi_angle"
  | "comparison"
  | "food_label";

export interface DetectedFoodItem {
  detected_name: string;
  confidence: number;
  estimated_grams: number;
  weight_range_g?: number[];
  serving_unit_estimate?: string;
  preparation_method: string;
  cooking_style?: string;
  visible_ingredients?: string[];
  hidden_ingredient_risks?: string[];
  ingredient_candidates?: string[];
  reasoning?: string;
  uncertainties?: string[];
  clarification_question?: string | null;
  bbox_normalized?: number[] | null;
  match_status: string;
  food_id: string | null;
  matched_food_name: string | null;
  source: string | null;
  alternative_matches?: Array<{
    food_id: string | null;
    name: string;
    category_name?: string;
    source?: string;
    calories_per_100g?: number | null;
  }>;
  nutrition_preview: NutritionSnapshot | null;
}

export interface FoodScanDetail {
  id: string;
  image_id: string | null;
  image_ids?: string[];
  scan_mode?: string;
  status: string;
  meal_type_hint: string;
  meal_name_guess: string | null;
  overall_confidence: number;
  warnings: string[];
  clarification_questions?: string[];
  comparison_summary?: string | null;
  quality_report?: {
    quality_score?: number;
    is_blurry?: boolean;
    is_too_dark?: boolean;
    warnings?: string[];
  };
  detected_items: DetectedFoodItem[];
  created_at?: string;
}

export interface FoodRecord {
  id: string;
  name: string;
  category_name: string;
  cuisine?: string;
  diet_classification?: string;
  default_serving_grams?: number;
  source?: string;
  macronutrients_per_100g: Record<string, number | null>;
}

export interface ExerciseAnimationMeta {
  clip_key?: string;
  source_type?: "procedural_rig" | "glb_asset";
  status?: "active" | "placeholder" | "draft";
  model_media_id?: string | null;
  default_camera_view?: "front" | "side" | "three_quarter";
  muscle_highlights?: string[];
}

export interface ExerciseDoc {
  id: string;
  name: string;
  category: string;
  muscle_groups: string[];
  difficulty: string;
  equipment: string;
  instructions: string[];
  posture_cues: string[];
  breathing_guidance: string;
  common_mistakes: string[];
  safety_tips: string[];
  animation_clip_key: string;
  animation?: ExerciseAnimationMeta;
}

export interface DayWorkoutPlan {
  day_of_week: string;
  day_index: number;
  day_label: string;
  title: string;
  focus_area?: string;
  is_today?: boolean;
  is_rest_day?: boolean;
  warmup_notes?: string;
  cooldown_notes?: string;
  estimated_duration_min?: number;
  week_session_status?: string;
  exercises: Array<{
    exercise_id: string;
    sets: number;
    reps: string;
    rest_seconds: number;
    order_index: number;
    section?: string;
    exercise?: ExerciseDoc;
  }>;
}

export interface FitnessDashboardResponse {
  has_plan: boolean;
  assignment_source: string;
  plan: { id: string; title: string; difficulty?: string; description?: string } | null;
  today_date: string;
  today_day_of_week: string;
  today_workout: DayWorkoutPlan | null;
  upcoming_workout: { day_label: string; title: string; focus_area?: string } | null;
  weekly_schedule: DayWorkoutPlan[];
  summary: {
    completed_workouts_week: number;
    scheduled_workouts_week: number;
    missed_workouts_count: number;
    missed_days: string[];
    completion_percentage: number;
    streak_days: number;
    total_duration_min_week: number;
    estimated_calories_burned_week: number;
    estimated_calories_burned_today: number;
    total_lifetime_completions: number;
    calorie_note: string;
  };
  fitness_goal: {
    goal_type: string;
    experience_level: string;
    preferred_days_per_week: number;
    session_duration_min: number;
  } | null;
  recent_completions: Array<{
    id: string;
    date_str: string;
    day_title?: string;
    duration_min: number;
    estimated_calories_burned: number;
    completed_exercises_count: number;
  }>;
}

export interface FormAnalysisResponse {
  exercise_key: string;
  status: "good" | "adjust" | "low_confidence";
  confidence: number;
  tracked_side?: string;
  phase: string;
  joint_angles: Record<string, number>;
  cues: string[];
  warnings: string[];
  alignment_score: number | null;
  limitations_notice: string;
}
