/**
 * Auto-generated Supabase database types.
 * Re-generate after schema changes with:
 *   npx supabase gen types typescript --local > src/types/database.ts
 *
 * NOTE: Until the local Supabase instance is running, these types are
 * manually maintained. Run `npm run db:types` after starting Docker to sync.
 */
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Database = any

export type _Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string
          display_name: string | null
          avatar_url: string | null
          date_of_birth: string | null
          weight_kg: number | null
          height_cm: number | null
          sport_prefs: string[] | null
          primary_goal: string | null
          training_days: string[] | null
          home_lat: number | null
          home_lng: number | null
          home_label: string | null
          gender: AthleteGender | null
          calc_constant: CalcConstant | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id: string
          display_name?: string | null
          avatar_url?: string | null
          date_of_birth?: string | null
          weight_kg?: number | null
          height_cm?: number | null
          sport_prefs?: string[] | null
          primary_goal?: string | null
          training_days?: string[] | null
          home_lat?: number | null
          home_lng?: number | null
          home_label?: string | null
          gender?: AthleteGender | null
          calc_constant?: CalcConstant | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          display_name?: string | null
          avatar_url?: string | null
          date_of_birth?: string | null
          weight_kg?: number | null
          height_cm?: number | null
          sport_prefs?: string[] | null
          primary_goal?: string | null
          training_days?: string[] | null
          home_lat?: number | null
          home_lng?: number | null
          home_label?: string | null
          gender?: AthleteGender | null
          calc_constant?: CalcConstant | null
          updated_at?: string
        }
      }
      // 035: written by the server with the service role; the athlete reads and deletes own rows.
      athlete_metrics: {
        Row: {
          user_id: string
          date: string
          metric: AthleteMetric
          value: number
          source: AthleteMetricSource
          confirmed_deviation: boolean
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          date: string
          metric: AthleteMetric
          value: number
          source: AthleteMetricSource
          confirmed_deviation?: boolean
          created_at?: string
          updated_at?: string
        }
        Update: {
          value?: number
          source?: AthleteMetricSource
          confirmed_deviation?: boolean
          updated_at?: string
        }
      }
      // 037: written by the server with the service role; the athlete reads and deletes own rows.
      region_soreness: {
        Row: {
          id: string
          user_id: string
          local_date: string
          region: string
          value: number
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          local_date: string
          region: string
          value: number
          created_at?: string
          updated_at?: string
        }
        Update: {
          value?: number
          updated_at?: string
        }
      }
      // 035: consent records, written by the server; the athlete reads own rows.
      health_consents: {
        Row: {
          id: string
          user_id: string
          kind: HealthConsentKind
          version: string
          granted_at: string
          withdrawn_at: string | null
        }
        Insert: {
          id?: string
          user_id: string
          kind: HealthConsentKind
          version: string
          granted_at?: string
          withdrawn_at?: string | null
        }
        Update: {
          withdrawn_at?: string | null
        }
      }
      suggested_routes: {
        Row: {
          id: string
          user_id: string
          planned_session_id: string | null
          requested_distance_m: number
          distance_m: number
          ascent_m: number
          descent_m: number
          terrain: RouteTerrain
          start_lat: number
          start_lng: number
          start_label: string | null
          geometry: Json
          elevation_profile: Json
          bbox: Json
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          planned_session_id?: string | null
          requested_distance_m: number
          distance_m: number
          ascent_m: number
          descent_m: number
          terrain: RouteTerrain
          start_lat: number
          start_lng: number
          start_label?: string | null
          geometry: Json
          elevation_profile: Json
          bbox: Json
          created_at?: string
          updated_at?: string
        }
        Update: {
          planned_session_id?: string | null
          requested_distance_m?: number
          distance_m?: number
          ascent_m?: number
          descent_m?: number
          terrain?: RouteTerrain
          start_lat?: number
          start_lng?: number
          start_label?: string | null
          geometry?: Json
          elevation_profile?: Json
          bbox?: Json
          updated_at?: string
        }
      }
      activities: {
        Row: {
          id: string
          user_id: string
          source: ActivitySource
          external_id: string | null
          sport_type: SportType
          started_at: string
          duration_s: number | null
          distance_m: number | null
          elevation_gain_m: number | null
          avg_hr_bpm: number | null
          max_hr_bpm: number | null
          avg_pace_s_per_km: number | null
          avg_cadence_rpm: number | null
          calories_kcal: number | null
          training_load: number | null
          rpe: number | null
          title: string | null
          notes: string | null
          file_url: string | null
          raw_data: Json | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          source: ActivitySource
          external_id?: string | null
          sport_type: SportType
          started_at: string
          duration_s?: number | null
          distance_m?: number | null
          elevation_gain_m?: number | null
          avg_hr_bpm?: number | null
          max_hr_bpm?: number | null
          avg_pace_s_per_km?: number | null
          avg_cadence_rpm?: number | null
          calories_kcal?: number | null
          training_load?: number | null
          rpe?: number | null
          title?: string | null
          notes?: string | null
          file_url?: string | null
          raw_data?: Json | null
          created_at?: string
        }
        Update: {
          sport_type?: SportType
          started_at?: string
          duration_s?: number | null
          distance_m?: number | null
          elevation_gain_m?: number | null
          avg_hr_bpm?: number | null
          max_hr_bpm?: number | null
          avg_pace_s_per_km?: number | null
          avg_cadence_rpm?: number | null
          calories_kcal?: number | null
          training_load?: number | null
          rpe?: number | null
          title?: string | null
          notes?: string | null
          raw_data?: Json | null
        }
      }
      activity_streams: {
        Row: {
          id: string
          activity_id: string
          user_id: string
          stream_type: StreamType
          data: Json
          created_at: string
        }
        Insert: {
          id?: string
          activity_id: string
          user_id: string
          stream_type: StreamType
          data: Json
          created_at?: string
        }
        Update: {
          data?: Json
        }
      }
      training_plans: {
        Row: {
          id: string
          user_id: string
          title: string
          goal: string | null
          start_date: string
          end_date: string
          status: PlanStatus
          /** Training recap snapshot (migration 016); null for older plans. */
          recap: Json | null
          /** Athlete constraints (migration 017); null when none. */
          constraints: Json | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          title: string
          goal?: string | null
          start_date: string
          end_date: string
          status?: PlanStatus
          recap?: Json | null
          constraints?: Json | null
          created_at?: string
        }
        Update: {
          title?: string
          goal?: string | null
          end_date?: string
          status?: PlanStatus
          recap?: Json | null
          constraints?: Json | null
        }
      }
      planned_sessions: {
        Row: {
          id: string
          plan_id: string
          user_id: string
          scheduled_date: string
          sport_type: SportType
          session_type: string | null
          description: string | null
          target_distance_m: number | null
          target_duration_s: number | null
          target_hr_zone: number | null
          status: SessionStatus
          completed_activity_id: string | null
          ai_notes: string | null
          created_at: string
        }
        Insert: {
          id?: string
          plan_id: string
          user_id: string
          scheduled_date: string
          sport_type: SportType
          session_type?: string | null
          description?: string | null
          target_distance_m?: number | null
          target_duration_s?: number | null
          target_hr_zone?: number | null
          status?: SessionStatus
          completed_activity_id?: string | null
          ai_notes?: string | null
          created_at?: string
        }
        Update: {
          scheduled_date?: string
          session_type?: string | null
          description?: string | null
          target_distance_m?: number | null
          target_duration_s?: number | null
          target_hr_zone?: number | null
          status?: SessionStatus
          completed_activity_id?: string | null
          ai_notes?: string | null
        }
      }
      coaching_messages: {
        Row: {
          id: string
          user_id: string
          role: MessageRole
          content: string
          audio_url: string | null
          metadata: Json | null
          embedding: string | null
          session_id: string | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          role: MessageRole
          content: string
          audio_url?: string | null
          metadata?: Json | null
          embedding?: string | null
          session_id?: string | null
          created_at?: string
        }
        Update: {
          content?: string
          metadata?: Json | null
          embedding?: string | null
        }
      }
      coach_sessions: {
        Row: {
          id: string
          user_id: string
          title: string
          created_at: string
          updated_at: string
          recall_other_chats: boolean
        }
        Insert: {
          id?: string
          user_id: string
          title?: string
          created_at?: string
          updated_at?: string
          recall_other_chats?: boolean
        }
        Update: {
          title?: string
          updated_at?: string
          recall_other_chats?: boolean
        }
      }
      coach_memories: {
        Row: {
          id: string
          user_id: string
          title: string
          summary: string
          message_count: number | null
          source_started_at: string | null
          source_ended_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          title?: string
          summary: string
          message_count?: number | null
          source_started_at?: string | null
          source_ended_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          title?: string
          summary?: string
          updated_at?: string
        }
      }
      nutrition_logs: {
        Row: {
          id: string
          user_id: string
          logged_at: string
          meal_type: MealType | null
          photo_url: string | null
          ai_identified: Json | null
          user_corrected: Json | null
          macros: Json | null
          notes: string | null
          items: Json | null
          source: NutritionLogSource
          status: NutritionLogStatus
          local_date: string | null
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          logged_at?: string
          meal_type?: MealType | null
          photo_url?: string | null
          ai_identified?: Json | null
          user_corrected?: Json | null
          macros?: Json | null
          notes?: string | null
          items?: Json | null
          source?: NutritionLogSource
          status?: NutritionLogStatus
          local_date?: string | null
          created_at?: string
        }
        Update: {
          logged_at?: string
          meal_type?: MealType | null
          ai_identified?: Json | null
          user_corrected?: Json | null
          macros?: Json | null
          notes?: string | null
          items?: Json | null
          source?: NutritionLogSource
          status?: NutritionLogStatus
          local_date?: string | null
        }
      }
      nutrition_analyses: {
        Row: {
          id: string
          user_id: string
          created_at: string
        }
        Insert: {
          id?: string
          user_id: string
          created_at?: string
        }
        Update: {
          created_at?: string
        }
      }
      daily_checkins: {
        Row: {
          user_id: string
          date: string
          mood: number
          energy: number
          soreness: number
          sleep_h: number | null
          notes: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          user_id: string
          date: string
          mood: number
          energy: number
          soreness: number
          sleep_h?: number | null
          notes?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          mood?: number
          energy?: number
          soreness?: number
          sleep_h?: number | null
          notes?: string | null
          updated_at?: string
        }
      }
      weekly_agent_runs: {
        Row: {
          id: string
          user_id: string
          week_start: string
          status: 'pending' | 'running' | 'succeeded' | 'failed' | 'gave_up'
          attempts: number
          next_attempt_at: string | null
          last_error: string | null
          preview: Json | null
          seen_at: string | null
          started_at: string | null
          finished_at: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          id?: string
          user_id: string
          week_start: string
          status?: 'pending' | 'running' | 'succeeded' | 'failed' | 'gave_up'
          attempts?: number
          next_attempt_at?: string | null
          last_error?: string | null
          preview?: Json | null
          seen_at?: string | null
          started_at?: string | null
          finished_at?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          status?: 'pending' | 'running' | 'succeeded' | 'failed' | 'gave_up'
          attempts?: number
          next_attempt_at?: string | null
          last_error?: string | null
          preview?: Json | null
          seen_at?: string | null
          started_at?: string | null
          finished_at?: string | null
          updated_at?: string
        }
      }
      user_settings: {
        Row: {
          user_id: string
          ai_provider: AIProvider
          ai_model: string
          ai_model_coach: string | null
          ai_model_analyst: string | null
          ai_model_nutrition: string | null
          ai_model_meal: string | null
          ai_model_habits: string | null
          ai_model_chosen: boolean
          ai_api_key_enc: string | null
          units: Units
          language: string
          timezone: string
          updated_at: string
        }
        Insert: {
          user_id: string
          ai_provider?: AIProvider
          ai_model?: string
          ai_model_coach?: string | null
          ai_model_analyst?: string | null
          ai_model_nutrition?: string | null
          ai_model_meal?: string | null
          ai_model_habits?: string | null
          ai_model_chosen?: boolean
          ai_api_key_enc?: string | null
          units?: Units
          language?: string
          timezone?: string
          updated_at?: string
        }
        Update: {
          ai_provider?: AIProvider
          ai_model?: string
          ai_model_coach?: string | null
          ai_model_analyst?: string | null
          ai_model_nutrition?: string | null
          ai_model_meal?: string | null
          ai_model_habits?: string | null
          ai_model_chosen?: boolean
          ai_api_key_enc?: string | null
          units?: Units
          language?: string
          timezone?: string
          updated_at?: string
        }
      }
      global_ai_keys: {
        Row: {
          provider: AIProvider
          api_key_enc: string
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          provider: AIProvider
          api_key_enc: string
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          api_key_enc?: string
          updated_by?: string | null
          updated_at?: string
        }
      }
      app_settings: {
        Row: {
          key: string
          value: Json
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          key: string
          value: Json
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          value?: Json
          updated_by?: string | null
          updated_at?: string
        }
      }
      ai_user_limits: {
        Row: {
          user_id: string
          daily_cap: number | null
          updated_by: string | null
          updated_at: string
        }
        Insert: {
          user_id: string
          daily_cap?: number | null
          updated_by?: string | null
          updated_at?: string
        }
        Update: {
          daily_cap?: number | null
          updated_by?: string | null
          updated_at?: string
        }
      }
      ai_usage: {
        Row: {
          user_id: string
          day: string
          calls: number
        }
        Insert: {
          user_id: string
          day: string
          calls?: number
        }
        Update: {
          calls?: number
        }
      }
      allowed_emails: {
        Row: {
          email: string
          added_by: string | null
          created_at: string
        }
        Insert: {
          email: string
          added_by?: string | null
          created_at?: string
        }
        Update: {
          added_by?: string | null
        }
      }
      feature_access: {
        Row: {
          email: string
          feature: string
          granted_by: string | null
          created_at: string
        }
        Insert: {
          email: string
          feature: string
          granted_by?: string | null
          created_at?: string
        }
        Update: {
          granted_by?: string | null
        }
      }
    }
    Views: Record<string, never>
    Functions: {
      claim_ai_call: {
        Args: { p_user_id: string; p_cap: number; p_day: string }
        Returns: boolean
      }
      claim_nutrition_analysis: {
        Args: { p_user_id: string; p_cap: number; p_day_start: string }
        Returns: boolean
      }
      encrypt_api_key: {
        Args: { key_text: string }
        Returns: string
      }
      decrypt_api_key: {
        Args: { key_enc: string }
        Returns: string
      }
    }
    Enums: Record<string, never>
  }
}

