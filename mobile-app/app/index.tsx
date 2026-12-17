import React, { useEffect } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { Leaf } from "lucide-react-native";
import { useAuthStore } from "@/store/authStore";

export default function SplashScreen() {
  const status = useAuthStore((s) => s.status);
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(withTiming(1.08, { duration: 650 }), withTiming(1, { duration: 650 })),
      -1,
      true
    );
  }, [scale]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const subtitle =
    status === "refreshing"
      ? "Refreshing secure session..."
      : status === "initializing"
      ? "Checking encrypted session..."
      : "Precision Nutrition & AI Fitness Coach";

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: "#059669",
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
    >
      <Animated.View
        style={[
          pulseStyle,
          {
            width: 84,
            height: 84,
            borderRadius: 24,
            backgroundColor: "#ffffff",
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 18,
          },
        ]}
      >
        <Leaf size={44} color="#059669" />
      </Animated.View>
      <Text style={{ fontSize: 28, fontWeight: "800", color: "#ffffff", letterSpacing: 0.4 }}>
        NutriVision AI
      </Text>
      <Text style={{ fontSize: 13, color: "#d1fae5", marginTop: 6 }}>{subtitle}</Text>
      <ActivityIndicator color="#ffffff" style={{ marginTop: 28 }} />
    </View>
  );
}
