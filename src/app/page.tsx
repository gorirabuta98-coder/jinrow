"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";

type Phase = "lobby" | "night" | "day" | "ended";
type Role = "villager" | "werewolf" | "seer" | "hunter";

type Room = {
  id: string;
  code: string;
  phase: Phase;
  day: number;
  winner: "village" | "werewolf" | null;
  last_message: string | null;
};

type Player = {
  id: string;
  room_id: string;
  name: string;
  role: Role | null;
  is_alive: boolean;
  vote_target_id: string | null;
  night_target_id: string | null;
  guard_target_id: string | null;
  seer_result: string | null;
};

const ROLE_LABEL: Record<Role, string> = {
  villager: "村人（市民陣営）",
  werewolf: "人狼（人狼陣営）",
  seer: "占い師（市民陣営）",
  hunter: "狩人（市民陣営）",
};

function makeRoomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "";
  for (let i = 0; i < 4; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export default function Home() {
  const [roomCodeInput, setRoomCodeInput] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [room, setRoom] = useState<Room | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [myPlayerId, setMyPlayerId] = useState<string | null>(null);
  const [revealRole, setRevealRole] = useState(false);
  const [selectedTarget, setSelectedTarget] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [busy, setBusy] = useState(false);

  const me = useMemo(
    () => players.find((p) => p.id === myPlayerId) ?? null,
    [players, myPlayerId]
  );

  const alivePlayers = useMemo(() => players.filter((p) => p.is_alive), [players]);

  async function refreshRoom(roomId: string) {
    const [{ data: r }, { data: p }] = await Promise.all([
      supabase.from("rooms").select("*").eq("id", roomId).single(),
      supabase
        .from("players")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: true }),
    ]);
    if (r) setRoom(r as Room);
    if (p) setPlayers(p as Player[]);
  }

  useEffect(() => {
    if (!room?.id) return;

    const channel = supabase
      .channel(`room-${room.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "rooms", filter: `id=eq.${room.id}` },
        () => {
          refreshRoom(room.id);
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "players", filter: `room_id=eq.${room.id}` },
        () => {
          refreshRoom(room.id);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room?.id]);

  async function handleCreateRoom() {
    if (!playerName.trim()) {
      setStatusMsg("名前を入力してな。");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const code = makeRoomCode();
      const { data: createdRoom, error: rErr } = await supabase
        .from("rooms")
        .insert({ code, phase: "lobby", day: 1, last_message: "部屋を作成しました。" })
        .select()
        .single();
      if (rErr || !createdRoom) throw rErr ?? new Error("部屋作成失敗");

      const { data: createdPlayer, error: pErr } = await supabase
        .from("players")
        .insert({ room_id: createdRoom.id, name: playerName.trim() })
        .select()
        .single();
      if (pErr || !createdPlayer) throw pErr ?? new Error("参加失敗");

      setMyPlayerId(createdPlayer.id);
      await refreshRoom(createdRoom.id);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "エラーが発生しました");
    } finally {
      setBusy(false);
    }
  }

  async function handleJoinRoom() {
    if (!playerName.trim() || !roomCodeInput.trim()) {
      setStatusMsg("部屋コードと名前の両方を入力してな。");
      return;
    }
    setBusy(true);
    setStatusMsg("");
    try {
      const code = roomCodeInput.trim().toUpperCase();
      const { data: targetRoom, error: rErr } = await supabase
        .from("rooms")
        .select("*")
        .eq("code", code)
        .single();
      if (rErr || !targetRoom) throw new Error("部屋が見つかりません。");

      const { data: createdPlayer, error: pErr } = await supabase
        .from("players")
        .insert({ room_id: targetRoom.id, name: playerName.trim() })
        .select()
        .single();
      if (pErr || !createdPlayer) throw pErr ?? new Error("参加失敗");

      setMyPlayerId(createdPlayer.id);
      await refreshRoom(targetRoom.id);
    } catch (e: unknown) {
      setStatusMsg(e instanceof Error ? e.message : "エラーが発生しました");
    } finally {
      setBusy(false);
    }
  }

  // 簡易役職配布（4人以上推奨。3人以下でも動くようにフォールバック）
  async function handleStartGame() {
    if (!room) return;
    if (players.length < 3) {
      setStatusMsg("まずは3人以上で始めてな（テスト用に別タブで参加OK）。");
      return;
    }
    setBusy(true);
    try {
      const n = players.length;
      const roles: Role[] = [];
      const wolfCount = n >= 6 ? 2 : 1;
      for (let i = 0; i < wolfCount; i++) roles.push("werewolf");
      roles.push("seer");
      if (n >= 4) roles.push("hunter");
      while (roles.length < n) roles.push("villager");

      // シャッフル
      for (let i = roles.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [roles[i], roles[j]] = [roles[j], roles[i]];
      }

      await Promise.all(
        players.map((p, idx) =>
          supabase
            .from("players")
            .update({
              role: roles[idx],
              is_alive: true,
              vote_target_id: null,
              night_target_id: null,
              guard_target_id: null,
              seer_result: null,
            })
            .eq("id", p.id)
        )
      );

      await supabase
        .from("rooms")
        .update({
          phase: "night",
          day: 1,
          winner: null,
          last_message: "1日目の夜になりました。各役職は行動してください。",
        })
        .eq("id", room.id);

      setSelectedTarget("");
      setRevealRole(false);
      await refreshRoom(room.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleNightAction() {
    if (!room || !me || !me.is_alive || !selectedTarget) return;
    setBusy(true);
    try {
      if (me.role === "werewolf") {
        await supabase
          .from("players")
          .update({ night_target_id: selectedTarget })
          .eq("id", me.id);
        setStatusMsg("襲撃対象を送信しました。");
      } else if (me.role === "hunter") {
        await supabase
          .from("players")
          .update({ guard_target_id: selectedTarget })
          .eq("id", me.id);
        setStatusMsg("護衛対象を送信しました。");
      } else if (me.role === "seer") {
        const target = players.find((p) => p.id === selectedTarget);
        const isWolf = target?.role === "werewolf";
        const resultText = target
          ? `${target.name} は ${isWolf ? "人狼（黒）" : "人間（白）"}`
          : "結果なし";
        await supabase
          .from("players")
          .update({ night_target_id: selectedTarget, seer_result: resultText })
          .eq("id", me.id);
        setStatusMsg(`占い結果：${resultText}`);
      }
      setSelectedTarget("");
      await refreshRoom(room.id);
    } finally {
      setBusy(false);
    }
  }

  function judgeWinner(list: Player[]): "village" | "werewolf" | null {
    const alive = list.filter((p) => p.is_alive);
    const wolves = alive.filter((p) => p.role === "werewolf").length;
    const humans = alive.length - wolves;
    if (wolves === 0) return "village";
    if (wolves >= humans) return "werewolf";
    return null;
  }

  // 夜解決 → 朝/昼へ（MVPではGMボタンとして誰でも押せるようにしておく）
  async function handleResolveNight() {
    if (!room) return;
    setBusy(true);
    try {
      const alive = players.filter((p) => p.is_alive);
      const wolfTargets = alive
        .filter((p) => p.role === "werewolf" && p.night_target_id)
        .map((p) => p.night_target_id as string);
      const guardTargets = alive
        .filter((p) => p.role === "hunter" && p.guard_target_id)
        .map((p) => p.guard_target_id as string);

      // 一番多い襲撃先を採用
      let attackTargetId: string | null = null;
      if (wolfTargets.length > 0) {
        const counts = new Map<string, number>();
        for (const id of wolfTargets) counts.set(id, (counts.get(id) ?? 0) + 1);
        attackTargetId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }

      const isGuarded = attackTargetId ? guardTargets.includes(attackTargetId) : false;
      let message = `${room.day}日目の朝。昨晩の犠牲者はいませんでした。`;

      const nextPlayers = players.map((p) => ({ ...p }));
      if (attackTargetId && !isGuarded) {
        const victim = nextPlayers.find((p) => p.id === attackTargetId);
        if (victim) {
          victim.is_alive = false;
          await supabase.from("players").update({ is_alive: false }).eq("id", victim.id);
          message = `${room.day}日目の朝。${victim.name} が無残な姿で発見されました。`;
        }
      } else if (attackTargetId && isGuarded) {
        message = `${room.day}日目の朝。狩人の護衛により誰も死にませんでした！`;
      }

      // 次の夜に向けて選択をリセット
      await Promise.all(
        players.map((p) =>
          supabase
            .from("players")
            .update({ vote_target_id: null, night_target_id: null, guard_target_id: null })
            .eq("id", p.id)
        )
      );

      const winner = judgeWinner(nextPlayers);
      await supabase
        .from("rooms")
        .update({
          phase: winner ? "ended" : "day",
          winner,
          last_message: winner
            ? `${message} ／ 勝敗：${winner === "village" ? "村人陣営の勝利！" : "人狼陣営の勝利！"}`
            : message,
        })
        .eq("id", room.id);

      setSelectedTarget("");
      await refreshRoom(room.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleVote() {
    if (!room || !me || !me.is_alive || !selectedTarget) return;
    setBusy(true);
    try {
      await supabase
        .from("players")
        .update({ vote_target_id: selectedTarget })
        .eq("id", me.id);
      setStatusMsg("投票しました。");
      setSelectedTarget("");
      await refreshRoom(room.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveVote() {
    if (!room) return;
    setBusy(true);
    try {
      const alive = players.filter((p) => p.is_alive);
      const counts = new Map<string, number>();
      for (const p of alive) {
        if (p.vote_target_id) {
          counts.set(p.vote_target_id, (counts.get(p.vote_target_id) ?? 0) + 1);
        }
      }

      const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const nextPlayers = players.map((p) => ({ ...p }));
      let message = "投票の結果、処刑は見送られました。";

      if (sorted.length > 0 && (sorted.length === 1 || sorted[0][1] > sorted[1][1])) {
        const targetId = sorted[0][0];
        const victim = nextPlayers.find((p) => p.id === targetId);
        if (victim) {
          victim.is_alive = false;
          await supabase.from("players").update({ is_alive: false }).eq("id", victim.id);
          message = `投票の結果、${victim.name} が処刑されました。`;
        }
      }

      const winner = judgeWinner(nextPlayers);
      if (winner) {
        await supabase
          .from("rooms")
          .update({
            phase: "ended",
            winner,
            last_message: `${message} ／ 勝敗：${winner === "village" ? "村人陣営の勝利！" : "人狼陣営の勝利！"}`,
          })
          .eq("id", room.id);
      } else {
        const nextDay = room.day + 1;
        await Promise.all(
          players.map((p) =>
            supabase
              .from("players")
              .update({ vote_target_id: null, night_target_id: null, guard_target_id: null })
              .eq("id", p.id)
          )
        );
        await supabase
          .from("rooms")
          .update({
            phase: "night",
            day: nextDay,
            last_message: `${message} ${nextDay}日目の夜になりました。`,
          })
          .eq("id", room.id);
      }

      setSelectedTarget("");
      await refreshRoom(room.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6">
      <div className="max-w-2xl mx-auto space-y-6">
        <header className="flex items-center justify-between border-b border-zinc-800 pb-4">
          <div>
            <h1 className="text-2xl font-bold">GMレス人狼（MVP）</h1>
            <p className="text-sm text-zinc-400">司会なし・各自の端末で役職確認＆夜行動</p>
          </div>
          {room && (
            <div className="text-right">
              <div className="text-xs text-zinc-400">部屋コード</div>
              <div className="text-xl font-mono font-bold tracking-widest text-amber-400">
                {room.code}
              </div>
            </div>
          )}
        </header>

        {statusMsg && (
          <div className="rounded-lg bg-zinc-900 border border-zinc-700 px-4 py-2 text-sm text-amber-300">
            {statusMsg}
          </div>
        )}

        {!room ? (
          <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-6 space-y-4">
            <div>
              <label className="block text-sm text-zinc-300 mb-1">あなたの名前</label>
              <input
                className="w-full rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2"
                placeholder="例：ゴリル"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <button
                onClick={handleCreateRoom}
                disabled={busy}
                className="rounded-lg bg-amber-500 text-zinc-950 font-bold py-3 hover:bg-amber-400 disabled:opacity-50"
              >
                新しく部屋を作る
              </button>

              <div className="flex gap-2">
                <input
                  className="flex-1 rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2 uppercase"
                  placeholder="部屋コード"
                  value={roomCodeInput}
                  onChange={(e) => setRoomCodeInput(e.target.value)}
                />
                <button
                  onClick={handleJoinRoom}
                  disabled={busy}
                  className="rounded-lg bg-zinc-700 font-bold px-4 py-2 hover:bg-zinc-600 disabled:opacity-50"
                >
                  参加
                </button>
              </div>
            </div>
          </section>
        ) : (
          <>
            {/* ステータス＆アナウンス */}
            <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 space-y-2">
              <div className="flex items-center justify-between text-sm text-zinc-400">
                <span>{room.day}日目</span>
                <span className="uppercase font-semibold text-zinc-200">{room.phase}</span>
              </div>
              <p className="text-base font-medium text-zinc-100">
                {room.last_message ?? "進行中..."}
              </p>
            </section>

            {/* 自分だけの役職カード */}
            {me && (
              <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-zinc-400">
                    あなた：{me.name}（{me.is_alive ? "生存" : "死亡"}）
                  </span>
                  <button
                    onClick={() => setRevealRole((v) => !v)}
                    className="rounded-lg bg-zinc-800 border border-zinc-700 px-3 py-1 text-sm hover:bg-zinc-700"
                  >
                    {revealRole ? "役職を隠す" : "自分だけ役職を見る"}
                  </button>
                </div>

                {revealRole && (
                  <div className="rounded-lg bg-zinc-950 border border-amber-500/40 p-4 space-y-1">
                    <div className="text-lg font-bold text-amber-400">
                      {me.role ? ROLE_LABEL[me.role] : "未配布"}
                    </div>
                    {me.role === "seer" && me.seer_result && (
                      <div className="text-sm text-sky-300">最新占い結果：{me.seer_result}</div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* プレイヤー一覧 */}
            <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 space-y-2">
              <h2 className="text-sm font-semibold text-zinc-300">
                参加者（{players.length}人 / 生存{alivePlayers.length}人）
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {players.map((p) => (
                  <div
                    key={p.id}
                    className={`rounded-lg border px-3 py-2 text-sm ${
                      p.is_alive
                        ? "bg-zinc-950 border-zinc-700"
                        : "bg-zinc-950/40 border-zinc-900 text-zinc-500 line-through"
                    }`}
                  >
                    {p.name}
                    {p.id === myPlayerId && (
                      <span className="ml-1 text-xs text-amber-400">(自分)</span>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* フェーズ別アクション */}
            <section className="rounded-xl bg-zinc-900 border border-zinc-800 p-4 space-y-4">
              {room.phase === "lobby" && (
                <button
                  onClick={handleStartGame}
                  disabled={busy}
                  className="w-full rounded-lg bg-amber-500 text-zinc-950 font-bold py-3 hover:bg-amber-400 disabled:opacity-50"
                >
                  役職を配ってゲーム開始
                </button>
              )}

              {room.phase === "night" && me?.is_alive && (
                <div className="space-y-3">
                  <div className="text-sm font-semibold text-zinc-200">
                    {me.role === "werewolf" && "夜の行動：襲撃する相手を選んでな"}
                    {me.role === "hunter" && "夜の行動：護衛する相手を選んでな"}
                    {me.role === "seer" && "夜の行動：占う相手を選んでな"}
                    {me.role === "villager" && "村人は夜に行動なし。他の役職が終わるのを待ってな。"}
                  </div>

                  {me.role !== "villager" && (
                    <div className="flex gap-2">
                      <select
                        className="flex-1 rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2"
                        value={selectedTarget}
                        onChange={(e) => setSelectedTarget(e.target.value)}
                      >
                        <option value="">対象を選択</option>
                        {alivePlayers
                          .filter((p) => p.id !== me.id || me.role === "hunter")
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                      </select>
                      <button
                        onClick={handleNightAction}
                        disabled={busy || !selectedTarget}
                        className="rounded-lg bg-rose-600 font-bold px-4 py-2 hover:bg-rose-500 disabled:opacity-50"
                      >
                        決定
                      </button>
                    </div>
                  )}

                  <button
                    onClick={handleResolveNight}
                    disabled={busy}
                    className="w-full rounded-lg bg-zinc-800 border border-zinc-700 py-2 text-sm hover:bg-zinc-700"
                  >
                    夜を終了して朝へ進める（GM代行）
                  </button>
                </div>
              )}

              {room.phase === "day" && me?.is_alive && (
                <div className="space-y-3">
                  <div className="text-sm font-semibold text-zinc-200">
                    昼の投票：処刑したい相手を選んでな
                  </div>
                  <div className="flex gap-2">
                    <select
                      className="flex-1 rounded-lg bg-zinc-950 border border-zinc-700 px-3 py-2"
                      value={selectedTarget}
                      onChange={(e) => setSelectedTarget(e.target.value)}
                    >
                      <option value="">投票先を選択</option>
                      {alivePlayers
                        .filter((p) => p.id !== me.id)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <button
                      onClick={handleVote}
                      disabled={busy || !selectedTarget}
                      className="rounded-lg bg-amber-500 text-zinc-950 font-bold px-4 py-2 hover:bg-amber-400 disabled:opacity-50"
                    >
                      投票する
                    </button>
                  </div>

                  <button
                    onClick={handleResolveVote}
                    disabled={busy}
                    className="w-full rounded-lg bg-zinc-800 border border-zinc-700 py-2 text-sm hover:bg-zinc-700"
                  >
                    投票を集計して次へ進める（GM代行）
                  </button>
                </div>
              )}

              {room.phase === "ended" && (
                <button
                  onClick={handleStartGame}
                  disabled={busy}
                  className="w-full rounded-lg bg-amber-500 text-zinc-950 font-bold py-3 hover:bg-amber-400"
                >
                  もう一度遊ぶ（役職再配布）
                </button>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}