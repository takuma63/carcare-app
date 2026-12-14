/* ============================================================
   bookings/change.tsx  ―  ご予約の日時の変更（2026-12-14）
   ------------------------------------------------------------
   予約詳細の「日時を変更する」から開く。店舗・メニューはそのまま、日時だけを変える。
   決まり（締切・回数・料金が変わる日の扱い）はサーバー（booking-manage.js）が持つ。
   ・空き状況は Web予約・予約の画面と同じ週の表（○△×−）。変更する予約自身は埋まりに数えない
   ・料金が変わる日（年末特別価格など）は、サーバーが額を返すので、見せてから確定してもらう
============================================================ */

import React, { useCallback, useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { Text } from "@/components/AppText";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { Card } from "@/components/Card";
import { GoldButton } from "@/components/GoldButton";
import {
  fetchAvailabilityForChange, fetchMyBookings, manageBooking, ApiError,
  type AvailabilityDay, type ManageError, type SlotState,
} from "@/lib/api";
import { track } from "@/lib/analytics";
import { fmtDate, t, weekday } from "@/lib/i18n";
import { shopLabel } from "@/lib/shops";
import { colors, fonts, fontSize, radius, spacing } from "@/theme";
import type { Booking } from "@/lib/types";

const WEEK_DAYS = 7;
const HORIZON_MONTHS = 6;   // 予約の画面と同じ（半年先まで）
const MARK: Record<SlotState, string> = { open: "○", cutoff: "△", full: "×", closed: "−" };

function toDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function startOfToday(): Date { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function addDays(d: Date, n: number): Date { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
function horizonDate(): Date { const d = startOfToday(); d.setMonth(d.getMonth() + HORIZON_MONTHS); return d; }
function yen(n: number): string { return `¥${n.toLocaleString("ja-JP")}`; }
/* 日本時間の "YYYY-MM-DD" と "HH:MM" → ISO */
function jstIso(date: string, time: string): string { return new Date(`${date}T${time}:00+09:00`).toISOString(); }
function whenText(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return fmtDate(d, { time: `${p(d.getHours())}:${p(d.getMinutes())}` });
}

export default function ChangeBookingScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const today0 = startOfToday();
  const limit = horizonDate();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [weekStart, setWeekStart] = useState<Date>(today0);
  const [times, setTimes] = useState<string[]>([]);
  const [days, setDays] = useState<AvailabilityDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ date: string; time: string } | null>(null);
  const [price, setPrice] = useState<{ old_total: number; new_total: number } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    track("screen_view", { screen: "booking_change" });
    fetchMyBookings()
      .then(({ bookings }) => {
        const b = bookings.find((x) => x.id === id) ?? null;
        if (!b || !b.manage_token || !b.preferred_at || !b.shop) { setError(t("予約が見つかりませんでした")); setLoading(false); return; }
        setBooking(b);
        // 今のご予約の数日前から見せる（前後の日へ動かす方が多いため）
        const cur = new Date(b.preferred_at);
        const s = addDays(new Date(cur.getFullYear(), cur.getMonth(), cur.getDate()), -3);
        setWeekStart(s.getTime() < today0.getTime() ? today0 : s);
      })
      .catch((e) => { setError(e instanceof ApiError ? e.message : t("予約の取得に失敗しました")); setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const loadWeek = useCallback(() => {
    if (!booking?.shop || !booking.manage_token) return;
    setLoading(true);
    setError(null);
    fetchAvailabilityForChange(booking.shop, toDateKey(weekStart), WEEK_DAYS, booking.manage_token)
      .then((r) => { setTimes(r.times); setDays(r.days); })
      .catch((e) => setError(e instanceof ApiError ? e.message : t("空き状況を取得できませんでした")))
      .finally(() => setLoading(false));
  }, [booking, weekStart]);
  useEffect(() => { loadWeek(); }, [loadWeek]);

  const submit = async () => {
    if (!booking?.manage_token || !picked) return;
    setSaving(true);
    try {
      await manageBooking({
        action: "change", token: booking.manage_token,
        preferred_at: jstIso(picked.date, picked.time),
        accept_total: price ? price.new_total : null,
      });
      track("booking_change", {});
      Alert.alert(t("ご予約の日時を変更しました"), t("確認のメールをお送りしています。"), [{ text: "OK", onPress: () => router.back() }]);
    } catch (e) {
      const err = e as ManageError;
      if (err.code === "PRICE_CHANGED" && err.old_total != null && err.new_total != null) {
        // 料金が変わる日。額を見せて、もう一度押してもらう
        setPrice({ old_total: err.old_total, new_total: err.new_total });
      } else {
        Alert.alert(t("日時を変更できませんでした"), err.message);
        setPicked(null);
        loadWeek();
      }
    } finally {
      setSaving(false);
    }
  };

  const curKey = booking?.preferred_at
    ? (() => { const d = new Date(booking.preferred_at); const p = (n: number) => String(n).padStart(2, "0"); return `${toDateKey(d)} ${p(d.getHours())}:${p(d.getMinutes())}`; })()
    : "";
  const canPrev = weekStart.getTime() > today0.getTime();
  const canNext = addDays(weekStart, WEEK_DAYS).getTime() <= limit.getTime();

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
      {booking ? (
        <Card style={styles.nowCard}>
          <Text style={styles.nowLabel}>{t("今のご予約")}</Text>
          <Text style={styles.nowValue}>{booking.preferred_at ? whenText(booking.preferred_at) : ""}</Text>
          <Text style={styles.nowSub}>{booking.shop ? shopLabel(booking.shop) : ""}</Text>
        </Card>
      ) : null}
      <Text style={styles.lead}>{t("○の時間からお選びください。店舗・メニューはそのままです。")}</Text>

      <View style={styles.weekNav}>
        <TouchableOpacity
          style={[styles.weekNavBtn, !canPrev && styles.weekNavBtnOff]}
          disabled={!canPrev}
          onPress={() => setWeekStart((w) => { const p = addDays(w, -WEEK_DAYS); return p.getTime() < today0.getTime() ? today0 : p; })}
        >
          <Feather name="chevron-left" size={18} color={canPrev ? colors.text : colors.border} />
        </TouchableOpacity>
        <Text style={styles.weekRange}>
          {weekStart.getMonth() + 1}/{weekStart.getDate()} 〜 {addDays(weekStart, 6).getMonth() + 1}/{addDays(weekStart, 6).getDate()}
        </Text>
        <TouchableOpacity
          style={[styles.weekNavBtn, !canNext && styles.weekNavBtnOff]}
          disabled={!canNext}
          onPress={() => setWeekStart((w) => addDays(w, WEEK_DAYS))}
        >
          <Feather name="chevron-right" size={18} color={canNext ? colors.text : colors.border} />
        </TouchableOpacity>
      </View>

      {loading && !days.length ? (
        <Text style={styles.muted}>{t("空き状況を読み込んでいます…")}</Text>
      ) : error ? (
        <Text style={styles.error}>{error}</Text>
      ) : (
        <View style={styles.cal}>
          <View style={styles.calRow}>
            <View style={styles.calTimeCell} />
            {days.map((d) => (
              <View key={d.date} style={styles.calHeadCell}>
                <Text style={[styles.calHeadDay, d.weekday === 0 && styles.calSun, d.weekday === 6 && styles.calSat]}>{Number(d.date.slice(8, 10))}</Text>
                <Text style={[styles.calHeadWd, d.weekday === 0 && styles.calSun, d.weekday === 6 && styles.calSat]}>{weekday(d.weekday)}</Text>
              </View>
            ))}
          </View>
          {times.map((tm) => (
            <View key={tm} style={styles.calRow}>
              <View style={styles.calTimeCell}><Text style={styles.calTimeText}>{tm}</Text></View>
              {days.map((d) => {
                if (curKey === `${d.date} ${tm}`) {
                  return <View key={d.date} style={styles.calCell}><Text style={styles.calNow}>{t("今")}</Text></View>;
                }
                const st: SlotState = d.slots[tm] ?? "closed";
                const within = new Date(d.date + "T00:00:00").getTime() <= limit.getTime();
                const chosen = picked?.date === d.date && picked?.time === tm;
                if (st !== "open" || !within) {
                  return <View key={d.date} style={styles.calCell}><Text style={[styles.calMark, styles[("mark_" + st) as "mark_open"]]}>{MARK[st]}</Text></View>;
                }
                return (
                  <TouchableOpacity
                    key={d.date}
                    style={styles.calCell}
                    onPress={() => { setPicked({ date: d.date, time: tm }); setPrice(null); }}
                    accessibilityLabel={t("{date} {time} を選ぶ", { date: d.date, time: tm })}
                  >
                    <Text style={[styles.calMark, styles.mark_open, chosen && styles.calMarkOn]}>○</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          ))}
        </View>
      )}

      <View style={styles.legend}>
        <Text style={styles.legendItem}><Text style={styles.mark_open}>○</Text>{t(" 変更できます")}</Text>
        <Text style={styles.legendItem}><Text style={styles.mark_cutoff}>△</Text>{t(" Web受付は終了（お電話でご相談ください）")}</Text>
        <Text style={styles.legendItem}><Text style={styles.mark_full}>×</Text>{t(" ご予約でいっぱいです")}</Text>
        <Text style={styles.legendItem}><Text style={styles.mark_closed}>−</Text>{t(" 受付時間外")}</Text>
      </View>

      {picked ? (
        <Card style={styles.confirm}>
          <Text style={styles.nowLabel}>{t("変更後")}</Text>
          <Text style={styles.nowValue}>{whenText(jstIso(picked.date, picked.time))}</Text>
          {price ? (
            <Text style={styles.priceNote}>
              {t("ご選択の日は料金が異なります（{old} → {new}）。よろしければ、変更を確定してください。", { old: yen(price.old_total), new: yen(price.new_total) })}
            </Text>
          ) : null}
          <GoldButton title={t("変更を確定する")} loading={saving} onPress={submit} />
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xl * 2 },
  nowCard: { gap: 2 },
  nowLabel: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight },
  nowValue: { fontFamily: fonts.sansMedium, fontSize: fontSize.body, color: colors.text },
  nowSub: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight },
  lead: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight, lineHeight: 19 },
  muted: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight, paddingVertical: spacing.lg, textAlign: "center" },
  error: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.danger, paddingVertical: spacing.lg, textAlign: "center" },
  /* 週の表は予約の画面（reserve/index.tsx）と同じ見た目 */
  weekNav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  weekNavBtn: { width: 40, height: 36, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.border, borderRadius: radius },
  weekNavBtnOff: { borderColor: colors.bgSub },
  weekRange: { fontFamily: fonts.sansMedium, fontSize: fontSize.body, color: colors.text },
  cal: { borderWidth: 1, borderColor: colors.border, borderRadius: radius, overflow: "hidden" },
  calRow: { flexDirection: "row", borderBottomWidth: 1, borderBottomColor: colors.border },
  calTimeCell: { width: 52, paddingVertical: 6, alignItems: "center", justifyContent: "center", backgroundColor: colors.bgSub },
  calTimeText: { fontFamily: fonts.sans, fontSize: 11, color: colors.textLight },
  calHeadCell: { flex: 1, flexBasis: 0, minWidth: 0, paddingVertical: 6, alignItems: "center", backgroundColor: colors.bgSub },
  calHeadDay: { fontFamily: fonts.num, fontSize: 14, color: colors.text },
  calHeadWd: { fontFamily: fonts.sans, fontSize: 10, color: colors.textLight },
  calSun: { color: colors.danger },
  calSat: { color: "#2d6cdf" },
  calCell: { flex: 1, flexBasis: 0, minWidth: 0, height: 38, alignItems: "center", justifyContent: "center" },
  calMark: { fontFamily: fonts.sans, fontSize: 16 },
  mark_open: { color: "#5a7d52" },
  mark_cutoff: { color: "#b07d2a" },
  mark_full: { color: "#a8524a" },
  mark_closed: { color: colors.border },
  calMarkOn: { color: colors.white, backgroundColor: colors.gold, width: 28, height: 28, lineHeight: 28, textAlign: "center", overflow: "hidden", borderRadius: 14 },
  calNow: { fontFamily: fonts.sansMedium, fontSize: 11, color: colors.gold },
  legend: { gap: 2 },
  legendItem: { fontFamily: fonts.sans, fontSize: 11, color: colors.textLight },
  confirm: { gap: spacing.sm },
  priceNote: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.text, lineHeight: 19 },
});