// ─── Domain types ────────────────────────────────────────────────────────────

export type ActivitySource =
  | 'upload_fit'
  | 'upload_gpx'
  | 'upload_tcx'
  | 'strava'
  | 'garmin'
  | 'coros'
  | 'manual'

export type SportType = 'run' | 'football' | 'gym' | 'cycle' | 'other'

export type StreamType = 'heartrate' | 'pace' | 'cadence' | 'altitude' | 'latlng' | 'power'

export type PlanStatus = 'active' | 'completed' | 'archived'

export type SessionStatus = 'pending' | 'completed' | 'skipped' | 'modified'

export type MessageRole = 'user' | 'assistant' | 'system'

export type MealType =
  | 'breakfast'
  | 'lunch'
  | 'dinner'
  | 'snack'
  | 'pre-workout'
  | 'post-workout'

export type NutritionLogSource = 'text' | 'photo'
export type NutritionLogStatus = 'draft' | 'confirmed'

export type AIProvider = 'openai' | 'anthropic' | 'google' | 'mistral' | 'openrouter'

export type Units = 'metric' | 'imperial'

export type RouteTerrain = 'flat' | 'uphill'

// ─── Explicit row types (used throughout the app) ───────────────────────────
// Defined explicitly so they remain typed even while Database = any during dev.

