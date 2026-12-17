import React from "react";
import { Text, View } from "react-native";
import Svg, { Circle, Rect, Text as SvgText } from "react-native-svg";
import { useThemeStore } from "@/store/themeStore";

export function CalorieRingChart({
  consumed,
  target,
  remaining,
}: {
  consumed: number;
  target: number;
  remaining: number;
}) {
  const colors = useThemeStore((s) => s.colors);
  const size = 132;
  const strokeWidth = 12;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = target > 0 ? Math.min(1, Math.max(0, consumed / target)) : 0;
  const strokeDashoffset = circumference * (1 - ratio);

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
      <Svg width={size} height={size}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={colors.isDark ? "#1e293b" : "#e2e8f0"}
          strokeWidth={strokeWidth}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={consumed > target ? colors.amber : colors.emerald}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
        <SvgText
          x={size / 2}
          y={size / 2 - 2}
          textAnchor="middle"
          fontSize="20"
          fontWeight="700"
          fill={colors.text}
        >
          {Math.round(consumed)}
        </SvgText>
        <SvgText
          x={size / 2}
          y={size / 2 + 16}
          textAnchor="middle"
          fontSize="11"
          fill={colors.muted}
        >
          of {Math.round(target)} kcal
        </SvgText>
      </Svg>

      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ fontSize: 13, fontWeight: "700", color: colors.text }}>
          {remaining >= 0
            ? `${Math.round(remaining)} kcal remaining`
            : `${Math.abs(Math.round(remaining))} kcal over budget`}
        </Text>
        <Text style={{ fontSize: 12, color: colors.muted }}>
          Calculated from your confirmed meals using MongoDB nutrition records.
        </Text>
      </View>
    </View>
  );
}

export function WeeklyBarChart({
  data,
  unit = "kcal",
  barColor,
}: {
  data: Array<{ label: string; value: number }>;
  unit?: string;
  barColor?: string;
}) {
  const colors = useThemeStore((s) => s.colors);
  const safeData = data.length ? data : [{ label: "—", value: 0 }];
  const maxVal = Math.max(10, ...safeData.map((d) => d.value));
  const width = 300;
  const height = 135;
  const barWidth = Math.max(18, Math.floor((width - 20) / safeData.length) - 10);

  return (
    <View style={{ alignItems: "center" }}>
      <Svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`}>
        {safeData.map((d, idx) => {
          const step = (width - 20) / safeData.length;
          const x = 14 + idx * step + (step - barWidth) / 2;
          const barH = Math.max(4, Math.round((d.value / maxVal) * 86));
          const y = 104 - barH;
          return (
            <React.Fragment key={`${d.label}-${idx}`}>
              <Rect
                x={x}
                y={y}
                width={barWidth}
                height={barH}
                rx={5}
                fill={barColor || colors.emerald}
              />
              <SvgText
                x={x + barWidth / 2}
                y={122}
                fontSize="10"
                fill={colors.muted}
                textAnchor="middle"
              >
                {d.label}
              </SvgText>
              {d.value > 0 && (
                <SvgText
                  x={x + barWidth / 2}
                  y={Math.max(11, y - 4)}
                  fontSize="9"
                  fill={colors.text}
                  textAnchor="middle"
                >
                  {Math.round(d.value)}
                </SvgText>
              )}
            </React.Fragment>
          );
        })}
      </Svg>
      <Text style={{ fontSize: 10, color: colors.muted }}>Scale max: {Math.round(maxVal)} {unit}</Text>
    </View>
  );
}
