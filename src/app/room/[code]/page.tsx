"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { WerewolfGame } from "@/games/werewolf/WerewolfGame";
import type { PlayerRow, RoomRow } from "@/games/types";

const GAME_NAME_MAP: Record<string, string> = {
  werewolf: "GMレス人狼",
};

function RoomContent() {
  const params = useParams<{ code: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const code = params?.code ?? "";
  const queryPlayerId = searchParams.get("playerId") ?? "";

  const [effectivePlayerId, setEffectivePlayerId] = useState(queryPlayerId);
  const [room, setRoom] = useState<RoomRow | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [banner, setBanner] = useState("");
  const [fetchError, setFetchError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!code) return;
    const storageKey = `ww_player_${code}`;
    if (queryPlayerId) {
      window.localStorage.setItem(storageKey, queryPlayerId);
      setEffectivePlayerId(queryPlayerId);
      return;
    }
    const saved = window.localStorage.getItem(storageKey) ?? "";
    if (saved) {
      setEffectivePlayerId(saved);
    }
  }, [code, queryPlayerId]);

  const refreshRoom = useCallback(async () => {
    if (!code) return;
    setFetchError("");

    const { data: roomData, error: roomError } = await supabase
      .from("rooms")
      .select("*")
      .eq("code", code)
      .single();

    if (roomError || !roomData) {
      setRoom(null);
      setFetchError(roomError?.message ?? "部屋が見つかりませんでした。");
      setLoading(false);
      return;
    }

    const { data: playerData, error: playerError } = await supabase
      .from("players")
      .select("*")
      .eq("room_id", roomData.id);

    if (playerError) {
      setFetchError(`参加者取得エラー: ${playerError.message}`);
    }

    setRoom(roomData as RoomRow);
    setPlayers((playerData ?? []) as PlayerRow[]);
    setLoading(false);
  }, [code]);

  useEffect(() => {
    refreshRoom();

    const channel = supabase
      .channel(`room-${code}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms" },
        () => refreshRoom()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "players" },
        () => refreshRoom()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [code, refreshRoom]);

  const me = useMemo(
    () => players.find((p) => p.id === effectivePlayerId) ?? null,
    [players, effectivePlayerId]
  );

  const isHost = Boolean(
    me &&
      room &&
      (room.host_player_id === me.id ||
        (!room.host_player_id && players[0]?.id === me.id))
  );
  const gameName = room ? GAME_NAME_MAP[room.game_type] ?? room.game_type : "";

  if (loading) {
    return (
      <main className="min-h-screen bg-white text-stone-900 p-6">
        <div className="max-w-4xl mx-auto text-sm text-stone-600">読み込み中...</div>
      </main>
    );
  }

  if (!room) {
    return (
      <main className="min-h-screen bg-white text-stone-900 p-6">
        <div className="max-w-4xl mx-auto rounded-xl bg-white border border-orange-200 p-6 space-y-4">
          <p className="text-sm font-semibold">
            部屋が見つかりませんでした（番号：{code}）。
          </p>
          {fetchError && (
            <p className="text-xs text-orange-700 break-all">{fetchError}</p>
          )}
          <button
            type="button"
            onClick={() => router.push("/")}
            className="rounded-lg bg-orange-500 text-stone-950 font-bold px-4 py-2 text-sm"
          >
            ロビーへ戻る
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-white text-stone-900">
      <div className="max-w-4xl mx-auto px-4 py-6 space-y-4">
        {/* ヘッダー */}
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white border border-orange-200 px-4 py-3 shadow-sm">
          <div>
            <div className="text-xs font-bold text-orange-600">{gameName}</div>
            <h1 className="text-2xl font-extrabold text-stone-950">
              部屋番号：{room.code}
            </h1>
          </div>
          <button
            type="button"
            onClick={() => router.push("/")}
            className="rounded-lg bg-white border border-orange-300 px-4 py-2 text-xs font-bold text-stone-900 hover:bg-orange-50"
          >
            ロビーへ戻る
          </button>
        </header>

        {/* エラー表示 */}
        {fetchError && (
          <div className="rounded-xl bg-orange-50 border border-orange-400 px-4 py-3 text-xs font-semibold text-stone-950 break-all">
            {fetchError}
          </div>
        )}

        {/* バナー */}
        {banner && (
          <div className="rounded-xl bg-orange-50 border border-orange-300 px-4 py-3 text-sm font-semibold text-stone-900">
            {banner}
          </div>
        )}

        {/* 参加者一覧 */}
        <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-2 shadow-sm">
          <div className="text-xs font-semibold text-stone-600">
            参加者（{players.length}人）
          </div>
          {players.length === 0 ? (
            <p className="text-xs text-stone-600">
              参加者データが取得できていません。
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {players.map((p) => {
                const isMe = me?.id === p.id;
                const isRoomHost =
                  room.host_player_id === p.id ||
                  (!room.host_player_id && players[0]?.id === p.id);
                return (
                  <span
                    key={p.id}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                      isMe
                        ? "bg-orange-50 border-orange-400 text-stone-950"
                        : "bg-white border-orange-200 text-stone-800"
                    }`}
                  >
                    {p.name}
                    {isRoomHost ? "（ホスト）" : ""}
                    {isMe ? "（自分）" : ""}
                  </span>
                );
              })}
            </div>
          )}
        </section>

        {/* ゲーム本体 */}
        {room.game_type === "werewolf" ? (
          <WerewolfGame
            room={room}
            players={players}
            me={me}
            isHost={isHost}
            refreshRoom={refreshRoom}
            setBanner={setBanner}
          />
        ) : (
          <section className="rounded-xl bg-white border border-orange-200 p-4 text-sm text-stone-700">
            未対応のゲーム種別です：{room.game_type}
          </section>
        )}
      </div>
    </main>
  );
}

export default function RoomPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-white text-stone-900 p-6">
          <div className="max-w-4xl mx-auto text-sm text-stone-600">読み込み中...</div>
        </main>
      }
    >
      <RoomContent />
    </Suspense>
  );
}