export interface Profile {
  id: string
  display_name: string | null
  avatar_url: string | null
  date_of_birth: string | null
  weight_kg: number | null
  height_cm: number | null
  sport_prefs: string[] | null
  primary_goal: string | null
  training_days: string[] | null
  home_lat: number | null
  home_lng: number | null
  home_label: string | null
  gender: AthleteGender | null
  calc_constant: CalcConstant | null
  created_at: string
  updated_at: string
}

/** 035_athlete_metrics.sql. Same values as the CHECK constraints. */
export type AthleteGender = 'female' | 'male' | 'other' | 'unspecified'
export type CalcConstant = 'female' | 'male'
export type AthleteMetric = 'weight_kg' | 'resting_hr' | 'max_hr' | 'body_fat_pct'
export type AthleteMetricSource = 'formula' | 'activity_observed' | 'athlete_entered' | 'medical_test'
export type HealthConsentKind = 'health_data' | 'ai_share'

export interface AthleteMetricRow {
  user_id: string
  date: string
  metric: AthleteMetric
  value: number
  source: AthleteMetricSource
  confirmed_deviation: boolean
  created_at: string
  updated_at: string
}

/** 037_region_soreness.sql. `region` is a `RegionId` from `lib/body/regions.ts`; `value` is 0 to 10. */
export interface RegionSorenessRow {
  id: string
  user_id: string
  local_date: string
  region: string
  value: number
  created_at: string
  updated_at: string
}

