/* ============================================================
   passes.tsx  ―  お持ちの年間パス（2026-12-02）
   ------------------------------------------------------------
   年間パス（例：銀座店のウィンドウコーティング年間パス）を、
   期限・割引内容・使える店舗・ご利用回数つきで見せる。ホームのカードから開く。
   ------------------------------------------------------------
   ★ この画面は見るだけ。購入・割引の適用はアプリではできない。
     発行は店頭でお代金を受け取ってから管理画面で、割引は予約の詳細で
     スタッフが付ける（carcare-reservation/server/functions/_passes.js）。
   ★ App Store（ガイドライン 3.1）・Google Play（お支払いのポリシー）とも、
     アプリの中で買える形・購入ページへの案内は置かない。パスの料金も出さない。
     （来店して受けるサービスの割引なので、店頭での購入自体は問題ない）
   ★ 文字は AppText（Android の上下のすき間対策）。iPhone/Android で分けた処理は無い。
============================================================ */

import React, { useCallback, useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from "react-native";
import { Text } from "@/components/AppText";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Feather } from "@expo/vector-icons";
import { fetchMyPasses, ApiError, type MyPass } from "@/lib/api";
import { track } from "@/lib/analytics";
import { colors, fonts, fontSize, radius, spacing } from "@/theme";

import { fmtYmd, isEn, t, tList, tServer } from "@/lib/i18n";
import { shopLabel } from "@/lib/shops";
const HIT_SLOP = { top: 12, bottom: 12, left: 12, right: 12 };

/* 「ウィンドウコーティングが 50%OFF」「全メニューが ¥1,000引き」 */
function discountText(p: MyPass): string {
  const target = p.target_label
    ? (isEn() ? (p.target_label_en || tList(p.target_label)) : p.target_label)
    : t("全メニュー");
  const off = p.discount_type === "percent"
    ? t("{n}%OFF", { n: p.discount_value })
    : t("¥{n}引き", { n: p.discount_value.toLocaleString("ja-JP") });
  return t("{target}が {off}", { target, off });
}

function shopsText(p: MyPass): string {
  if (!p.target_shops || !p.target_shops.length) return t("全店舗");
  return p.target_shops.map((s) => shopLabel(s)).join(isEn() ? ", " : "・");
}

function PassCard({ pass }: { pass: MyPass }) {
  return (
    <View style={[styles.card, !pass.active && styles.cardExpired]}>
      <View style={styles.cardHead}>
        <Text style={styles.cardName}>{tServer(pass.name)}</Text>
        <View style={[styles.badge, pass.active ? styles.badgeActive : styles.badgeExpired]}>
          <Text style={[styles.badgeText, pass.active ? styles.badgeTextActive : styles.badgeTextExpired]}>
            {pass.active ? t("ご利用中") : t("期限切れ")}
          </Text>
        </View>
      </View>

      <Text style={styles.discount}>{discountText(pass)}</Text>

      <View style={styles.rows}>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>{t("有効期限")}</Text>
          <Text style={styles.rowValue}>{isEn() ? fmtYmd(pass.expires_on) : t("{date}まで", { date: fmtYmd(pass.expires_on) })}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>{t("使える店舗")}</Text>
          <Text style={styles.rowValue}>{shopsText(pass)}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.rowLabel}>{t("ご利用回数")}</Text>
          <Text style={styles.rowValue}>{t("{n}回", { n: pass.use_count })}</Text>
        </View>
      </View>
    </View>
  );
}

export default function PassesScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [passes, setPasses] = useState<MyPass[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await fetchMyPasses();
      setPasses(d.passes ?? []);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("年間パスを取得できませんでした"));
    }
  }, []);

  useEffect(() => {
    track("screen_view", { screen: "passes" });
    load().finally(() => setLoading(false));
  }, [load]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load().finally(() => setRefreshing(false));
  }, [load]);

  const active = passes.filter((p) => p.active);
  const expired = passes.filter((p) => !p.active);

  return (
    <View style={styles.flex}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.sm }]}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={HIT_SLOP} accessibilityLabel={t("前の画面に戻る")}>
          <Feather name="arrow-left" size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{t("年間パス")}</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.gold} />}
      >
        <Text style={styles.lead}>
          {t("有効期限までは、何度でも割引でご利用いただけます。ご来店の際にスタッフが割引をお付けしますので、アプリでのお手続きは不要です。")}
        </Text>

        {error ? <Text style={styles.error}>{error}</Text> : null}

        {loading ? (
          <Text style={styles.muted}>{t("読み込み中…")}</Text>
        ) : active.length === 0 && expired.length === 0 ? (
          <Text style={styles.muted}>{t("お持ちの年間パスはありません。")}</Text>
        ) : (
          <View style={styles.list}>
            {active.map((p) => <PassCard key={p.id} pass={p} />)}
            {expired.length > 0 && <Text style={styles.sectionTitle}>{t("期限が切れたパス")}</Text>}
            {expired.map((p) => <PassCard key={p.id} pass={p} />)}
          </View>
        )}

        <Text style={styles.footNote}>
          {t("クーポンとの併用はできません。回数券でお支払いの場合は、お支払いの前にスタッフへお申し付けください。")}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: "row",
    alignItems: "center",
    /* 画面の上端はステータスバーの下に潜り込むため、安全領域のぶんだけ余白を足す（prepaid.tsx と同じ） */
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
    gap: spacing.md,
  },
  headerTitle: { fontFamily: fonts.serifJp, fontSize: fontSize.h3, color: colors.text },
  headerSpacer: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xxl },

  lead: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight, lineHeight: 20, marginBottom: spacing.lg },
  list: { gap: spacing.md },

  card: {
    padding: spacing.lg,
    backgroundColor: colors.bgSub,
    borderRadius: radius,
    borderLeftWidth: 3,
    borderLeftColor: colors.gold,
    gap: spacing.sm,
  },
  cardExpired: { borderLeftColor: colors.border, opacity: 0.7 },
  cardHead: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  cardName: { flex: 1, fontFamily: fonts.serifJp, fontSize: fontSize.bodyLarge, color: colors.text, lineHeight: 26 },
  badge: { paddingHorizontal: spacing.sm, paddingVertical: 2, borderWidth: 1, flexShrink: 0 },
  badgeActive: { borderColor: colors.gold },
  badgeExpired: { borderColor: colors.border },
  badgeText: { fontFamily: fonts.sansMedium, fontSize: 12 },
  badgeTextActive: { color: colors.goldDeep },
  badgeTextExpired: { color: colors.textLight },

  discount: { fontFamily: fonts.sansBold, fontSize: fontSize.body, color: colors.goldDeep, lineHeight: 24 },

  rows: { gap: 4, marginTop: spacing.xs },
  /* 値が長いとき（店舗が複数など）は、項目名を縮めずに値の側を折り返す */
  row: { flexDirection: "row", justifyContent: "space-between", gap: spacing.md },
  rowLabel: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight, flexShrink: 0 },
  rowValue: { fontFamily: fonts.sansMedium, fontVariant: ["tabular-nums"], fontSize: fontSize.caption, color: colors.text, flexShrink: 1, textAlign: "right" },

  sectionTitle: { fontFamily: fonts.sansMedium, fontSize: fontSize.body, color: colors.text, marginTop: spacing.md },
  muted: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.textLight },
  error: { fontFamily: fonts.sans, fontSize: fontSize.caption, color: colors.danger, marginBottom: spacing.md },
  footNote: { fontFamily: fonts.sans, fontSize: 12, color: colors.textLight, lineHeight: 19, marginTop: spacing.lg },
});
