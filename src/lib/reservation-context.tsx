/* ============================================================
   reservation-context.tsx  ―  予約フロー（S3〜S7）全体の状態管理
   ------------------------------------------------------------
   carcare-reservation/reserve.js の state オブジェクトと同じ役割。
   メニューマスター（menu API・24hキャッシュ）を一度だけ読み込み、
   車種判定結果・メニュー選択・店舗日時・備考を1画面ずつ積み上げていく。
============================================================ */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { fetchMenu, fetchMenuFor, type MenuResult } from "./api";
import { buildOrderPayload, itemGroupId, needsCategory, summarizeOrder, type Selection, type Selections } from "./pricing";
import type { MenuGroup } from "./types";

import { t } from "./i18n";
interface ReservationState {
  menu: MenuResult | null;
  menuLoading: boolean;
  menuError: string | null;
  loadMenu: () => Promise<void>;

  carInput: string;
  setCarInput: (v: string) => void;
  official: string;
  category: string;
  confidence: "high" | "low" | null;
  judgeNote: string | null;
  applyJudgedCategory: (official: string, category: string, confidence: "high" | "low") => void;
  applyManualCategory: (category: string) => void;
  setJudgeNote: (note: string | null) => void;

  selections: Selections;
  toggleItem: (item: { id: string; priceType: string }, groupId: string | null) => void;
  setOptionIndex: (itemId: string, optionIndex: number) => void;
  setQty: (itemId: string, qty: number) => void;

  shop: string | null;
  setShop: (shop: string | null) => void;
  preferredDate: string | null;
  setPreferredDate: (date: string | null) => void;
  preferredTime: string | null;
  setPreferredTime: (time: string | null) => void;
  nominatedStaffId: string | null;   // 指名スタッフのid（1名のみ・未指名はnull）
  setNominatedStaffId: (id: string | null) => void;
  note: string;
  setNote: (note: string) => void;

  needsCategory: boolean;
  summary: ReturnType<typeof summarizeOrder>;
  buildOrder: () => ReturnType<typeof buildOrderPayload>;
  reset: () => void;
}

const ReservationContext = createContext<ReservationState | null>(null);