export interface HealthConsent {
  id: string
  user_id: string
  kind: HealthConsentKind
  version: string
  granted_at: string
  withdrawn_at: string | null
}

export interface Activity {
  id: string
  user_id: string
  source: ActivitySource
  external_id: string | null
  sport_type: SportType
  started_at: string
  duration_s: number | null
  distance_m: number | null
  elevation_gain_m: number | null
  avg_hr_bpm: number | null
  max_hr_bpm: number | null
  avg_pace_s_per_km: number | null
  avg_cadence_rpm: number | null
  calories_kcal: number | null
  training_load: number | null
  rpe: number | null
  title: string | null
  notes: string | null
  file_url: string | null
  raw_data: Json | null
  created_at: string
}

export interface ActivityStream {
  id: string
  activity_id: string
  user_id: string
  stream_type: StreamType
  data: Json
  created_at: string
}

export interface TrainingPlan {
  id: string
  user_id: string
  title: string
  goal: string | null
  start_date: string
  end_date: string
  status: PlanStatus
  /** Training recap snapshot (migration 016); null for plans created before it. */
  recap: Json | null
  /** Athlete constraints (migration 017); null when none. */
  constraints: Json | null
  created_at: string
}

export interface PlannedSession {
  id: string
  plan_id: string
  user_id: string
  scheduled_date: string
  sport_type: SportType
  session_type: string | null
  description: string | null
  target_distance_m: number | null
  target_duration_s: number | null
  target_hr_zone: number | null
  status: SessionStatus
  completed_activity_id: string | null
  ai_notes: string | null
  created_at: string
}

