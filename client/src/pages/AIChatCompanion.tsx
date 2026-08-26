/**
 * AI Chat Companion Page
 *
 * A persistent, memory-aware conversational AI assistant for brainstorming
 * hooks, scripts, viral strategies, and content ideas. The AI knows the user's
 * brand profile (Core Memory) and always references live trending data.
 */
import { useState, useRef, useEffect } from "react";
import AppLayout from "@/components/AppLayout";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import {
  Bot,
  Send,
  Trash2,
  Sparkles,
  Brain,
  Zap,
  Loader2,
  User,
  RefreshCw,
} from "lucide-react";
import { Streamdown } from "streamdown";

const SUGGESTED_PROMPTS = [
  "Write me 5 viral hook options for a video about my niche",
  "What's trending on TikTok right now that I can use for my brand?",
  "Write a full 60-second script for a product showcase video",
  "Give me 10 hashtag strategies for maximum reach this week",
  "How do I turn my best-performing post into a content series?",
  "Write a viral caption for an Instagram Reel about my brand",
];

export default function AIChatCompanion() {
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const utils = trpc.useUtils();

  // Consume rejection context from URL params (redirected from Reject flow)
  const [rejectionHandled, setRejectionHandled] = useState(false);

  const { data: historyData, isLoading: historyLoading } = trpc.chat.getHistory.useQuery();
  const { data: memoryData } = trpc.memory.get.useQuery();

  const sendMessage = trpc.chat.sendMessage.useMutation({
    onSuccess: () => {
      utils.chat.getHistory.invalidate();
      setInput("");
    },
    onError: (err) => toast.error(err.message ?? "Failed to send message"),
  });

  const clearHistory = trpc.chat.clearHistory.useMutation({
    onSuccess: () => {
      utils.chat.getHistory.invalidate();
      toast.success("Conversation cleared");
    },
  });

  const messages = historyData?.messages ?? [];

  // Auto-scroll to bottom when messages change
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, sendMessage.isPending]);

  // Auto-send rejection diagnosis when redirected from Reject flow
  useEffect(() => {
    if (rejectionHandled) return;
    const params = new URLSearchParams(window.location.search);
    const context = params.get("context");
    const draftId = params.get("draftId");
    const reason = params.get("reason");
    if (context === "rejected_draft" && draftId) {
      setRejectionHandled(true);
      const diagnosisPrompt = `I just rejected draft #${draftId}${reason ? ` because: "${decodeURIComponent(reason)}"` : ""}. Diagnose what went wrong with this draft and generate a completely new, improved version. Apply your strongest viral hook archetype and fix the issues I identified.`;
      sendMessage.mutate({ message: diagnosisPrompt });
      // Clean URL params
      window.history.replaceState({}, "", "/chat");
    }
  }, [rejectionHandled]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSend = () => {
    const text = input.trim();
    if (!text) return;
    sendMessage.mutate({ message: text });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleSuggestedPrompt = (prompt: string) => {
    setInput(prompt);
    textareaRef.current?.focus();
  };

  const hasMemory = memoryData && (memoryData.niche || memoryData.brandVoice);

  return (
    <AppLayout>
      <div className="flex flex-col h-[calc(100vh-4rem)] p-4 max-w-4xl mx-auto w-full">
        {/* Header */}
        <div className="flex items-center justify-between mb-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary/20 flex items-center justify-center">
              <Bot className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h1 className="font-heading text-xl font-bold flex items-center gap-2">
                POST AI
                <Badge variant="outline" className="text-xs border-primary/40 text-primary">
                  <Zap className="w-3 h-3 mr-1" />
                  Live Trends
                </Badge>
              </h1>
              <p className="text-muted-foreground text-xs">Your viral content strategist — powered by real-time market intelligence</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {hasMemory && (
              <Badge variant="secondary" className="text-xs gap-1">
                <Brain className="w-3 h-3" />
                Core Memory Active
              </Badge>
            )}
            {messages.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => clearHistory.mutate()}
                disabled={clearHistory.isPending}
                className="text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="w-4 h-4" />
              </Button>
            )}
          </div>
        </div>

        <Separator className="mb-4 shrink-0" />

        {/* Messages area */}
        <ScrollArea className="flex-1 pr-2">
          {historyLoading ? (
            <div className="flex items-center justify-center h-32 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin mr-2" />
              Loading conversation…
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-12 text-center">
              <div className="w-16 h-16 rounded-2xl bg-primary/10 flex items-center justify-center mb-4">
                <Sparkles className="w-8 h-8 text-primary" />
              </div>
              <h2 className="font-heading text-lg font-semibold mb-2">Start a conversation</h2>
              <p className="text-muted-foreground text-sm max-w-sm mb-6">
                Ask me anything about viral content, hooks, scripts, or trending strategies.
                I know your brand and what's trending right now.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-lg">
                {SUGGESTED_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    onClick={() => handleSuggestedPrompt(prompt)}
                    className="text-left p-3 rounded-lg border border-border hover:border-primary/40 hover:bg-primary/5 text-sm text-muted-foreground hover:text-foreground transition-all"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4 pb-4">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${msg.role === "user" ? "flex-row-reverse" : "flex-row"}`}
                >
                  <div className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center ${
                    msg.role === "user" ? "bg-primary/20" : "bg-muted"
                  }`}>
                    {msg.role === "user"
                      ? <User className="w-4 h-4 text-primary" />
                      : <Bot className="w-4 h-4 text-muted-foreground" />
                    }
                  </div>
                  <div className={`max-w-[80%] rounded-2xl px-4 py-3 text-sm ${
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground rounded-tr-sm"
                      : "bg-muted text-foreground rounded-tl-sm"
                  }`}>
                    {msg.role === "assistant"
                      ? <Streamdown className="prose prose-sm prose-invert max-w-none">{msg.content}</Streamdown>
                      : <p className="whitespace-pre-wrap">{msg.content}</p>
                    }
                  </div>
                </div>
              ))}
              {/* Pending message indicator */}
              {sendMessage.isPending && (
                <div className="flex gap-3">
                  <div className="w-8 h-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                    <Bot className="w-4 h-4 text-muted-foreground" />
                  </div>
                  <div className="bg-muted rounded-2xl rounded-tl-sm px-4 py-3">
                    <div className="flex items-center gap-1">
                      <div className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce [animation-delay:0ms]" />
                      <div className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce [animation-delay:150ms]" />
                      <div className="w-2 h-2 rounded-full bg-muted-foreground/60 animate-bounce [animation-delay:300ms]" />
                    </div>
                  </div>
                </div>
              )}
              <div ref={bottomRef} />
            </div>
          )}
        </ScrollArea>

        {/* Input area */}
        <div className="shrink-0 mt-4">
          <Card className="bg-card border-border">
            <CardContent className="p-3">
              <div className="flex gap-2 items-end">
                <Textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Ask about hooks, scripts, trends, strategies… (Enter to send, Shift+Enter for new line)"
                  className="min-h-[60px] max-h-[160px] resize-none bg-transparent border-0 focus-visible:ring-0 p-0 text-sm"
                  disabled={sendMessage.isPending}
                />
                <Button
                  onClick={handleSend}
                  disabled={!input.trim() || sendMessage.isPending}
                  size="sm"
                  className="shrink-0 h-9 w-9 p-0"
                >
                  {sendMessage.isPending
                    ? <Loader2 className="w-4 h-4 animate-spin" />
                    : <Send className="w-4 h-4" />
                  }
                </Button>
              </div>
            </CardContent>
          </Card>
          <p className="text-xs text-muted-foreground text-center mt-2">
            POST AI uses live trend data and your Core Memory to personalize every response.
          </p>
        </div>
      </div>
    </AppLayout>
  );
}
