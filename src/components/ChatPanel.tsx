import { FormEvent, useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, Flame, Flower2, Heart, HandHeart } from 'lucide-react';
import { ChatMessage, ReactionKind } from '../types';

interface ChatPanelProps {
  messages: ChatMessage[];
  viewerCount: number;
  currentClientId: string | null;
  wsConnected: boolean;
  onSendMessage: (text: string) => void;
  onSendReaction: (kind: ReactionKind) => void;
}

function formatMessageTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export function ChatPanel({
  messages,
  viewerCount,
  currentClientId,
  wsConnected,
  onSendMessage,
  onSendReaction,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!draft.trim()) return;
    onSendMessage(draft);
    setDraft('');
  };

  return (
    <aside className="bg-white border border-[#E7E1D8] rounded-2xl flex flex-col h-[460px] lg:h-[calc(100vh-10.5rem)] min-h-[400px] overflow-hidden">
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-[#E7E1D8] flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[#C84B11] shrink-0" />
          <h2 className="text-base font-semibold text-[#181512] truncate">Family Chat</h2>
        </div>
        <div className="text-xs text-[#5C5349] font-mono tabular-nums whitespace-nowrap shrink-0">
          {viewerCount} {viewerCount === 1 ? 'viewer' : 'viewers'}
        </div>
      </div>

      {/* Messages Feed */}
      <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3.5">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <MessageSquare className="w-7 h-7 text-[#C9BEB0] mb-2" />
            <p className="text-sm font-medium text-[#181512]">No messages yet</p>
            <p className="text-xs text-[#6B6156] mt-1 max-w-[220px]">
              Say hello to the family or send a warm blessing below.
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isSelf = msg.senderId === currentClientId;
            return (
              <div key={msg.id} className="space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span
                      className={`text-xs font-semibold truncate ${
                        msg.role === 'host'
                          ? 'text-[#C84B11]'
                          : isSelf
                            ? 'text-[#181512]'
                            : 'text-[#443D35]'
                      }`}
                    >
                      {msg.senderName}
                    </span>
                    {msg.role === 'host' && (
                      <span className="text-[11px] text-[#C84B11] font-medium shrink-0">
                        · Host
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-[#857A6D] font-mono tabular-nums shrink-0">
                    {formatMessageTime(msg.timestamp)}
                  </span>
                </div>
                <p className="text-sm text-[#181512] leading-relaxed break-words">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      {/* Quick Blessings Strip */}
      <div className="px-3 py-2 border-t border-[#E7E1D8] bg-[#FAF8F5] flex items-center justify-between gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onSendReaction('namaste')}
          disabled={!wsConnected}
          className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-[#443D35] hover:bg-white border border-transparent hover:border-[#E7E1D8] transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          title="Send Namaste"
        >
          <HandHeart className="w-4 h-4 text-[#C84B11]" />
          <span>Namaste</span>
        </button>
        <button
          type="button"
          onClick={() => onSendReaction('diya')}
          disabled={!wsConnected}
          className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-[#443D35] hover:bg-white border border-transparent hover:border-[#E7E1D8] transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          title="Light a Diya"
        >
          <Flame className="w-4 h-4 text-amber-600" />
          <span>Diya</span>
        </button>
        <button
          type="button"
          onClick={() => onSendReaction('flower')}
          disabled={!wsConnected}
          className="flex-1 min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-[#443D35] hover:bg-white border border-transparent hover:border-[#E7E1D8] transition-colors disabled:opacity-50 cursor-pointer whitespace-nowrap"
          title="Offer Flowers"
        >
          <Flower2 className="w-4 h-4 text-orange-600" />
          <span>Pushpa</span>
        </button>
        <button
          type="button"
          onClick={() => onSendReaction('heart')}
          disabled={!wsConnected}
          className="min-h-[40px] min-w-[44px] flex items-center justify-center rounded-xl text-xs font-medium text-[#443D35] hover:bg-white border border-transparent hover:border-[#E7E1D8] transition-colors disabled:opacity-50 cursor-pointer"
          aria-label="Send Love"
          title="Send Love"
        >
          <Heart className="w-4 h-4 text-rose-600" />
        </button>
      </div>

      {/* Composer */}
      <form onSubmit={handleSubmit} className="p-3 border-t border-[#E7E1D8] bg-white flex items-center gap-2 shrink-0">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          maxLength={400}
          disabled={!wsConnected}
          placeholder={wsConnected ? 'Write a message or blessing...' : 'Reconnecting chat...'}
          className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#FAF8F5] border border-[#E7E1D8] text-sm text-[#181512] placeholder:text-[#857A6D] focus:outline-none focus:ring-2 focus:ring-[#C84B11]/30 focus:border-[#C84B11]"
        />
        <button
          type="submit"
          disabled={!wsConnected || !draft.trim()}
          aria-label="Send message"
          className="min-h-[44px] min-w-[44px] px-3.5 flex items-center justify-center rounded-xl bg-[#C84B11] hover:bg-[#A93D0C] disabled:bg-[#D9CFC2] text-white transition-colors cursor-pointer shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
}