export interface CoachingMessage {
  id: string
  user_id: string
  role: MessageRole
  content: string
  audio_url: string | null
  metadata: Json | null
  embedding: string | null
  created_at: string
}

export interface NutritionLog {
  id: string
  user_id: string
  logged_at: string
  meal_type: MealType | null
  photo_url: string | null
  ai_identified: Json | null
  user_corrected: Json | null
  macros: Json | null
  notes: string | null
  items: Json | null
  source: NutritionLogSource
  status: NutritionLogStatus
  local_date: string | null
  created_at: string
}

export interface UserSettings {
  user_id: string
  ai_provider: AIProvider
  ai_model: string
  ai_model_coach?: string | null
  ai_model_analyst?: string | null
  ai_model_nutrition?: string | null
  ai_model_meal?: string | null
  ai_model_habits?: string | null
  ai_api_key_enc: string | null
  /** The athlete saved their AI settings themselves (even with the default model). Absent before migration 034. */
  ai_model_chosen?: boolean
  units: Units
  language: string
  timezone: string
  updated_at: string
}

export interface SuggestedRoute {
  id: string
  user_id: string
  planned_session_id: string | null
  requested_distance_m: number
  distance_m: number
  ascent_m: number
  descent_m: number
  terrain: RouteTerrain
  start_lat: number
  start_lng: number
  start_label: string | null
  /** GeoJSON LineString ([lng,lat,ele][]). Typed as Json since Database = any. */
  geometry: Json
  /** [{ distM, eleM }] sampled elevation profile. */
  elevation_profile: Json
  /** [minLng, minLat, maxLng, maxLat]. */
  bbox: Json
  created_at: string
  updated_at: string
}

