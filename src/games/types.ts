export type RoomRow = {
  id: string;
  code: string;
  game_type: string;
  phase: "lobby" | "playing" | "ended";
  host_player_id: string | null;
  state: Record<string, unknown>;
};

export type PlayerRow = {
  id: string;
  room_id: string;
  name: string;
  is_ready: boolean;
  role: string | null;
  is_alive: boolean;
  private_data: Record<string, unknown>;
};

export type GameViewProps = {
  room: RoomRow;
  players: PlayerRow[];
  me: PlayerRow | null;
  isHost: boolean;
  refreshRoom: () => Promise<void>;
  setBanner: (msg: string) => void;
};