import React, { useEffect, useState } from "react";
import { MessageSquareHeart, Send, Trash2 } from "lucide-react-native";
import { Pressable, ScrollView, Text, View } from "react-native";
import { apiRequest } from "@/services/api";
import { useThemeStore } from "@/store/themeStore";
import {
  AlertBox,
  BadgePill,
  Card,
  InputField,
  PrimaryButton,
  ScreenContainer,
} from "@/components/ui/ThemePrimitives";

interface ChatMsg {
  id: string;
  role: "user" | "assistant";
  text: string;
  sources?: string[];
  disclaimer?: string;
}

interface AssistantResp {
  answer: string;
  grounded_sources: string[];
  provider: string;
  disclaimer: string;
}

interface HistoryItem {
  id: string;
  question: string;
  answer: string;
  grounded_sources?: string[];
  disclaimer?: string;
}

const SUGGESTED_PROMPTS = [
  "How much protein did I consume today?",
  "What should I eat for dinner?",
  "Which foods are rich in iron?",
  "How can I improve fiber intake?",
  "Compare paneer and chicken",
  "Analyze my weekly diet",
];

export default function AINutritionCoachScreen() {
  const colors = useThemeStore((s) => s.colors);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([
    {
      id: "welcome",
      role: "assistant",
      text: "Hello! I am your NutriVision AI Coach. Ask me about your confirmed intake today, nutrient gaps, healthy recipes, or verified food comparisons.",
    },
  ]);

  useEffect(() => {
    let active = true;
    void apiRequest<{ items: HistoryItem[] }>("/assistant/history?limit=30")
      .then((res) => {
        if (!active || !res.items?.length) return;
        const restored: ChatMsg[] = [
          {
            id: "welcome",
            role: "assistant",
            text: "Hello! I am your NutriVision AI Coach. Your past questions and personalized guidance are synced securely below.",
          },
        ];
        for (const item of res.items) {
          restored.push({ id: `hq_${item.id}`, role: "user", text: item.question });
          restored.push({
            id: `ha_${item.id}`,
            role: "assistant",
            text: item.answer,
            sources: item.grounded_sources,
            disclaimer: item.disclaimer,
          });
        }
        setMessages(restored);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const clearHistory = async () => {
    setError(null);
    try {
      await apiRequest("/assistant/history", { method: "DELETE" });
      setMessages([
        {
          id: "welcome",
          role: "assistant",
          text: "Conversation history cleared. Ask a new question about your confirmed intake, protein targets, or meal ideas.",
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear history.");
    }
  };

  const askQuestion = async (textOverride?: string) => {
    const q = (textOverride ?? question).trim();
    if (q.length < 2) return;
    setError(null);
    if (!textOverride) setQuestion("");

    const userMsg: ChatMsg = { id: `u_${Date.now()}`, role: "user", text: q };
    setMessages((prev) => [...prev, userMsg]);
    setSending(true);
    try {
      const res = await apiRequest<AssistantResp>("/assistant/chat", {
        method: "POST",
        data: { question: q },
      });
      setMessages((prev) => [
        ...prev,
        {
          id: `a_${Date.now()}`,
          role: "assistant",
          text: res.answer,
          sources: res.grounded_sources,
          disclaimer: res.disclaimer,
        },
      ]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not reach AI Nutrition Coach.");
    } finally {
      setSending(false);
    }
  };

  return (
    <ScreenContainer scroll={false} safeEdges={["left", "right", "bottom"]} keyboardVerticalOffset={90}>
      <View style={{ flex: 1, gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <MessageSquareHeart size={18} color={colors.emerald} />
            <Text style={{ fontSize: 15, fontWeight: "700", color: colors.text }}>
              Grounded AI Nutrition Coach
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear AI history"
            onPress={() => void clearHistory()}
            style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 4 }}
          >
            <Trash2 size={14} color={colors.muted} />
            <Text style={{ fontSize: 11, fontWeight: "600", color: colors.muted }}>Clear</Text>
          </Pressable>
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ maxHeight: 38 }}>
          <View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>
            {SUGGESTED_PROMPTS.map((p) => (
              <Pressable
                key={p}
                onPress={() => void askQuestion(p)}
                style={{
                  backgroundColor: colors.surfaceAlt,
                  borderWidth: 1,
                  borderColor: colors.border,
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 999,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: colors.emeraldText }}>{p}</Text>
              </Pressable>
            ))}
          </View>
        </ScrollView>

        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 10, paddingBottom: 12 }}>
          {messages.map((m) => (
            <Card
              key={m.id}
              style={{
                backgroundColor: m.role === "user" ? colors.emeraldLight : colors.surface,
                alignSelf: m.role === "user" ? "flex-end" : "stretch",
                maxWidth: m.role === "user" ? "88%" : "100%",
                gap: 6,
              }}
            >
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "700",
                  color: m.role === "user" ? colors.emeraldText : colors.muted,
                }}
              >
                {m.role === "user" ? "You" : "NutriVision AI Coach"}
              </Text>
              <Text style={{ fontSize: 13, color: colors.text, lineHeight: 19 }}>{m.text}</Text>
              {m.sources?.length ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 2 }}>
                  {m.sources.map((s) => (
                    <BadgePill key={s} label={s} tone="slate" />
                  ))}
                </View>
              ) : null}
              {m.disclaimer ? (
                <Text style={{ fontSize: 10, color: colors.muted }}>{m.disclaimer}</Text>
              ) : null}
            </Card>
          ))}
        </ScrollView>

        {error ? <AlertBox tone="error" message={error} /> : null}

        <Card style={{ gap: 8, padding: 12 }}>
          <InputField
            label="Ask NutriVision Coach"
            placeholder="Ask about calories, protein gaps, or dinner options..."
            value={question}
            onChangeText={setQuestion}
            onSubmitEditing={() => void askQuestion()}
          />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <PrimaryButton
                title="Send Question"
                loading={sending}
                onPress={() => void askQuestion()}
              />
            </View>
            <Send size={18} color={colors.emerald} />
          </View>
        </Card>
      </View>
    </ScreenContainer>
  );
}
