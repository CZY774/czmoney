export type Database = {
  public: {
    Tables: {
      transactions: {
        Row: {
          id: string;
          user_id: string;
          txn_date: string;
          category_id: string;
          type: "income" | "expense";
          amount: number;
          description: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          txn_date: string;
          category_id?: string;
          type: "income" | "expense";
          amount: number;
          description?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          txn_date?: string;
          category_id?: string;
          type?: "income" | "expense";
          amount?: number;
          description?: string | null;
          created_at?: string;
        };
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          type: "income" | "expense";
          color: string | null;
          archived: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          type: "income" | "expense";
          color?: string | null;
          archived?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          type?: "income" | "expense";
          color?: string | null;
          archived?: boolean;
          created_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          preferred_currency: string;
          monthly_income: number | null;
          savings_target: number | null;
          created_at: string;
          last_transaction_at: string | null;
          onboarding_completed: boolean;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          preferred_currency?: string;
          monthly_income?: number | null;
          savings_target?: number | null;
          created_at?: string;
          last_transaction_at?: string | null;
          onboarding_completed?: boolean;
        };
        Update: {
          id?: string;
          full_name?: string | null;
          preferred_currency?: string;
          monthly_income?: number | null;
          savings_target?: number | null;
          created_at?: string;
          last_transaction_at?: string | null;
          onboarding_completed?: boolean;
        };
        Relationships: [];
      };
      budgets: {
        Row: {
          id: string;
          user_id: string;
          category_id: string;
          monthly_limit: number;
          alert_threshold: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          category_id: string;
          monthly_limit: number;
          alert_threshold?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          category_id?: string;
          monthly_limit?: number;
          alert_threshold?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      ai_summaries: {
        Row: {
          id: string;
          user_id: string;
          month: string;
          summary: string;
          transaction_count: number;
          data_hash: string | null;
          generated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          month: string;
          summary: string;
          transaction_count: number;
          data_hash?: string | null;
          generated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          month?: string;
          summary?: string;
          transaction_count?: number;
          data_hash?: string | null;
          generated_at?: string;
        };
        Relationships: [];
      };
      investment_snapshots: {
        Row: {
          id: string;
          user_id: string;
          as_of: string;
          amount: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string;
          as_of?: string;
          amount: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          as_of?: string;
          amount?: number;
          created_at?: string;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      [_ in never]: never;
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};
