export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      activity_events: {
        Row: {
          created_at: string;
          day: string;
          id: string;
          kind: string;
          meta: NonNullable<Json>;
          points: number;
          ref: string;
          source: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          day: string;
          id?: string;
          kind: string;
          meta?: NonNullable<Json>;
          points: number;
          ref: string;
          source: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          day?: string;
          id?: string;
          kind?: string;
          meta?: NonNullable<Json>;
          points?: number;
          ref?: string;
          source?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      card_checklist: {
        Row: {
          card_id: string;
          created_at: string;
          done: boolean;
          id: string;
          position: number;
          text: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          card_id: string;
          created_at?: string;
          done?: boolean;
          id?: string;
          position?: number;
          text: string;
          updated_at?: string;
        };
        Update: {
          card_id?: string;
          created_at?: string;
          done?: boolean;
          id?: string;
          position?: number;
          text?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "card_checklist_card_id_fkey";
            columns: ["card_id"];
            isOneToOne: false;
            referencedRelation: "hackathon_cards";
            referencedColumns: ["id"];
          },
        ];
      };
      card_deadlines: {
        Row: {
          card_id: string;
          created_at: string;
          done: boolean;
          due_at: string;
          id: string;
          kind: string;
          label: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          card_id: string;
          created_at?: string;
          done?: boolean;
          due_at: string;
          id?: string;
          kind: string;
          label: string;
          updated_at?: string;
        };
        Update: {
          card_id?: string;
          created_at?: string;
          done?: boolean;
          due_at?: string;
          id?: string;
          kind?: string;
          label?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "card_deadlines_card_id_fkey";
            columns: ["card_id"];
            isOneToOne: false;
            referencedRelation: "hackathon_cards";
            referencedColumns: ["id"];
          },
        ];
      };
      card_templates: {
        Row: {
          card_id: string;
          created_at: string;
          template_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          card_id: string;
          created_at?: string;
          template_id: string;
          updated_at?: string;
        };
        Update: {
          card_id?: string;
          created_at?: string;
          template_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "card_templates_card_id_fkey";
            columns: ["card_id"];
            isOneToOne: false;
            referencedRelation: "hackathon_cards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "card_templates_template_id_fkey";
            columns: ["template_id"];
            isOneToOne: false;
            referencedRelation: "templates";
            referencedColumns: ["id"];
          },
        ];
      };
      cf_contests: {
        Row: {
          created_at: string;
          duration_seconds: number;
          id: number;
          name: string;
          phase: string;
          start_time: string | null;
          type: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          duration_seconds: number;
          id: number;
          name: string;
          phase: string;
          start_time?: string | null;
          type: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          duration_seconds?: number;
          id?: number;
          name?: string;
          phase?: string;
          start_time?: string | null;
          type?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      cf_problems: {
        Row: {
          contest_id: number;
          created_at: string;
          index: string;
          name: string;
          rating: number | null;
          tags: string[];
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          contest_id: number;
          created_at?: string;
          index: string;
          name: string;
          rating?: number | null;
          tags?: string[];
          updated_at?: string;
        };
        Update: {
          contest_id?: number;
          created_at?: string;
          index?: string;
          name?: string;
          rating?: number | null;
          tags?: string[];
          updated_at?: string;
        };
        Relationships: [];
      };
      cf_submissions: {
        Row: {
          contest_id: number | null;
          created_at: string;
          is_team: boolean;
          participant_type: string;
          problem_index: string;
          problem_name: string;
          submission_id: number;
          submitted_at: string;
          updated_at: string;
          user_id: string;
          verdict: string | null;
        };
        ComputedFields: never;
        Insert: {
          contest_id?: number | null;
          created_at?: string;
          is_team?: boolean;
          participant_type: string;
          problem_index: string;
          problem_name?: string;
          submission_id: number;
          submitted_at: string;
          updated_at?: string;
          user_id: string;
          verdict?: string | null;
        };
        Update: {
          contest_id?: number | null;
          created_at?: string;
          is_team?: boolean;
          participant_type?: string;
          problem_index?: string;
          problem_name?: string;
          submission_id?: number;
          submitted_at?: string;
          updated_at?: string;
          user_id?: string;
          verdict?: string | null;
        };
        Relationships: [];
      };
      contest_reminders: {
        Row: {
          contest_id: number;
          created_at: string;
          enabled: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          contest_id: number;
          created_at?: string;
          enabled?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          contest_id?: number;
          created_at?: string;
          enabled?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      cses_problems: {
        Row: {
          category: string;
          created_at: string;
          sort_order: number;
          task_id: number;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          category: string;
          created_at?: string;
          sort_order: number;
          task_id: number;
          title: string;
          updated_at?: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          sort_order?: number;
          task_id?: number;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      cses_progress: {
        Row: {
          created_at: string;
          done_at: string;
          task_id: number;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          done_at?: string;
          task_id: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          done_at?: string;
          task_id?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "cses_progress_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "cses_problems";
            referencedColumns: ["task_id"];
          },
        ];
      };
      daily_trio: {
        Row: {
          completed_at: string | null;
          created_at: string;
          day: string;
          problem_ref: NonNullable<Json>;
          slot: string;
          swapped: boolean;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          created_at?: string;
          day: string;
          problem_ref: NonNullable<Json>;
          slot: string;
          swapped?: boolean;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          completed_at?: string | null;
          created_at?: string;
          day?: string;
          problem_ref?: NonNullable<Json>;
          slot?: string;
          swapped?: boolean;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      hackathon_cards: {
        Row: {
          created_at: string;
          eligibility: string | null;
          id: string;
          location: string | null;
          mode: string;
          notes: string;
          opportunity_id: string | null;
          outcome: string | null;
          position: string;
          prize_text: string | null;
          source: string;
          source_url: string | null;
          status: string;
          team_notes: string;
          title: string;
          updated_at: string;
          url: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          eligibility?: string | null;
          id?: string;
          location?: string | null;
          mode?: string;
          notes?: string;
          opportunity_id?: string | null;
          outcome?: string | null;
          position: string;
          prize_text?: string | null;
          source?: string;
          source_url?: string | null;
          status?: string;
          team_notes?: string;
          title: string;
          updated_at?: string;
          url?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          eligibility?: string | null;
          id?: string;
          location?: string | null;
          mode?: string;
          notes?: string;
          opportunity_id?: string | null;
          outcome?: string | null;
          position?: string;
          prize_text?: string | null;
          source?: string;
          source_url?: string | null;
          status?: string;
          team_notes?: string;
          title?: string;
          updated_at?: string;
          url?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "hackathon_cards_opportunity_id_fkey";
            columns: ["opportunity_id"];
            isOneToOne: false;
            referencedRelation: "opportunities";
            referencedColumns: ["id"];
          },
        ];
      };
      ics_tokens: {
        Row: {
          created_at: string;
          rotated_at: string;
          token: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          rotated_at?: string;
          token: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          rotated_at?: string;
          token?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      notification_channels: {
        Row: {
          config: NonNullable<Json>;
          created_at: string;
          disabled_reason: string | null;
          enabled: boolean;
          failure_count: number;
          hint: string;
          id: string;
          last_success_at: string | null;
          type: string;
          updated_at: string;
          user_id: string;
          verified_at: string | null;
        };
        ComputedFields: never;
        Insert: {
          config: NonNullable<Json>;
          created_at?: string;
          disabled_reason?: string | null;
          enabled?: boolean;
          failure_count?: number;
          hint?: string;
          id?: string;
          last_success_at?: string | null;
          type: string;
          updated_at?: string;
          user_id: string;
          verified_at?: string | null;
        };
        Update: {
          config?: NonNullable<Json>;
          created_at?: string;
          disabled_reason?: string | null;
          enabled?: boolean;
          failure_count?: number;
          hint?: string;
          id?: string;
          last_success_at?: string | null;
          type?: string;
          updated_at?: string;
          user_id?: string;
          verified_at?: string | null;
        };
        Relationships: [];
      };
      notification_outbox: {
        Row: {
          attempts: number;
          channel_id: string;
          created_at: string;
          dedupe_key: string;
          id: string;
          kind: string;
          last_error: string | null;
          locked_until: string | null;
          next_attempt_at: string | null;
          payload: NonNullable<Json>;
          send_at: string;
          sent_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          channel_id: string;
          created_at?: string;
          dedupe_key: string;
          id?: string;
          kind: string;
          last_error?: string | null;
          locked_until?: string | null;
          next_attempt_at?: string | null;
          payload: NonNullable<Json>;
          send_at: string;
          sent_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempts?: number;
          channel_id?: string;
          created_at?: string;
          dedupe_key?: string;
          id?: string;
          kind?: string;
          last_error?: string | null;
          locked_until?: string | null;
          next_attempt_at?: string | null;
          payload?: NonNullable<Json>;
          send_at?: string;
          sent_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notification_outbox_channel_id_fkey";
            columns: ["channel_id"];
            isOneToOne: false;
            referencedRelation: "notification_channels";
            referencedColumns: ["id"];
          },
        ];
      };
      notification_prefs: {
        Row: {
          contest_minutes_before: number[];
          contest_reminders_enabled: boolean;
          created_at: string;
          daily_nudge_time: string | null;
          deadline_hours_before: number[];
          deadline_reminders_enabled: boolean;
          quiet_end: string | null;
          quiet_start: string | null;
          streak_nudge_time: string | null;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          contest_minutes_before?: number[];
          contest_reminders_enabled?: boolean;
          created_at?: string;
          daily_nudge_time?: string | null;
          deadline_hours_before?: number[];
          deadline_reminders_enabled?: boolean;
          quiet_end?: string | null;
          quiet_start?: string | null;
          streak_nudge_time?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          contest_minutes_before?: number[];
          contest_reminders_enabled?: boolean;
          created_at?: string;
          daily_nudge_time?: string | null;
          deadline_hours_before?: number[];
          deadline_reminders_enabled?: boolean;
          quiet_end?: string | null;
          quiet_start?: string | null;
          streak_nudge_time?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      opportunities: {
        Row: {
          created_at: string;
          eligibility: string | null;
          ends_at: string | null;
          external_id: string;
          fetched_at: string;
          id: string;
          location: string | null;
          mode: string;
          prize_text: string | null;
          registration_deadline: string | null;
          source: string;
          source_url: string;
          starts_at: string | null;
          title: string;
          updated_at: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          eligibility?: string | null;
          ends_at?: string | null;
          external_id: string;
          fetched_at?: string;
          id?: string;
          location?: string | null;
          mode?: string;
          prize_text?: string | null;
          registration_deadline?: string | null;
          source: string;
          source_url: string;
          starts_at?: string | null;
          title: string;
          updated_at?: string;
          url: string;
        };
        Update: {
          created_at?: string;
          eligibility?: string | null;
          ends_at?: string | null;
          external_id?: string;
          fetched_at?: string;
          id?: string;
          location?: string | null;
          mode?: string;
          prize_text?: string | null;
          registration_deadline?: string | null;
          source?: string;
          source_url?: string;
          starts_at?: string | null;
          title?: string;
          updated_at?: string;
          url?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          cf_avatar: string | null;
          cf_handle: string | null;
          cf_max_rating: number | null;
          cf_rank: string | null;
          cf_rating: number | null;
          cockpit_density: boolean;
          created_at: string;
          default_rating: number;
          display_name: string;
          github_username: string | null;
          id: string;
          include_virtual: boolean;
          last_active_at: string | null;
          onboarding_done: boolean;
          show_trio_tags: boolean;
          timezone: string;
          updated_at: string;
          upsolve_history_days: number;
          upsolve_visible_cap: number;
          upsolve_window: number;
        };
        ComputedFields: never;
        Insert: {
          cf_avatar?: string | null;
          cf_handle?: string | null;
          cf_max_rating?: number | null;
          cf_rank?: string | null;
          cf_rating?: number | null;
          cockpit_density?: boolean;
          created_at?: string;
          default_rating?: number;
          display_name?: string;
          github_username?: string | null;
          id: string;
          include_virtual?: boolean;
          last_active_at?: string | null;
          onboarding_done?: boolean;
          show_trio_tags?: boolean;
          timezone?: string;
          updated_at?: string;
          upsolve_history_days?: number;
          upsolve_visible_cap?: number;
          upsolve_window?: number;
        };
        Update: {
          cf_avatar?: string | null;
          cf_handle?: string | null;
          cf_max_rating?: number | null;
          cf_rank?: string | null;
          cf_rating?: number | null;
          cockpit_density?: boolean;
          created_at?: string;
          default_rating?: number;
          display_name?: string;
          github_username?: string | null;
          id?: string;
          include_virtual?: boolean;
          last_active_at?: string | null;
          onboarding_done?: boolean;
          show_trio_tags?: boolean;
          timezone?: string;
          updated_at?: string;
          upsolve_history_days?: number;
          upsolve_visible_cap?: number;
          upsolve_window?: number;
        };
        Relationships: [];
      };
      streak_protections: {
        Row: {
          created_at: string;
          end_day: string | null;
          id: string;
          kind: string;
          note: string | null;
          start_day: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          end_day?: string | null;
          id?: string;
          kind: string;
          note?: string | null;
          start_day: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          end_day?: string | null;
          id?: string;
          kind?: string;
          note?: string | null;
          start_day?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      sync_state: {
        Row: {
          created_at: string;
          cursor: NonNullable<Json>;
          last_error: string | null;
          last_success_at: string | null;
          last_synced_at: string | null;
          lease_until: string | null;
          source: string;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          cursor?: NonNullable<Json>;
          last_error?: string | null;
          last_success_at?: string | null;
          last_synced_at?: string | null;
          lease_until?: string | null;
          source: string;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          cursor?: NonNullable<Json>;
          last_error?: string | null;
          last_success_at?: string | null;
          last_synced_at?: string | null;
          lease_until?: string | null;
          source?: string;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      templates: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          notes: string;
          repo_url: string;
          stack: string[];
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          notes?: string;
          repo_url: string;
          stack?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          notes?: string;
          repo_url?: string;
          stack?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      upsolve_items: {
        Row: {
          attempt_verdict: string | null;
          contest_id: number;
          created_at: string;
          id: string;
          notes: string;
          priority: number;
          problem_index: string;
          snoozed_until: string | null;
          solved_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempt_verdict?: string | null;
          contest_id: number;
          created_at?: string;
          id?: string;
          notes?: string;
          priority?: number;
          problem_index: string;
          snoozed_until?: string | null;
          solved_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          attempt_verdict?: string | null;
          contest_id?: number;
          created_at?: string;
          id?: string;
          notes?: string;
          priority?: number;
          problem_index?: string;
          snoozed_until?: string | null;
          solved_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      apply_streak_freeze: {
        Args: { p_day: string; p_month_cap?: number; p_user_id: string };
        Returns: {
          created_at: string;
          end_day: string | null;
          id: string;
          kind: string;
          note: string | null;
          start_day: string;
          updated_at: string;
          user_id: string;
        };
        SetofOptions: {
          from: "*";
          to: "streak_protections";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      claim_due_notifications: {
        Args: { p_lease?: string; p_limit?: number };
        Returns: {
          attempts: number;
          channel_id: string;
          created_at: string;
          dedupe_key: string;
          id: string;
          kind: string;
          last_error: string | null;
          locked_until: string | null;
          next_attempt_at: string | null;
          payload: NonNullable<Json>;
          send_at: string;
          sent_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "notification_outbox";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      upsert_pending_outbox_rows: { Args: { p_rows: Json }; Returns: number };
      valid_contest_offsets: { Args: { offsets: number[] }; Returns: boolean };
      valid_deadline_offsets: { Args: { offsets: number[] }; Returns: boolean };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