export type NoteSource = 'voice' | 'text'

export interface ActivityNote {
  id: string
  user_id: string
  activity_id: string
  transcript: string
  source: NoteSource
  duration_s: number | null
  audio_url: string | null
  embedding: string | null
  message_id: string | null
  created_at: string
}

export type RecipeSource = 'ai' | 'user' | 'seed'
export type RecipeVisibility = 'global' | 'private' | 'shared'
export type RecipeMealSlot = 'pre' | 'during' | 'post' | 'main'
export type NutritionDayType = 'rest' | 'easy' | 'quality' | 'long' | 'strength'
export type RecipeSuggestionAction = 'suggested' | 'skipped' | 'liked' | 'cooked'
export type DietType = 'omnivore' | 'vegetarian' | 'vegan' | 'pescatarian'

export interface RecipeIngredient {
  name: string
  quantity: number | null
  unit: string | null
}

export interface RecipeMacros {
  kcal: number
  protein_g: number
  carbs_g: number
  fat_g: number
}

export interface Recipe {
  id: string
  /** null for global seed recipes. */
  owner_id: string | null
  title: string
  description: string | null
  ingredients: RecipeIngredient[]
  steps: string[]
  macros: RecipeMacros
  day_types: NutritionDayType[]
  meal_slot: RecipeMealSlot
  diet_tags: string[]
  allergens: string[]
  tags: string[]
  emoji: string | null
  image_path: string | null
  source: RecipeSource
  visibility: RecipeVisibility
  parent_recipe_id: string | null
  /** Language of title, description, ingredient names and steps (a code like 'en'). */
  base_locale: string
  created_at: string
}

/** The same recipe in another language (ingredients align by index with Recipe.ingredients). */
export interface RecipeTranslation {
  recipe_id: string
  locale: string
  title: string
  description: string | null
  ingredients: Array<{ name: string; unit: string | null }>
  steps: string[]
  source: 'seed' | 'ai' | 'user'
  created_at: string
}

export interface RecipeLike {
  user_id: string
  recipe_id: string
  created_at: string
}

export interface RecipeSuggestion {
  id: string
  user_id: string
  recipe_id: string
  suggested_date: string
  meal_slot: RecipeMealSlot
  day_type: NutritionDayType
  action: RecipeSuggestionAction
  created_at: string
}

export interface UserNutritionPreferences {
  user_id: string
  diet: DietType
  allergies: string[]
  dislikes: string[]
  cuisines: string[]
  created_at: string
  updated_at: string
}