export function ReservationProvider({ children }: { children: React.ReactNode }) {
  const [menu, setMenu] = useState<MenuResult | null>(null);
  const [menuLoading, setMenuLoading] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  /* 今のメニューが、どの店舗・来店日の料金か（"" は店舗・日付なしの基準の料金） */
  const [menuKey, setMenuKey] = useState<string | null>(null);

  const [carInput, setCarInput] = useState("");
  const [official, setOfficial] = useState("");
  const [category, setCategory] = useState("");
  const [confidence, setConfidence] = useState<"high" | "low" | null>(null);
  const [judgeNote, setJudgeNote] = useState<string | null>(null);

  const [selections, setSelections] = useState<Selections>({});

  const [shop, setShop] = useState<string | null>(null);
  const [preferredDate, setPreferredDate] = useState<string | null>(null);
  const [preferredTime, setPreferredTime] = useState<string | null>(null);
  const [nominatedStaffId, setNominatedStaffId] = useState<string | null>(null);
  const [note, setNote] = useState("");

  /* ★ 2026-12-02 店舗と来店日が決まっていれば、その店舗・日付の料金でメニューを読む
     （東戸塚の店舗別料金・年末特別価格などの期間料金。api.ts の fetchMenuFor 参照）。
     店舗・日付が変わったら読み直す。決まる前（最初の画面）は基準の料金で読む。 */
  const wantKey = shop && preferredDate ? `${shop}|${preferredDate}` : "";
  const loadMenu = useCallback(async () => {
    if (menu && menuKey === wantKey) return;
    setMenuLoading(true);
    setMenuError(null);
    try {
      const result = shop && preferredDate ? await fetchMenuFor(shop, preferredDate) : await fetchMenu();
      setMenu(result);
      setMenuKey(wantKey);
    } catch (e) {
      setMenuError(e instanceof Error ? e.message : t("メニューの取得に失敗しました"));
    } finally {
      setMenuLoading(false);
    }
  }, [menu, menuKey, wantKey, shop, preferredDate]);

  // 店舗・日付を選び直したら、メニュー（料金）も読み直す
  useEffect(() => {
    if (menu && wantKey && menuKey !== wantKey) loadMenu();
  }, [wantKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const applyJudgedCategory = useCallback((newOfficial: string, newCategory: string, newConfidence: "high" | "low") => {
    setOfficial(newOfficial);
    setCategory(newCategory);
    setConfidence(newConfidence);
    setJudgeNote(null);
  }, []);

  const applyManualCategory = useCallback((newCategory: string) => {
    setCategory(newCategory);
    setConfidence(null);
  }, []);

  const groups: MenuGroup[] = menu?.groups ?? [];

  /* メインメニュー（single:trueのグループ）は、グループをまたいで全体で1つだけ
     選択できる（reserve.jsのonItemChangeと同一ルール：洗車パックとコーティングは
     同時に選べない）。オプション系グループ（single無し）は複数選択可 */
  const toggleItem = useCallback(
    (item: { id: string; priceType: string }, groupId: string | null) => {
      setSelections((prev) => {
        const next = { ...prev };
        const isSelected = !!next[item.id];
        if (isSelected) {
          delete next[item.id];
          return next;
        }
        const group = groupId ? groups.find((g) => g.id === groupId) : null;
        if (group?.single) {
          groups.forEach((g) => {
            if (!g.single) return;
            g.items.forEach((it) => {
              delete next[it.id];
            });
          });
        }
        const initial: Selection = {};
        if (item.priceType === "options") {
          initial.optionIndex = 0;
          initial.qty = 1;
        }
        next[item.id] = initial;
        return next;
      });
    },
    [groups]
  );

  const setOptionIndex = useCallback((itemId: string, optionIndex: number) => {
    setSelections((prev) => (prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId], optionIndex, qty: 1 } } : prev));
  }, []);

  const setQty = useCallback((itemId: string, qty: number) => {
    setSelections((prev) => (prev[itemId] ? { ...prev, [itemId]: { ...prev[itemId], qty } } : prev));
  }, []);

  const summary = useMemo(() => summarizeOrder(groups, selections, category), [groups, selections, category]);
  const needsCategoryValue = useMemo(() => needsCategory(groups, selections, category), [groups, selections, category]);

  const buildOrder = useCallback(
    () => buildOrderPayload(groups, selections, category, carInput, official),
    [groups, selections, category, carInput, official]
  );

  const reset = useCallback(() => {
    setCarInput("");
    setOfficial("");
    setCategory("");
    setConfidence(null);
    setJudgeNote(null);
    setSelections({});
    setShop(null);
    setPreferredDate(null);
    setPreferredTime(null);
    setNominatedStaffId(null);
    setNote("");
  }, []);

  const value: ReservationState = {
    menu,
    menuLoading,
    menuError,
    loadMenu,
    carInput,
    setCarInput,
    official,
    category,
    confidence,
    judgeNote,
    applyJudgedCategory,
    applyManualCategory,
    setJudgeNote,
    selections,
    toggleItem,
    setOptionIndex,
    setQty,
    shop,
    setShop,
    preferredDate,
    setPreferredDate,
    preferredTime,
    setPreferredTime,
    nominatedStaffId,
    setNominatedStaffId,
    note,
    setNote,
    needsCategory: needsCategoryValue,
    summary,
    buildOrder,
    reset,
  };

  return <ReservationContext.Provider value={value}>{children}</ReservationContext.Provider>;
}

export function useReservation(): ReservationState {
  const ctx = useContext(ReservationContext);
  if (!ctx) throw new Error("useReservation は ReservationProvider の内側で使ってください");
  return ctx;
}

export { itemGroupId };
