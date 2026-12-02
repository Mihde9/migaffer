import type { Pos, Squad, ChipDef } from '@shared/squad.ts';

export interface Player {
  id: number; web_name: string; first_name: string | null; second_name: string | null;
  team: number; pos: Pos; now_cost: number; cost_change_start: number;
  status: string; chance_next: number | null; news: string | null; news_added: string | null;
  selected_by: number | null; form: number | null; points_per_game: number | null; total_points: number;
  minutes: number; starts: number; ep_next: number | null; xg90: number | null; xa90: number | null;
  pen_order: number | null; corner_order: number | null; fk_order: number | null;
  price_change_percent: number | null;
  price_change_projections: { offset: number; projected_percent: string; likelihood: number }[] | null;
}
export interface PlayerGw { player_id: number; gw: number; minutes: number; points: number; goals: number; assists: number; clean_sheets: number; bonus: number; saves: number; dc: number; yellow: number; red: number; xg: number | null; xa: number | null }
export interface Projection {
  player_id: number; gw: number; n_matches: number;
  p_play: number; p_start: number; p_60: number; x_mins: number;
  p_goal: number; p_assist: number; p_cs: number; p_dc: number; p_bonus: number;
  xg: number; xa: number; xpts: number; p10: number; p50: number; p90: number; p_return: number; p_haul: number;
}
export interface AccuracyRow { gw: number; model: string; n_players: number; mae: number; rmse: number; corr: number; top_hits: number }
export interface PosAvg { gw: number; pos: string; avg_points: number }
export interface Team { id: number; code: number; name: string; short_name: string }
export interface GwEvent { id: number; deadline_utc: string; finished: boolean; data_checked: boolean; is_current: boolean; is_next: boolean }
export interface Fixture { id: number; event: number | null; kickoff_utc: string | null; team_h: number; team_a: number; started: boolean; finished: boolean; team_h_score: number | null; team_a_score: number | null }
export interface SquadRow extends Omit<Squad, 'warnings'> { id: string; kind: 'official' | 'working' | 'whatif'; name: string; updated_at: string; warnings?: string[] }
export interface MoveRow { id: string; gw: number; kind: string; payload: Record<string, unknown>; source: string; created_at: string; reverted: boolean }
export interface Settings { id: 1; team_id: number | null; league_ids: number[]; plan_horizon: number; hit_margin: number; alerts: Record<string, boolean>; quiet_start: string; quiet_end: string;
  plan_rules?: { keep?: number[]; mustBuy?: number[]; avoid?: number[] } }
export interface RulesMeta {
  game_settings: { squad_total_spend: number; squad_team_limit: number; transfers_sell_on_fee: number; max_extra_free_transfers: number };
  chips: (ChipDef & { id: number; chip_type: string })[];
}
