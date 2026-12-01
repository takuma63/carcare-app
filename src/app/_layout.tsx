/* ============================================================
   _layout.tsx  ―  ルートレイアウト（SPEC.md §4.1）
   ------------------------------------------------------------
   ・フォント読込（HPと同じ3書体）
   ・ログイン状態で (tabs) / (onboarding) を出し分け（Stack.Protected）
   ・起動時のプッシュ登録、通知タップ時のdeep link、フォアグラウンド
     受信時のアプリ内トースト（SPEC.md §4.3）
============================================================ */

import React, { useEffect, useRef, useState } from "react";
import { Stack, useRouter } from "expo-router";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import * as SplashScreen from "expo-splash-screen";
import { StripeProvider } from "@/lib/stripe";
import { useFonts as useCormorantFonts, CormorantGaramond_600SemiBold } from "@expo-google-fonts/cormorant-garamond";
import { useFonts as useNotoSerifFonts, NotoSerifJP_600SemiBold } from "@expo-google-fonts/noto-serif-jp";
import {
  useFonts as useNotoSansFonts,
  NotoSansJP_400Regular,
  NotoSansJP_500Medium,
  NotoSansJP_700Bold,
} from "@expo-google-fonts/noto-sans-jp";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { LanguageProvider, useLang } from "@/lib/i18n";
import { startAnalytics, track } from "@/lib/analytics";
import { registerForPushNotifications } from "@/lib/push";
import { Toast } from "@/components/Toast";
import { colors } from "@/theme";

import { t } from "@/lib/i18n";
const STRIPE_PUBLISHABLE_KEY = (Constants.expoConfig?.extra?.STRIPE_PUBLISHABLE_KEY as string | undefined) ?? "";

function LoadingView() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={colors.gold} size="large" />
    </View>
  );
}

function RootNavigator() {
  const { token, isLoading } = useAuth();
  const { lang } = useLang();
  const router = useRouter();
  const [toast, setToast] = useState<{ title: string; body: string; bookingId?: string; couponId?: string } | null>(
    null
  );
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 起動時（トークンが確定した時点）でプッシュ登録を再実行する
  // （初回登録時に拒否した後で端末設定から許可した場合の救済にもなる）
  // 言語を切り替えたときも登録し直す（プッシュ通知の文面をその言語で送ってもらうため）
  useEffect(() => {
    if (token) registerForPushNotifications();
  }, [token, lang]);

  // フォアグラウンド受信：アプリ内トースト表示（SPEC.md §4.3）。タップで該当画面へ
  useEffect(() => {
    const sub = Notifications.addNotificationReceivedListener((notification) => {
      const content = notification.request.content;
      const data = content.data as { booking_id?: string; coupon_id?: string } | undefined;
      if (toastTimer.current) clearTimeout(toastTimer.current);
      setToast({
        title: content.title ?? t("カーケアセンター"),
        body: content.body ?? "",
        bookingId: data?.booking_id,
        couponId: data?.coupon_id,
      });
      toastTimer.current = setTimeout(() => setToast(null), 5000);
    });
    return () => sub.remove();
  }, []);

  const handleToastPress = () => {
    if (!toast) return;
    if (toast.bookingId) router.push(`/bookings/${toast.bookingId}`);
    else if (toast.couponId) router.push("/coupons");
    setToast(null);
  };

  // 通知タップ：booking_idがあればS9へ、coupon_idがあればS10へ deep link（SPEC.md §4.3）
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as
        | { booking_id?: string; coupon_id?: string }
        | undefined;
      if (data?.booking_id) {
        track("push_opened", { kind: "booking_complete" });
        router.push(`/bookings/${data.booking_id}`);
      } else if (data?.coupon_id) {
        track("push_opened", { kind: "coupon" });
        router.push("/coupons");
      }
    });
    return () => sub.remove();
  }, [router]);

  if (isLoading) return <LoadingView />;

  return (
    <>
      {toast && (
        <Toast
          title={toast.title}
          body={toast.body}
          onPress={toast.bookingId || toast.couponId ? handleToastPress : undefined}
        />
      )}
      {/* key={lang}：言語を切り替えたら画面をまるごと組み直して、全部の文言に反映する */}
      <Stack key={lang} screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={!!token}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="reserve" options={{ presentation: "modal" }} />
          <Stack.Screen name="prepaid" />
          <Stack.Screen name="passes" />
          <Stack.Screen name="vehicles" />
          <Stack.Screen name="bookings" />
          <Stack.Screen name="announcements" />
          <Stack.Screen name="shops" />
        </Stack.Protected>
        <Stack.Protected guard={!token}>
          <Stack.Screen name="(onboarding)" />
        </Stack.Protected>
      </Stack>
    </>
  );
}

/* 起動画面（白地にロゴ）を、書体が揃うまで出したままにする。
   これをしないと、起動画面 → 読み込み中のぐるぐる → 本画面 と
   一瞬ちらつく。消えるときは短くフェードさせる。 */
SplashScreen.preventAutoHideAsync().catch(() => { /* 既に消えている場合 */ });
SplashScreen.setOptions?.({ duration: 420, fade: true });

/* ★ 起動画面を出しておく最短の時間。
   書体の読み込みは速いので、そのまま消すと一瞬で消えてしまい、
   ロゴが出たことに気づけない（2026-10-23 発注者の指摘）。
   フェードの420msと合わせて、だいたい1秒ちょうどで切り替わる。 */
const MIN_SPLASH_MS = 1000;
const bootAt = Date.now();

export default function RootLayout() {
  const [cormorantLoaded] = useCormorantFonts({ CormorantGaramond_600SemiBold });
  const [notoSerifLoaded] = useNotoSerifFonts({ NotoSerifJP_600SemiBold });
  const [notoSansLoaded] = useNotoSansFonts({ NotoSansJP_400Regular, NotoSansJP_500Medium, NotoSansJP_700Bold });
  const fontsReady = cormorantLoaded && notoSerifLoaded && notoSansLoaded;

  useEffect(() => {
    startAnalytics();
  }, []);

  useEffect(() => {
    if (!fontsReady) return;
    const rest = Math.max(0, MIN_SPLASH_MS - (Date.now() - bootAt));
    const t = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => { /* 既に消えている場合 */ });
    }, rest);
    return () => clearTimeout(t);
  }, [fontsReady]);

  // 起動画面が出たままなので普段は見えない。消せなかったときの受け皿として残す。
  if (!fontsReady) return <LoadingView />;

  const app = (
    <LanguageProvider>
      <AuthProvider>
        <RootNavigator />
      </AuthProvider>
    </LanguageProvider>
  );

  // Stripeキーが未設定の間はProviderなしで動かす（S6側で「今すぐ決済」が非活性になる）
  if (!STRIPE_PUBLISHABLE_KEY) return app;

  return (
    <StripeProvider
      publishableKey={STRIPE_PUBLISHABLE_KEY}
      merchantIdentifier="merchant.jp.co.carcarecenter.app"
      urlScheme="carcarecenter"
    >
      {app}
    </StripeProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bg,
  },
});
