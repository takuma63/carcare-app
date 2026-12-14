/* ============================================================
   bookings/[id].tsx  ―  S9 予約詳細（SPEC.md §4.2）
   全項目を表示。in_progress/doneは目立つ案内を表示する。
   ※ 受付QRは廃止済み（来店時はお名前・予約番号で受付）。
============================================================ */

import React, { useCallback, useEffect, useState } from "react";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import { Text } from "@/components/AppText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { Card } from "@/components/Card";
import { StatusBadge } from "@/components/StatusBadge";
import { fetchMyBookings, manageBooking, ApiError, type ManageInfo } from "@/lib/api";
import { GoldButton } from "@/components/GoldButton";
import { track } from "@/lib/analytics";
import { colors, fonts, fontSize, spacing } from "@/theme";
import type { Booking } from "@/lib/types";

import { fmtDate, isEn, t, tOption, tServer } from "@/lib/i18n";
import { shopLabel } from "@/lib/shops";
export default function BookingDetailScreen() {
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [booking, setBooking] = useState<Booking | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  /* 日時の変更・キャンセル（2026-12-14）。できるかどうか・理由はサーバーが決める */
  const [manage, setManage] = useState<ManageInfo | null>(null);
  const [canceling, setCanceling] = useState(false);

  useEffect(() => {
    track("screen_view", { screen: "booking_detail" });
  }, []);

  // 日時の変更の画面から戻ってきたときにも読み直す
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      fetchMyBookings()
        .then(({ bookings }) => {
          if (!alive) return;
          const found = bookings.find((b) => b.id === id) ?? null;
          setBooking(found);
          setError(found ? null : t("予約が見つかりませんでした"));
          if (found?.manage_token) {
            manageBooking({ action: "get", token: found.manage_token })
              .then((m) => { if (alive) setManage(m); })
              .catch(() => { if (alive) setManage(null); });   // 変更の案内は補助。取れなくても詳細は出す
          }
        })
        .catch((e) => { if (alive) setError(e instanceof ApiError ? e.message : t("予約の取得に失敗しました")); })
        .finally(() => { if (alive) setLoading(false); });
      return () => { alive = false; };
    }, [id]),
  );

  const onCancel = () => {
    if (!booking?.manage_token || !manage) return;
    Alert.alert(
      t("ご予約をキャンセルしますか？"),
      `${formatDateTime(booking.preferred_at)}\n${booking.shop ? shopLabel(booking.shop) : ""}`,
      [
        { text: t("予約はそのまま"), style: "cancel" },
        {
          text: t("キャンセルする"),
          style: "destructive",
          onPress: async () => {
            setCanceling(true);
            try {
              const m = await manageBooking({ action: "cancel", token: booking.manage_token! });
              setManage(m);
              setBooking({ ...booking, status: "canceled" });
              track("booking_cancel", {});
              Alert.alert(t("ご予約をキャンセルしました"), t("確認のメールをお送りしています。"));
            } catch (e) {
              Alert.alert(t("キャンセルできませんでした"), e instanceof Error ? e.message : "");
            } finally {
              setCanceling(false);
            }
          },
        },
      ],
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={styles.muted}>{t("読み込み中…")}</Text>
      </View>
    );
  }

  if (error || !booking) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error ?? t("予約が見つかりませんでした")}</Text>
      </View>
    );
  }

  const shortToken = booking.public_token.slice(0, 8).toUpperCase();

  return (
    <ScrollView style={styles.flex} contentContainerStyle={[styles.content, { paddingTop: spacing.lg }]}>
      <View style={styles.headerRow}>
        <Text style={styles.tokenLabel}>{t("予約番号 {shortToken}", { shortToken: shortToken })}</Text>
        <StatusBadge status={booking.status} />
      </View>

      {booking.completed_at && (
        <Card style={[styles.noticeCard, styles.noticeDone]}>
          <Text style={styles.noticeText}>{t("作業が完了しました。お車のお引き取りをお願いします。")}</Text>
        </Card>
      )}

      <Card style={styles.detailCard}>
        <DetailRow label={t("お車")} value={booking.car_official ?? t("未判定")} sub={booking.category ?? undefined} />
        <DetailRow label={t("店舗")} value={booking.shop ? shopLabel(booking.shop) : t("店頭にて調整")} />
        <DetailRow label={t("希望日時")} value={formatDateTime(booking.preferred_at)} />
        <DetailRow label={t("作業時間目安")} value={booking.duration_text ? tServer(booking.duration_text) : t("店頭にて確定")} />
        {booking.shop === "銀座店" && booking.duration_text?.includes("1〜1.5時間") ? (
          <Text style={styles.manageNote}>{t("※前後のご予約状況やお車の状態により、お時間をいただく場合がございます。")}</Text>
        ) : null}
        {booking.payment_status === "paid" && <DetailRow label={t("お支払い")} value={t("お支払い済み")} />}
      </Card>

      <Card style={styles.itemsCard}>
        <Text style={styles.itemsTitle}>{t("ご利用メニュー")}</Text>
        {booking.items.map((item, idx) => (
          <View key={`${item.id}-${idx}`} style={styles.itemRow}>
            <Text style={styles.itemName}>
              {t(item.name)}
              {item.option ? (isEn() ? ` (${tOption(item.option)})` : `（${item.option}）`) : ""}
            </Text>
            <Text style={styles.itemPrice}>{item.price != null ? yen(item.price) : t("要見積り")}</Text>
          </View>
        ))}
        {booking.discount_amount > 0 && (
          <View style={styles.itemRow}>
            <Text style={styles.itemName}>{t("クーポン割引")}</Text>
            <Text style={styles.itemPrice}>-{yen(booking.discount_amount)}</Text>
          </View>
        )}
        <View style={[styles.itemRow, styles.totalRow]}>
          <Text style={styles.totalLabel}>{t("合計（税込）")}</Text>
          <Text style={styles.totalPrice}>{yen(booking.total_price - booking.discount_amount)}</Text>
        </View>
      </Card>

      {/* 日時の変更・キャンセル（2026-12-14）。できないときは理由（締切・お電話でなど）を出す */}
      {manage && booking.status !== "canceled" ? (
        <View style={styles.manageBox}>
          {manage.can_change ? (
            <GoldButton
              title={t("日時を変更する")}
              icon="calendar"
              onPress={() => router.push(`/bookings/change?id=${booking.id}`)}
            />
          ) : manage.change_reason ? (
            <Text style={styles.manageNote}>{tServer(manage.change_reason)}</Text>
          ) : null}
          {manage.can_cancel ? (
            <>
              <GoldButton title={t("予約をキャンセルする")} variant="secondary" loading={canceling} onPress={onCancel} />
              {manage.cancel_until ? (
                <Text style={styles.manageNote}>
                  {t("ご来店日の前日からのキャンセルは、お手数ですが店舗へお電話ください。")}
                </Text>
              ) : null}
            </>
          ) : manage.cancel_reason && manage.cancel_reason !== manage.change_reason ? (
            <Text style={styles.manageNote}>{tServer(manage.cancel_reason)}</Text>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

function DetailRow({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>
        {value}
        {sub ? (isEn() ? ` (${sub})` : `（${sub}）`) : ""}
      </Text>
    </View>
  );
}

function yen(amount: number): string {
  return `¥${amount.toLocaleString("ja-JP")}`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return t("店頭にて調整");
  const d = new Date(iso);
  if (isNaN(d.getTime())) return t("店頭にて調整");
  const p = (n: number) => String(n).padStart(2, "0");
  return fmtDate(d, { time: `${p(d.getHours())}:${p(d.getMinutes())}` });
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
    backgroundColor: colors.bg,
  },
/* ★ 画面の上端は iPhone のステータスバー（時刻・電波・電池）の下に
   潜り込むため、安全領域のぶんだけ余白を足す。端末ごとに高さが違うので
   固定値では合わない（ノッチ有無・Dynamic Island で変わる）。 */
  content: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
    padding: spacing.lg,
  },
  muted: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.textLight,
  },
  errorText: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.danger,
    textAlign: "center",
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  tokenLabel: {
    fontFamily: fonts.num,
    fontVariant: ["tabular-nums"],
    fontSize: fontSize.caption,
    letterSpacing: 1,
    color: colors.textLight,
  },
  noticeCard: {
    alignItems: "center",
  },
  noticeDone: {
    backgroundColor: "#eef6ee",
  },
  noticeText: {
    fontFamily: fonts.sansMedium,
    fontSize: fontSize.caption,
    color: colors.text,
    textAlign: "center",
    lineHeight: 20,
  },
  detailCard: {
    gap: spacing.sm,
  },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
  },
  detailLabel: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.textLight,
  },
  detailValue: {
    fontFamily: fonts.sansMedium,
    fontSize: fontSize.caption,
    color: colors.text,
    flexShrink: 1,
    textAlign: "right",
  },
  itemsCard: {
    gap: spacing.xs,
  },
  itemsTitle: {
    fontFamily: fonts.serifJp,
    fontSize: fontSize.h3,
    color: colors.text,
    marginBottom: spacing.xs,
  },
  itemRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  itemName: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.text,
    flexShrink: 1,
    lineHeight: 20,
  },
  itemPrice: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.textLight,
  },
  totalRow: {
    borderBottomWidth: 0,
    marginTop: spacing.xs,
  },
  totalLabel: {
    fontFamily: fonts.sansMedium,
    fontSize: fontSize.body,
    color: colors.text,
  },
  manageBox: {
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  manageNote: {
    fontFamily: fonts.sans,
    fontSize: fontSize.caption,
    color: colors.textLight,
    lineHeight: 19,
  },
  totalPrice: {
    fontFamily: fonts.num,
    fontVariant: ["tabular-nums"],
    fontSize: fontSize.h3,
    color: colors.text,
  },
});
