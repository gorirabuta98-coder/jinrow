export type GameId = "werewolf" | "wordwolf";

export type GameDefinition = {
  id: GameId;
  name: string;
  description: string;
  minPlayers: number;
};

export const GAMES: GameDefinition[] = [
  {
    id: "werewolf",
    name: "GMレス人狼",
    description: "司会なし。各自の端末で役職確認・夜行動（襲撃/護衛/占い）・投票。",
    minPlayers: 3,
  },
  {
    id: "wordwolf",
    name: "ワードウルフ（準備中）",
    description: "少数派だけ違うお題。会話で探り合うパーティ系。",
    minPlayers: 3,
  },
];

export function getGameById(id: string): GameDefinition {
  return GAMES.find((g) => g.id === id) ?? GAMES[0];
}