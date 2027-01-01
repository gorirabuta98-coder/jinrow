"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";

type GameOption = {
  id: "werewolf" | "wordwolf";
  name: string;
  description: string;
  disabled?: boolean;
};

const GAME_OPTIONS: GameOption[] = [
  {
    id: "werewolf",
    name: "GMレス人狼",
    description:
      "司会なし。各自の端末で役職確認・夜行動（襲撃/護衛/占い）・投票。",
  },
  {
    id: "wordwolf",
    name: "ワードウルフ（準備中）",
    description: "少数派だけ違うお題。会話で探り合うパーティ系。",
    disabled: true,
  },
];

function generateRoomCode(): string {
  return String(Math.floor(Math.random() * 900) + 100);
}

export default function LobbyPage() {
  const router = useRouter();

  const [playerName, setPlayerName] = useState("冗談");
  const [joinCode, setJoinCode] = useState("");
  const [showJoinInput, setShowJoinInput] = useState(false);
  const [showGameModal, setShowGameModal] = useState(false);
  const [selectedGame, setSelectedGame] = useState<"werewolf" | "wordwolf">("werewolf");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  async function handleCreateRoom() {
    const trimmedName = playerName.trim();
    if (!trimmedName) {
      setErrorMsg("名前を入力してな。");
      return;
    }

    setBusy(true);
    setErrorMsg("");
    try {
      const code = generateRoomCode();
      const initialState =
        selectedGame === "werewolf"
          ? {
              maxPlayers: 8,
              day: 1,
              wwStep: "setup",
              lastMessage: "部屋を作成しました。",
            }
          : {};

      const { data: roomData, error: roomError } = await supabase
        .from("rooms")
        .insert({
          code,
          game_type: selectedGame,
          phase: "lobby",
          state: initialState,
        })
        .select("*")
        .single();

      if (roomError || !roomData) {
        setErrorMsg("部屋の作成に失敗しました。");
        return;
      }

      const { data: playerData, error: playerError } = await supabase
        .from("players")
        .insert({
          room_id: roomData.id,
          name: trimmedName,
          is_alive: true,
          private_data: { confirmed: false },
        })
        .select("*")
        .single();

      if (playerError || !playerData) {
        setErrorMsg("ホスト登録に失敗しました。");
        return;
      }

      await supabase
        .from("rooms")
        .update({ host_player_id: playerData.id })
        .eq("id", roomData.id);

      setShowGameModal(false);
      router.push(`/room/${roomData.code}?playerId=${playerData.id}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinRoom() {
    const trimmedName = playerName.trim();
    const trimmedCode = joinCode.trim();
    if (!trimmedName) {
      setErrorMsg("名前を入力してな。");
      return;
    }
    if (!/^\d{3}$/.test(trimmedCode)) {
      setErrorMsg("3桁の部屋番号を入力してな。");
      return;
    }

    setBusy(true);
    setErrorMsg("");
    try {
      const { data: roomData, error: roomError } = await supabase
        .from("rooms")
        .select("*")
        .eq("code", trimmedCode)
        .single();

      if (roomError || !roomData) {
        setErrorMsg("その部屋番号は見つかりませんでした。");
        return;
      }

      const { data: playerData, error: playerError } = await supabase
        .from("players")
        .insert({
          room_id: roomData.id,
          name: trimmedName,
          is_alive: true,
          private_data: { confirmed: false },
        })
        .select("*")
        .single();

      if (playerError || !playerData) {
        setErrorMsg("入室に失敗しました。");
        return;
      }

      router.push(`/room/${roomData.code}?playerId=${playerData.id}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-white text-stone-900 flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-md rounded-2xl bg-white border border-orange-200 p-6 space-y-5 shadow-sm">
        <div className="space-y-1">
          <div className="text-xs font-bold text-orange-600">MULTI BOARD GAME</div>
          <h1 className="text-2xl font-extrabold text-stone-950">
            ボードゲーム・ロビー
          </h1>
          <p className="text-sm text-stone-600">
            名前を決めて、部屋を作るか3桁番号で入室しよう。
          </p>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="player-name"
            className="block text-xs font-bold text-stone-700"
          >
            あなたの名前
          </label>
          <input
            id="player-name"
            type="text"
            value={playerName}
            onChange={(e) => setPlayerName(e.target.value)}
            placeholder="名前を入力"
            className="w-full rounded-xl bg-white border border-orange-300 px-3.5 py-2.5 text-sm text-stone-950 focus:outline-none focus:border-orange-500"
          />
        </div>

        {errorMsg && (
          <div className="rounded-xl bg-orange-50 border border-orange-400 px-3.5 py-2.5 text-xs font-semibold text-stone-950">
            {errorMsg}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setErrorMsg("");
              setShowGameModal(true);
            }}
            className="rounded-xl bg-orange-500 text-stone-950 font-bold py-3 text-sm hover:bg-orange-400 disabled:opacity-50"
          >
            部屋を作成
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setErrorMsg("");
              setShowJoinInput((v) => !v);
            }}
            className="rounded-xl bg-white border border-orange-300 text-stone-900 font-bold py-3 text-sm hover:bg-orange-50 disabled:opacity-50"
          >
            部屋入室
          </button>
        </div>

        {showJoinInput && (
          <div className="rounded-xl bg-orange-50/70 border border-orange-200 p-3.5 space-y-2.5">
            <label
              htmlFor="join-code"
              className="block text-xs font-bold text-stone-700"
            >
              3桁の部屋番号
            </label>
            <div className="flex gap-2">
              <input
                id="join-code"
                type="text"
                inputMode="numeric"
                maxLength={3}
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, ""))}
                placeholder="例: 186"
                className="flex-1 rounded-xl bg-white border border-orange-300 px-3 py-2 text-sm text-stone-950 focus:outline-none focus:border-orange-500"
              />
              <button
                type="button"
                disabled={busy}
                onClick={handleJoinRoom}
                className="rounded-xl bg-orange-500 text-stone-950 font-bold px-4 py-2 text-sm hover:bg-orange-400 disabled:opacity-50"
              >
                入室
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ゲーム選択モーダル */}
      {showGameModal && (
        <div className="fixed inset-0 z-50 bg-stone-950/35 flex items-center justify-center px-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-orange-200 p-6 space-y-5 shadow-lg">
            <div className="space-y-1">
              <h2 className="text-xl font-extrabold text-stone-950">
                どのゲームにする？
              </h2>
              <p className="text-xs text-stone-600">
                作成後に3桁の部屋番号が発行されます。
              </p>
            </div>

            <div className="space-y-3">
              {GAME_OPTIONS.map((game) => {
                const isSelected = selectedGame === game.id;
                return (
                  <button
                    key={game.id}
                    type="button"
                    disabled={game.disabled}
                    onClick={() => setSelectedGame(game.id)}
                    className={`w-full text-left rounded-xl border p-4 transition ${
                      game.disabled
                        ? "bg-stone-50 border-stone-200 text-stone-400 cursor-not-allowed"
                        : isSelected
                        ? "bg-orange-50 border-orange-500 text-stone-950"
                        : "bg-white border-orange-200 text-stone-900 hover:bg-orange-50/50"
                    }`}
                  >
                    <div className="font-bold text-base">{game.name}</div>
                    <p
                      className={`text-xs mt-1 ${
                        game.disabled ? "text-stone-400" : "text-stone-600"
                      }`}
                    >
                      {game.description}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowGameModal(false)}
                className="rounded-xl bg-white border border-orange-300 px-4 py-2.5 text-sm font-bold text-stone-900 hover:bg-orange-50"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreateRoom}
                className="rounded-xl bg-orange-500 text-stone-950 font-bold px-5 py-2.5 text-sm hover:bg-orange-400 disabled:opacity-50"
              >
                {busy ? "作成中..." : "このゲームで作成"}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}