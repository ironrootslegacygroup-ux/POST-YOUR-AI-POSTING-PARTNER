import { useEffect, useRef, useState } from "react";
import AppLayout from "@/components/AppLayout";
import { Button } from "@/components/ui/button";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Loader2, Send, Brain, Trash2 } from "lucide-react";

type Msg = { role: "user" | "assistant"; content: string };

export default function PostCoach() {
  const utils = trpc.useUtils();
  const { data: history } = trpc.chat.getHistory.useQuery();
  const { data: memory } = trpc.coach.getMemory.useQuery();
  const send = trpc.chat.sendMessage.useMutation();
  const clear = trpc.chat.clearHistory.useMutation();

  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (history?.messages) setMessages(history.messages.map((m) => ({ role: m.role, content: m.content })));
  }, [history]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, send.isPending]);

  const submit = async () => {
    const text = input.trim();
    if (!text || send.isPending) return;
    setInput("");
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    try {
      const r = await send.mutateAsync({ message: text });
      setMessages((prev) => [...prev, { role: "assistant", content: r.content }]);
    } catch {
      toast.error("POST Coach couldn't reply. Try again.");
      setMessages((prev) => prev.slice(0, -1));
      setInput(text);
    }
  };

  const doClear = async () => {
    await clear.mutateAsync();
    setMessages([]);
    await utils.chat.getHistory.invalidate();
  };

  const niche = (memory?.brand?.niche as string) || null;

  return (
    <AppLayout>
      <div className="flex flex-col h-[calc(100vh-56px)] md:h-screen max-w-3xl mx-auto" data-testid="post-coach-page">
        {/* Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <div className="w-10 h-10 rounded-xl bg-primary/15 flex items-center justify-center shrink-0">
            <Brain className="w-5 h-5 text-primary" />
          </div>
          <div className="flex-1 min-w-0">
            <h1 className="text-lg font-bold leading-tight">POST Coach</h1>
            <p className="text-xs text-muted-foreground truncate">
              Brainstorm freely{niche ? ` · coaching for ${niche}` : ""} · remembers today's chat, your brand & the virality core
            </p>
          </div>
          {messages.length > 0 && (
            <Button size="icon" variant="ghost" onClick={doClear} data-testid="clear-chat-btn" title="Clear conversation">
              <Trash2 className="w-4 h-4 text-muted-foreground" />
            </Button>
          )}
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3" data-testid="chat-messages">
          {messages.length === 0 && (
            <div className="text-center text-muted-foreground py-10 space-y-2">
              <Brain className="w-8 h-8 mx-auto opacity-40" />
              <p className="text-sm">No idea what to post? Just start typing.</p>
              <p className="text-xs">Ask for hooks, scripts, angles, trends — anything. I know your brand and what always goes viral.</p>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`} data-testid={`msg-${m.role}-${i}`}>
              <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm whitespace-pre-wrap break-words ${
                m.role === "user" ? "bg-primary text-primary-foreground rounded-br-md" : "bg-muted text-foreground rounded-bl-md"
              }`}>
                {m.content}
              </div>
            </div>
          ))}
          {send.isPending && (
            <div className="flex justify-start" data-testid="coach-typing">
              <div className="bg-muted rounded-2xl rounded-bl-md px-4 py-2.5"><Loader2 className="w-4 h-4 animate-spin text-muted-foreground" /></div>
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="border-t border-border p-3 flex items-end gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }}
            rows={1}
            placeholder="Message POST Coach…"
            data-testid="coach-input"
            className="flex-1 max-h-32 resize-none rounded-2xl bg-muted border border-border px-4 py-2.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary"
          />
          <Button onClick={submit} disabled={send.isPending || !input.trim()} className="glow-violet shrink-0 rounded-full h-11 w-11 p-0" data-testid="coach-send-btn">
            {send.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </div>
      </div>
    </AppLayout>
  );
}
