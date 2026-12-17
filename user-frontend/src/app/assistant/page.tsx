"use client";

import React, { useState } from "react";
import { MessageSquareHeart, Send, Sparkles } from "lucide-react";
import { apiRequest, ApiError } from "@/lib/api";
import { UserShell } from "@/components/UserShell";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, Input } from "@/components/ui/primitives";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  sources?: string[];
  disclaimer?: string;
}

const SAMPLE_PROMPTS = [
  "How much protein did I consume today?",
  "What should I eat for dinner?",
  "Which foods are rich in iron?",
  "How can I improve fiber intake?",
  "Compare paneer and chicken",
  "Analyze my weekly diet",
];

export default function AssistantPage() {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "Hello! Ask me anything about your confirmed daily meals, weekly nutrition trends, nutrient-rich foods, or dinner ideas. All answers are grounded strictly in your MongoDB meal records and NutriVision's food composition database.",
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (question: string) => {
    if (!question.trim() || loading) return;
    setMessages((prev) => [...prev, { role: "user", content: question }]);
    setInput("");
    setLoading(true);
    try {
      const res = await apiRequest<{
        answer: string;
        grounded_sources: string[];
        disclaimer: string;
      }>("/assistant/chat", {
        method: "POST",
        body: JSON.stringify({ question }),
      });
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: res.answer,
          sources: res.grounded_sources,
          disclaimer: res.disclaimer,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          content: err instanceof ApiError ? err.detail : "Unable to reach nutrition assistant.",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <UserShell
      title="AI Nutrition Assistant"
      subtitle="Conversational nutrition coaching strictly grounded in your confirmed meals and verified database"
    >
      <div className="grid gap-6 lg:grid-cols-4">
        <Card className="lg:col-span-3 flex flex-col min-h-[540px]">
          <CardHeader className="border-b border-emerald-100">
            <CardTitle className="flex items-center gap-2">
              <MessageSquareHeart className="h-5 w-5 text-emerald-600" />
              Nutrition Conversation
            </CardTitle>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col justify-between p-5 gap-4">
            <div className="space-y-4 overflow-y-auto max-h-[420px] pr-1">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap ${
                      m.role === "user"
                        ? "bg-emerald-600 text-white"
                        : "bg-emerald-50/70 border border-emerald-100 text-slate-800"
                    }`}
                  >
                    {m.content}
                    {m.sources && m.sources.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-emerald-200/70 flex flex-wrap gap-1.5">
                        {m.sources.map((s) => (
                          <Badge key={s} tone="emerald">{s}</Badge>
                        ))}
                      </div>
                    )}
                    {m.disclaimer && (
                      <p className="mt-2 text-[11px] text-slate-500">{m.disclaimer}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendQuestion(input);
              }}
              className="flex gap-2 pt-2 border-t border-slate-100"
            >
              <Input
                placeholder="Ask about your protein today, iron-rich foods, or dinner ideas..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
              />
              <Button type="submit" disabled={loading}>
                <Send className="h-4 w-4" />
                {loading ? "Thinking..." : "Send"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card className="h-fit">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-sm">
              <Sparkles className="h-4 w-4 text-emerald-600" />
              Suggested Questions
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {SAMPLE_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => void sendQuestion(q)}
                className="w-full text-left rounded-xl border border-emerald-100 bg-emerald-50/40 px-3 py-2.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 transition"
              >
                {q}
              </button>
            ))}
          </CardContent>
        </Card>
      </div>
    </UserShell>
  );
}
