"use client";

import { useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { GameViewProps, PlayerRow } from "@/games/types";

type Role =
  | "villager"
  | "werewolf"
  | "seer"
  | "knight"
  | "madman"
  | "hunter"
  | "baker"
  | "medium";

type WwStep = "setup" | "confirm" | "night" | "day" | "ended";

const ROLE_LABEL: Record<Role, string> = {
  villager: "村人（白）",
  werewolf: "人狼（黒）",
  seer: "占い師（白）",
  knight: "騎士（白）",
  madman: "狂人（白・人狼陣営）",
  hunter: "ハンター（白）",
  baker: "パン屋（白）",
  medium: "霊媒師（白）",
};

const ALL_ROLES: Role[] = [
  "villager",
  "werewolf",
  "seer",
  "knight",
  "madman",
  "hunter",
  "baker",
  "medium",
];

const PLAYER_COUNT_OPTIONS = [7, 8, 9, 10, 11, 12, 13] as const;
type PlayerCountOption = (typeof PLAYER_COUNT_OPTIONS)[number];

function clampPlayerCount(value: number): PlayerCountOption {
  if (value <= 7) return 7;
  if (value >= 13) return 13;
  return value as PlayerCountOption;
}

function getStr(obj: Record<string, unknown>, key: string): string | null {
  const v = obj[key];
  return typeof v === "string" ? v : null;
}

function getNum(obj: Record<string, unknown>, key: string, fallback: number): number {
  const v = obj[key];
  return typeof v === "number" ? v : fallback;
}

function getBool(obj: Record<string, unknown>, key: string): boolean {
  return obj[key] === true;
}

function isWolfSide(role: string | null): boolean {
  return role === "werewolf" || role === "madman";
}

function defaultRoleSlots(count: number): Role[] {
  const slots: Role[] = [];
  const wolfCount = count >= 10 ? 3 : 2;
  for (let i = 0; i < wolfCount; i++) slots.push("werewolf");
  slots.push("seer", "knight", "medium", "madman", "baker");
  if (count >= 8) slots.push("hunter");
  while (slots.length < count) slots.push("villager");
  return slots.slice(0, count);
}

export function WerewolfGame({
  room,
  players,
  me,
  isHost,
  refreshRoom,
  setBanner,
}: GameViewProps) {
  const [revealRole, setRevealRole] = useState(true);
  const [targetId, setTargetId] = useState("");
  const [busy, setBusy] = useState(false);

  const rawMaxPlayers = getNum(room.state, "maxPlayers", 8);
  const maxPlayers = clampPlayerCount(rawMaxPlayers);
  const day = getNum(room.state, "day", 1);
  const step = (getStr(room.state, "wwStep") as WwStep | null) ?? "setup";
  const lastMessage = getStr(room.state, "lastMessage") ?? "";

  const savedSlots = Array.isArray(room.state.roleSlots)
    ? (room.state.roleSlots.filter((r): r is Role =>
        ALL_ROLES.includes(r as Role)
      ) as Role[])
    : [];

  const [draftMaxPlayers, setDraftMaxPlayers] = useState<PlayerCountOption>(maxPlayers);
  const [draftRoles, setDraftRoles] = useState<Role[]>(
    savedSlots.length === maxPlayers ? savedSlots : defaultRoleSlots(maxPlayers)
  );

  const myRole = (me?.role as Role | null) ?? null;
  const hasConfirmed = me ? getBool(me.private_data, "confirmed") : false;
  const myFirstNightWhite = me ? getStr(me.private_data, "firstNightWhite") : null;
  const mySeerResult = me ? getStr(me.private_data, "seerResult") : null;
  const myGuardResult = me ? getStr(me.private_data, "guardResult") : null;
  const myMediumResult = me ? getStr(me.private_data, "mediumResult") : null;
  const myWolfTarget = me ? getStr(me.private_data, "wolfTargetId") : null;
  const myGuardTarget = me ? getStr(me.private_data, "guardTargetId") : null;
  const myHunterTarget = me ? getStr(me.private_data, "hunterTargetId") : null;
  const myVoteTarget = me ? getStr(me.private_data, "voteTargetId") : null;

  const alivePlayers = useMemo(() => players.filter((p) => p.is_alive), [players]);
  const allConfirmed = useMemo(
    () => players.length > 0 && players.every((p) => getBool(p.private_data, "confirmed")),
    [players]
  );

  function syncDraftCount(nextCount: number) {
    const clamped = clampPlayerCount(nextCount);
    setDraftMaxPlayers(clamped);
    setDraftRoles((prev) => {
      if (prev.length === clamped) return prev;
      if (prev.length > clamped) return prev.slice(0, clamped);
      const next = [...prev];
      while (next.length < clamped) next.push("villager");
      return next;
    });
  }

  function updateRoleSlot(index: number, role: Role) {
    setDraftRoles((prev) => {
      const next = [...prev];
      next[index] = role;
      return next;
    });
  }

  async function handleSaveCapacity() {
    if (!isHost) return;
    setBusy(true);
    try {
      const roles = defaultRoleSlots(draftMaxPlayers);
      setDraftRoles(roles);
      await supabase
        .from("rooms")
        .update({
          state: {
            ...room.state,
            maxPlayers: draftMaxPlayers,
            roleSlots: roles,
            lastMessage: `定員を${draftMaxPlayers}人に設定しました。`,
          },
        })
        .eq("id", room.id);
      setBanner(`定員を${draftMaxPlayers}枠に設定したで。`);
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleStartGame() {
    if (!isHost) return;
    if (players.length !== draftMaxPlayers) {
      setBanner(
        `今は${players.length}/${draftMaxPlayers}人。${draftMaxPlayers}人揃ってからゲーム開始してな。`
      );
      return;
    }

    setBusy(true);
    try {
      const shuffled = [...draftRoles];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      const assigned = players.map((p, idx) => ({
        player: p,
        role: shuffled[idx],
      }));

      // 初日ラン白：占い師本人に「自分以外の白（人狼以外）」からランダムで1人伝える
      const whiteCandidates = assigned.filter((a) => a.role !== "werewolf");

      await Promise.all(
        assigned.map(({ player, role }) => {
          let firstNightWhite: string | null = null;
          if (role === "seer") {
            const pool = whiteCandidates.filter((c) => c.player.id !== player.id);
            const chosen =
              pool[Math.floor(Math.random() * pool.length)] ??
              whiteCandidates[Math.floor(Math.random() * whiteCandidates.length)];
            if (chosen) {
              firstNightWhite = `${chosen.player.name} は 白（初日ラン白）`;
            }
          }

          return supabase
            .from("players")
            .update({
              role,
              is_alive: true,
              private_data: {
                confirmed: false,
                ...(firstNightWhite ? { firstNightWhite } : {}),
              },
            })
            .eq("id", player.id);
        })
      );

      await supabase
        .from("rooms")
        .update({
          phase: "playing",
          state: {
            ...room.state,
            maxPlayers: draftMaxPlayers,
            roleSlots: draftRoles,
            day: 1,
            wwStep: "confirm",
            lastMessage:
              "ゲーム開始！各自の役職を確認して「見ました」を押してください。全員確認できたら1日目夜へ進みます。",
          },
        })
        .eq("id", room.id);

      setRevealRole(true);
      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmRole() {
    if (!me) return;
    setBusy(true);
    try {
      await supabase
        .from("players")
        .update({ private_data: { ...me.private_data, confirmed: true } })
        .eq("id", me.id);
      setBanner("役職確認チェックをつけたで。");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleEnterNight() {
    if (!isHost) return;
    setBusy(true);
    try {
      await supabase
        .from("rooms")
        .update({
          state: {
            ...room.state,
            wwStep: "night",
            lastMessage: `${day}日目の夜になりました。対象役職は行動してください。`,
          },
        })
        .eq("id", room.id);
      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleNightAction() {
    if (!me || !me.is_alive || !myRole || !targetId) return;
    setBusy(true);
    try {
      const nextPrivate = { ...me.private_data };
      const target = players.find((p) => p.id === targetId);

      if (myRole === "werewolf") {
        nextPrivate.wolfTargetId = targetId;
        setBanner(`襲撃対象を「${target?.name ?? ""}」に設定しました。`);
      } else if (myRole === "knight") {
        nextPrivate.guardTargetId = targetId;
        setBanner(`護衛対象を「${target?.name ?? ""}」に設定しました。`);
      } else if (myRole === "seer") {
        const isBlack = target?.role === "werewolf";
        const resultText = target
          ? `${target.name} は ${isBlack ? "黒（人狼）" : "白"}`
          : "結果なし";
        nextPrivate.seerTargetId = targetId;
        nextPrivate.seerResult = resultText;
        setBanner(`占い結果：${resultText}`);
      } else if (myRole === "hunter") {
        nextPrivate.hunterTargetId = targetId;
        setBanner(`噛まれた時の道連れ対象を「${target?.name ?? ""}」に設定しました。`);
      }

      await supabase.from("players").update({ private_data: nextPrivate }).eq("id", me.id);
      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  function judgeWinner(list: PlayerRow[]): "village" | "werewolf" | null {
    const alive = list.filter((p) => p.is_alive);
    const wolves = alive.filter((p) => p.role === "werewolf").length;
    const wolfSideAlive = alive.filter((p) => isWolfSide(p.role)).length;
    const nonWolfSideAlive = alive.length - wolfSideAlive;
    if (wolves === 0) return "village";
    if (wolfSideAlive >= nonWolfSideAlive) return "werewolf";
    return null;
  }

  async function applyHunterBiteShot(
    bittenVictim: PlayerRow | undefined,
    nextPlayers: PlayerRow[]
  ): Promise<string> {
    if (!bittenVictim || bittenVictim.role !== "hunter") return "";
    const shotId = getStr(bittenVictim.private_data, "hunterTargetId");
    if (!shotId) return "";
    const shotTarget = nextPlayers.find((p) => p.id === shotId && p.is_alive);
    if (!shotTarget) return "";
    shotTarget.is_alive = false;
    await supabase.from("players").update({ is_alive: false }).eq("id", shotTarget.id);
    return ` ハンターが道連れに ${shotTarget.name} を撃ち抜きました！`;
  }

  async function handleResolveNight() {
    if (!isHost) return;
    setBusy(true);
    try {
      const alive = players.filter((p) => p.is_alive);
      const wolfTargets = alive
        .filter((p) => p.role === "werewolf")
        .map((p) => getStr(p.private_data, "wolfTargetId"))
        .filter((v): v is string => Boolean(v));

      const aliveKnights = alive.filter((p) => p.role === "knight");

      let attackTargetId: string | null = null;
      if (wolfTargets.length > 0) {
        const counts = new Map<string, number>();
        for (const id of wolfTargets) counts.set(id, (counts.get(id) ?? 0) + 1);
        attackTargetId = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
      }

      const nextPlayers = players.map((p) => ({ ...p }));
      let anyGuardedSuccess = false;
      let msg = `${day}日目の朝。昨晩の犠牲者はいませんでした。`;

      await Promise.all(
        aliveKnights.map((knight) => {
          const guardedId = getStr(knight.private_data, "guardTargetId");
          const guardedName = nextPlayers.find((p) => p.id === guardedId)?.name ?? "なし";
          const succeeded = Boolean(attackTargetId && guardedId === attackTargetId);
          if (succeeded) anyGuardedSuccess = true;

          const guardResult = guardedId
            ? succeeded
              ? `${guardedName} を守れました（護衛成功）`
              : `${guardedName} を守れませんでした（襲撃なし or 別対象）`
            : "護衛対象なし";

          return supabase
            .from("players")
            .update({
              private_data: { ...knight.private_data, guardResult },
            })
            .eq("id", knight.id);
        })
      );

      if (attackTargetId && !anyGuardedSuccess) {
        const victim = nextPlayers.find((p) => p.id === attackTargetId);
        if (victim) {
          victim.is_alive = false;
          await supabase.from("players").update({ is_alive: false }).eq("id", victim.id);
          msg = `${day}日目の朝。${victim.name} が襲撃されました。`;
          msg += await applyHunterBiteShot(victim, nextPlayers);
        }
      } else if (attackTargetId && anyGuardedSuccess) {
        msg = `${day}日目の朝。騎士の護衛により誰も死にませんでした！`;
      }

      const bakerAlive = nextPlayers.some((p) => p.is_alive && p.role === "baker");
      if (bakerAlive) {
        msg += " 今日も美味しいパンが焼けました。";
      }

      await Promise.all(
        players.map((p) => {
          const copy = { ...p.private_data };
          delete copy.wolfTargetId;
          delete copy.guardTargetId;
          delete copy.seerTargetId;
          delete copy.voteTargetId;
          return supabase.from("players").update({ private_data: copy }).eq("id", p.id);
        })
      );

      const winner = judgeWinner(nextPlayers);
      await supabase
        .from("rooms")
        .update({
          phase: winner ? "ended" : "playing",
          state: {
            ...room.state,
            day,
            wwStep: winner ? "ended" : "day",
            lastMessage: winner
              ? `${msg} ／ ${winner === "village" ? "村人陣営の勝利！" : "人狼陣営の勝利！"}`
              : msg,
          },
        })
        .eq("id", room.id);

      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleVote() {
    if (!me || !me.is_alive || !targetId) return;
    setBusy(true);
    try {
      await supabase
        .from("players")
        .update({ private_data: { ...me.private_data, voteTargetId: targetId } })
        .eq("id", me.id);
      setBanner("投票を送信しました。");
      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  async function handleResolveVote() {
    if (!isHost) return;
    setBusy(true);
    try {
      const alive = players.filter((p) => p.is_alive);
      const counts = new Map<string, number>();
      for (const p of alive) {
        const v = getStr(p.private_data, "voteTargetId");
        if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
      }

      const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
      const nextPlayers = players.map((p) => ({ ...p }));
      let msg = "投票の結果、処刑は見送られました。";
      let executedVictim: PlayerRow | undefined;

      if (sorted.length > 0 && (sorted.length === 1 || sorted[0][1] > sorted[1][1])) {
        const victim = nextPlayers.find((p) => p.id === sorted[0][0]);
        if (victim) {
          victim.is_alive = false;
          executedVictim = victim;
          await supabase.from("players").update({ is_alive: false }).eq("id", victim.id);
          msg = `投票の結果、${victim.name} が処刑されました。`;
        }
      }

      if (executedVictim) {
        const isBlack = executedVictim.role === "werewolf";
        const mediumText = `${executedVictim.name} は ${isBlack ? "黒（人狼）" : "白"}`;
        await Promise.all(
          nextPlayers
            .filter((p) => p.role === "medium")
            .map((m) =>
              supabase
                .from("players")
                .update({
                  private_data: { ...m.private_data, mediumResult: mediumText },
                })
                .eq("id", m.id)
            )
        );
      }

      const winner = judgeWinner(nextPlayers);
      if (winner) {
        await supabase
          .from("rooms")
          .update({
            phase: "ended",
            state: {
              ...room.state,
              wwStep: "ended",
              lastMessage: `${msg} ／ ${winner === "village" ? "村人陣営の勝利！" : "人狼陣営の勝利！"}`,
            },
          })
          .eq("id", room.id);
      } else {
        const nextDay = day + 1;
        await supabase
          .from("rooms")
          .update({
            state: {
              ...room.state,
              day: nextDay,
              wwStep: "night",
              lastMessage: `${msg} ${nextDay}日目の夜になりました。`,
            },
          })
          .eq("id", room.id);
      }

      setTargetId("");
      await refreshRoom();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-stone-900">
      {/* 枠の入室状況 */}
      <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-2 shadow-sm">
        <div className="flex items-center justify-between text-xs text-stone-600">
          <span>
            参加枠：{players.length} / {maxPlayers}人
          </span>
          <span className="font-semibold text-orange-700">
            {day}日目・{step}
          </span>
        </div>
        {lastMessage && <p className="text-sm font-medium text-stone-900">{lastMessage}</p>}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
          {Array.from({ length: maxPlayers }).map((_, idx) => {
            const p = players[idx];
            const checked = p ? getBool(p.private_data, "confirmed") : false;
            return (
              <div
                key={idx}
                className={`rounded-lg border px-3 py-2 text-xs ${
                  p
                    ? p.is_alive
                      ? "bg-orange-50 border-orange-300 text-stone-900"
                      : "bg-stone-100 border-stone-300 text-stone-400 line-through"
                    : "bg-white border-dashed border-orange-200 text-stone-400"
                }`}
              >
                <div className="font-semibold truncate">
                  {p ? `${idx + 1}. ${p.name}` : `${idx + 1}. 空き枠`}
                </div>
                {step === "confirm" && p && (
                  <div
                    className={
                      checked
                        ? "text-orange-700 font-semibold mt-0.5"
                        : "text-stone-500 mt-0.5"
                    }
                  >
                    {checked ? "✓ 見ました" : "未確認"}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ホスト：人数枠＆役職設定 */}
      {isHost && (step === "setup" || step === "ended") && (
        <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-bold text-stone-900">人数・役職設定（ホスト）</h2>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label="人数選択"
                className="inline-flex rounded-lg bg-orange-50 border border-orange-300 p-0.5"
              >
                {PLAYER_COUNT_OPTIONS.map((count) => {
                  const selected = draftMaxPlayers === count;
                  return (
                    <button
                      key={count}
                      type="button"
                      onClick={() => syncDraftCount(count)}
                      aria-pressed={selected}
                      className={`px-2.5 py-1 text-xs font-bold rounded-md transition ${
                        selected
                          ? "bg-orange-500 text-stone-950"
                          : "text-stone-900 hover:bg-orange-200"
                      }`}
                    >
                      {count}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={handleSaveCapacity}
                disabled={busy}
                className="rounded-lg bg-orange-100 border border-orange-300 px-3 py-1 text-xs font-bold text-stone-900 hover:bg-orange-200"
              >
                枠を反映
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {draftRoles.map((role, idx) => (
              <div
                key={idx}
                className="rounded-lg bg-orange-50/70 border border-orange-200 p-2"
              >
                <div className="text-[11px] text-stone-600 mb-1">枠 {idx + 1}</div>
                <select
                  value={role}
                  onChange={(e) => updateRoleSlot(idx, e.target.value as Role)}
                  className="w-full rounded bg-white border border-orange-300 px-2 py-1 text-xs text-stone-900"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={handleStartGame}
            disabled={busy}
            className="w-full rounded-xl bg-orange-500 text-stone-950 font-bold py-3 hover:bg-orange-400 disabled:opacity-50"
          >
            ゲーム開始（{players.length}/{draftMaxPlayers}人）
          </button>
        </section>
      )}

      {/* 各自の役職確認＆「見ました」チェック */}
      {me && step !== "setup" && (
        <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-semibold text-stone-900">
              あなた：{me.name}（{me.is_alive ? "生存" : "死亡"}）
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setRevealRole((v) => !v)}
                className="rounded-lg bg-orange-100 border border-orange-300 px-3 py-1.5 text-xs font-bold text-stone-900 hover:bg-orange-200"
              >
                {revealRole ? "役職を隠す" : "役職を表示"}
              </button>
              {step === "confirm" && (
                <button
                  type="button"
                  onClick={handleConfirmRole}
                  disabled={busy || hasConfirmed}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                    hasConfirmed
                      ? "bg-orange-200 text-stone-900 border border-orange-400"
                      : "bg-orange-500 text-stone-950 hover:bg-orange-400"
                  }`}
                >
                  {hasConfirmed ? "✓ 見ました済み" : "見ました"}
                </button>
              )}
            </div>
          </div>

          {revealRole && (
            <div className="rounded-lg bg-orange-50 border border-orange-400 p-3 space-y-1">
              <div className="font-bold text-stone-950">
                あなたの役職：{myRole ? ROLE_LABEL[myRole] : "未配布"}
              </div>
              {myRole === "seer" && myFirstNightWhite && (
                <div className="text-xs font-semibold text-stone-900">
                  初日通知：{myFirstNightWhite}
                </div>
              )}
              {myRole === "seer" && mySeerResult && (
                <div className="text-xs font-semibold text-stone-900">
                  最新占い結果：{mySeerResult}
                </div>
              )}
              {myRole === "knight" && myGuardResult && (
                <div className="text-xs font-semibold text-stone-900">
                  最新護衛結果：{myGuardResult}
                </div>
              )}
              {myRole === "medium" && myMediumResult && (
                <div className="text-xs font-semibold text-stone-900">
                  最新霊媒結果：{myMediumResult}
                </div>
              )}
            </div>
          )}

          {step === "confirm" && isHost && (
            <button
              type="button"
              onClick={handleEnterNight}
              disabled={busy}
              className="w-full rounded-xl bg-orange-500 text-stone-950 font-bold py-2.5 text-sm hover:bg-orange-400"
            >
              {allConfirmed
                ? "全員確認OK！1日目夜へ進む"
                : "未確認ありのまま1日目夜へ進む"}
            </button>
          )}
        </section>
      )}

      {/* 夜アクション */}
      {step === "night" && me?.is_alive && (
        <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-3 shadow-sm">
          <div className="text-sm font-bold text-orange-800">{day}日目・夜フェーズ</div>

          {(myRole === "villager" ||
            myRole === "madman" ||
            myRole === "baker" ||
            myRole === "medium") && (
            <p className="text-sm text-stone-700">
              {myRole === "medium"
                ? "霊媒師は夜に行動なし（処刑結果が出ると霊媒結果を確認できます）。"
                : "この役職は夜に行動なし。他の役職が終わるのを待ってな。"}
            </p>
          )}

          {(myRole === "werewolf" ||
            myRole === "knight" ||
            myRole === "seer" ||
            myRole === "hunter") && (
            <div className="space-y-2">
              <p className="text-xs font-medium text-stone-800">
                {myRole === "werewolf" && "人狼：相談して決めた襲撃相手を1人選んでな。"}
                {myRole === "knight" && "騎士：今夜守る相手を1人選んでな。"}
                {myRole === "seer" &&
                  (day === 1
                    ? "占い師：初日はラン白通知済み。2日目以降は占う相手を選んでな。"
                    : "占い師：占う相手を1人選んでな（人狼のみ黒、それ以外は白）。")}
                {myRole === "hunter" &&
                  "ハンター：人狼に噛まれた時の道連れ相手を1人選んでな（処刑では発動なし）。"}
              </p>
              <div className="flex gap-2">
                <select
                  value={targetId}
                  onChange={(e) => setTargetId(e.target.value)}
                  className="flex-1 rounded-lg bg-white border border-orange-300 px-3 py-2 text-sm text-stone-900"
                >
                  <option value="">対象を選択</option>
                  {alivePlayers
                    .filter((p) => p.id !== me.id || myRole === "knight")
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  onClick={handleNightAction}
                  disabled={busy || !targetId}
                  className="rounded-lg bg-orange-500 text-stone-950 font-bold px-4 py-2 text-sm hover:bg-orange-400 disabled:opacity-50"
                >
                  決定
                </button>
              </div>
              {myRole === "werewolf" && myWolfTarget && (
                <div className="text-xs font-semibold text-stone-900">
                  送信済み襲撃先：{players.find((p) => p.id === myWolfTarget)?.name}
                </div>
              )}
              {myRole === "knight" && myGuardTarget && (
                <div className="text-xs font-semibold text-stone-900">
                  送信済み護衛先：{players.find((p) => p.id === myGuardTarget)?.name}
                </div>
              )}
              {myRole === "knight" && myGuardResult && (
                <div className="text-xs font-semibold text-stone-900">
                  前回護衛結果：{myGuardResult}
                </div>
              )}
              {myRole === "seer" && myFirstNightWhite && (
                <div className="text-xs font-semibold text-stone-900">
                  初日通知：{myFirstNightWhite}
                </div>
              )}
              {myRole === "seer" && mySeerResult && (
                <div className="text-xs font-semibold text-stone-900">
                  占い結果：{mySeerResult}
                </div>
              )}
              {myRole === "hunter" && myHunterTarget && (
                <div className="text-xs font-semibold text-stone-900">
                  登録済み道連れ先：{players.find((p) => p.id === myHunterTarget)?.name}
                </div>
              )}
            </div>
          )}

          {isHost && (
            <button
              type="button"
              onClick={handleResolveNight}
              disabled={busy}
              className="w-full rounded-xl bg-orange-100 border border-orange-300 py-2.5 text-sm font-bold text-stone-900 hover:bg-orange-200"
            >
              夜を解決して朝（昼投票）へ進む
            </button>
          )}
        </section>
      )}

      {/* 昼投票 */}
      {step === "day" && me?.is_alive && (
        <section className="rounded-xl bg-white border border-orange-200 p-4 space-y-3 shadow-sm">
          <div className="text-sm font-bold text-orange-800">{day}日目・昼フェーズ（処刑投票）</div>
          <div className="flex gap-2">
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="flex-1 rounded-lg bg-white border border-orange-300 px-3 py-2 text-sm text-stone-900"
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
              type="button"
              onClick={handleVote}
              disabled={busy || !targetId}
              className="rounded-lg bg-orange-500 text-stone-950 font-bold px-4 py-2 text-sm hover:bg-orange-400 disabled:opacity-50"
            >
              投票
            </button>
          </div>
          {myVoteTarget && (
            <div className="text-xs font-semibold text-stone-900">
              投票済み：{players.find((p) => p.id === myVoteTarget)?.name}
            </div>
          )}
          {isHost && (
            <button
              type="button"
              onClick={handleResolveVote}
              disabled={busy}
              className="w-full rounded-xl bg-orange-100 border border-orange-300 py-2.5 text-sm font-bold text-stone-900 hover:bg-orange-200"
            >
              投票を集計して次へ進む
            </button>
          )}
        </section>
      )}
    </div>
  );
}