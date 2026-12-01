import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Bot, Check, ChevronDown, ImageIcon, Lock, Paperclip, Presentation, Send, Sparkles, UserRound, Video, Globe, X, Zap,
} from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { type AIModel, chatPacks } from '@/lib/types';
import { fetchModels, fetchProfileCredits, purchaseCredits, sendChatRequest, type ChatResponse } from '@/lib/ai-api';

const MAX_COMPARE_MODELS = 3;

type CompareResult = { model: string; content?: string; credits?: number; error?: string };

type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  model?: string;
  credits?: number;
  compare?: CompareResult[];
};

type Mode = 'chat' | 'compare';

const COMING_SOON = [
  { key: 'websites', label: 'Websites', icon: Globe },
  { key: 'videos', label: 'Videos', icon: Video },
  { key: 'slides', label: 'Slides', icon: Presentation },
] as const;

export function ChatPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('chat');
  const [message, setMessage] = useState('');
  const [selectedModelId, setSelectedModelId] = useState<string | null>(null);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [models, setModels] = useState<AIModel[]>([]);
  const [chatCredits, setChatCredits] = useState(100);
  const [showBuyCredits, setShowBuyCredits] = useState(false);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    { role: 'assistant', content: `Hello ${user?.name ?? 'there'}. I'm ready when you are. What would you like to work on today?` },
  ]);
  const [creditError, setCreditError] = useState('');
  const [generating, setGenerating] = useState(false);
  const [lastResponse, setLastResponse] = useState<ChatResponse | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchModels().then(setModels);
    fetchProfileCredits().then(c => setChatCredits(c.free + c.paid));
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem(`bdchat-messages-${id}`);
    if (stored) {
      try { setMessages(JSON.parse(stored)); } catch { /* keep default */ }
    }
  }, [id]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const groupedModels = models.reduce<Record<string, AIModel[]>>((acc, m) => {
    const key = m.provider_label ?? 'Other';
    if (!acc[key]) acc[key] = [];
    acc[key].push(m);
    return acc;
  }, {});

  const currentModel = models.find(m => m.id === selectedModelId);
  const displayLabel = currentModel?.display_name ?? 'Smart AI';
  const isEmpty = mode === 'chat' && messages.length <= 1 && !generating;
  const firstName = (user?.name ?? '').split(' ')[0] || 'there';
  const compareModels = compareIds
    .map(id => models.find(m => m.id === id))
    .filter((m): m is AIModel => Boolean(m));

  const toggleCompare = (modelId: string) => {
    setCreditError('');
    setCompareIds(prev => {
      if (prev.includes(modelId)) return prev.filter(x => x !== modelId);
      if (prev.length >= MAX_COMPARE_MODELS) {
        setCreditError(`You can compare up to ${MAX_COMPARE_MODELS} models at a time.`);
        return prev;
      }
      return [...prev, modelId];
    });
  };

  const persist = (next: ChatMessage[]) => {
    try { localStorage.setItem(`bdchat-messages-${id}`, JSON.stringify(next)); } catch { /* not saved */ }
  };

  const historyFor = (list: ChatMessage[]) => list.map(m => ({
    role: m.role,
    content: m.content,
  }));

  const sendSingle = async (text: string) => {
    const chatMessages = [...historyFor(messages), { role: 'user' as const, content: text }];
    const { data, error } = await sendChatRequest({
      messages: chatMessages,
      mode: selectedModelId ? 'manual' : 'auto',
      selectedModel: selectedModelId ?? undefined,
    });

    if (error) {
      setCreditError(error);
      if (error.includes('Insufficient credits')) setShowBuyCredits(true);
      return;
    }
    if (data) {
      setLastResponse(data);
      setChatCredits(data.credits.remaining);
      const next: ChatMessage[] = [
        ...messages,
        { role: 'user', content: text },
        { role: 'assistant', content: data.content, model: data.model, credits: data.credits.charged },
      ];
      setMessages(next);
      persist(next);
    }
  };

  const sendCompare = async (text: string) => {
    if (compareModels.length === 0) {
      setCreditError('Pick at least one model to compare.');
      return;
    }
    const chatMessages = [...historyFor(messages), { role: 'user' as const, content: text }];

    // Each selected model is a separate request. The server bills each one.
    const responses = await Promise.all(
      compareModels.map(m => sendChatRequest({ messages: chatMessages, mode: 'manual', selectedModel: m.id })),
    );

    const results: CompareResult[] = responses.map((r, i) => {
      if (r.error || !r.data) {
        return { model: compareModels[i].display_name, error: r.error ?? 'Request failed' };
      }
      setChatCredits(r.data.credits.remaining);
      setLastResponse(r.data);
      return { model: r.data.model, content: r.data.content, credits: r.data.credits.charged };
    });

    const firstOk = results.find(r => r.content);
    const next: ChatMessage[] = [
      ...messages,
      { role: 'user', content: text },
      { role: 'assistant', content: firstOk?.content ?? '', compare: results },
    ];
    setMessages(next);
    persist(next);

    const failed = results.filter(r => r.error);
    if (failed.length > 0) {
      setCreditError(failed.map(f => `${f.model}: ${f.error}`).join(' · '));
      if (failed.some(f => f.error?.includes('Insufficient credits'))) setShowBuyCredits(true);
    }
  };

  const send = async () => {
    if (!message.trim() || generating) return;
    const text = message.trim();
    setCreditError('');
    setGenerating(true);
    setMessage('');
    try {
      if (mode === 'compare') await sendCompare(text);
      else await sendSingle(text);
    } finally {
      setGenerating(false);
    }
  };

  const onModeClick = (key: string) => {
    if (key === 'chat' || key === 'compare') {
      setMode(key);
      setCreditError('');
      return;
    }
    if (key === 'images') navigate('/images');
  };

  return (
    <div className="animate-in mx-auto flex h-[calc(100vh-160px)] max-w-5xl flex-col">
      {/* Mode tabs: horizontal scroll on phones */}
      <div className={`-mx-1 mb-4 flex items-center gap-2 overflow-x-auto px-1 pb-1 scrollbar ${isEmpty ? 'hidden' : ''}`}>
        <ModeTab active={mode === 'chat'} onClick={() => onModeClick('chat')} icon={<Bot size={15} />} label="Chat" />
        <ModeTab active={mode === 'compare'} onClick={() => onModeClick('compare')} icon={<Sparkles size={15} />} label="Compare" />
        <ModeTab active={false} onClick={() => onModeClick('images')} icon={<ImageIcon size={15} />} label="Images" />
        {COMING_SOON.map(item => (
          <button
            key={item.key}
            type="button"
            disabled
            aria-disabled="true"
            title={`${item.label} is coming soon`}
            className="flex shrink-0 cursor-not-allowed items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-white/60 px-3.5 py-2 text-sm font-semibold text-slate-400"
          >
            <item.icon size={15} />
            {item.label}
            <Lock size={11} />
          </button>
        ))}
      </div>

      {/* Header */}
      <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="heading text-2xl font-extrabold">{mode === 'compare' ? 'Compare models' : 'Chat with AI'}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {mode === 'compare'
              ? `Pick up to ${MAX_COMPARE_MODELS} models. Each one answers the same message.`
              : 'Just ask. Smart AI picks the best model, or choose one yourself.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 shadow-sm">
            <Zap size={15} className="text-amber-500" />
            <span className="text-sm font-bold text-slate-700">{chatCredits}</span>
            <span className="text-xs text-slate-400">credits</span>
            <button onClick={() => setShowBuyCredits(true)} className="ml-1 text-xs font-bold text-indigo-600 hover:text-indigo-700">Buy more</button>
          </div>

          <div className="relative">
            <button
              onClick={() => setShowModelPicker(!showModelPicker)}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white py-2.5 pl-4 pr-10 text-sm font-bold text-slate-700 shadow-sm transition hover:border-indigo-300"
            >
              {mode === 'chat' && !selectedModelId && <Sparkles size={15} className="text-indigo-500" />}
              {mode === 'compare' ? `Models (${compareIds.length}/${MAX_COMPARE_MODELS})` : displayLabel}
              <ChevronDown size={15} className="pointer-events-none absolute right-3 top-3.5 text-slate-400" />
            </button>

            {showModelPicker && (
              <>
                <button className="fixed inset-0 z-10" aria-label="Close model picker" onClick={() => setShowModelPicker(false)} />
                <div className="absolute right-0 top-12 z-20 max-h-[70vh] w-72 overflow-y-auto rounded-2xl border border-slate-200 bg-white py-2 shadow-2xl">
                  {mode === 'chat' && (
                    <button
                      onClick={() => { setSelectedModelId(null); setShowModelPicker(false); }}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-slate-50 ${!selectedModelId ? 'bg-indigo-50' : ''}`}
                    >
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-pink-500 text-white">
                        <Sparkles size={15} />
                      </div>
                      <div className="flex-1">
                        <div className="text-sm font-bold text-slate-800">Smart AI</div>
                        <div className="text-[11px] text-slate-400">Best model picked automatically</div>
                      </div>
                      {!selectedModelId && <Check size={16} className="text-indigo-600" />}
                    </button>
                  )}

                  {mode === 'chat' && <div className="my-1 border-t border-slate-100" />}

                  {Object.entries(groupedModels).map(([providerLabel, providerModels]) => {
                    if (!providerModels || providerModels.length === 0) return null;
                    return (
                      <div key={providerLabel}>
                        <div className="px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {providerLabel}
                        </div>
                        {providerModels.map(m => {
                          const isSelected = mode === 'chat' ? selectedModelId === m.id : compareIds.includes(m.id);
                          return (
                            <button
                              key={m.id}
                              onClick={() => {
                                if (mode === 'chat') { setSelectedModelId(m.id); setShowModelPicker(false); }
                                else toggleCompare(m.id);
                              }}
                              className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-slate-50 ${isSelected ? 'bg-indigo-50' : ''}`}
                            >
                              <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-100 text-[10px] font-bold text-slate-600">
                                {m.display_name.slice(0, 2)}
                              </div>
                              <div className="flex-1">
                                <div className="text-sm font-semibold text-slate-800">{m.display_name}</div>
                                <div className="flex items-center gap-1 text-[11px] text-slate-400">
                                  <Zap size={9} className="text-amber-500" />
                                  {m.minimum_credits}+ credits/msg
                                </div>
                              </div>
                              {isSelected && <Check size={15} className="text-indigo-600" />}
                            </button>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {lastResponse && !generating && mode === 'chat' && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-sm">
          <span className="font-bold text-slate-700">Used:</span>
          <span className="flex items-center gap-1 text-amber-600">
            <Zap size={11} /> {lastResponse.credits.charged} credits
          </span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-600">{lastResponse.model}</span>
          <span className="text-slate-400">·</span>
          <span className="text-slate-500">{lastResponse.usage.totalTokens} tokens</span>
        </div>
      )}

      {creditError && (
        <div className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-600">{creditError}</div>
      )}

      {/* Messages */}
      <div ref={scrollRef} className={`flex-1 space-y-7 overflow-y-auto scrollbar rounded-3xl border border-slate-200/80 bg-white p-4 card-shadow sm:p-8 ${isEmpty ? 'hidden' : ''}`}>
        {messages.map((item, i) => (
          <div key={i} className={`flex gap-3 ${item.role === 'user' ? 'flex-row-reverse' : ''}`}>
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${item.role === 'assistant' ? 'bg-gradient-to-br from-indigo-500 to-pink-500 text-white' : 'bg-slate-100 text-slate-600'}`}>
              {item.role === 'assistant' ? <Bot size={17} /> : <UserRound size={17} />}
            </div>
            <div className={`min-w-0 ${item.compare ? 'w-full max-w-full' : 'max-w-[85%] sm:max-w-[78%]'}`}>
              {item.compare ? (
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {item.compare.map((r, j) => (
                    <div key={j} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <div className="mb-2 flex items-center justify-between gap-2 text-xs font-bold text-slate-600">
                        <span className="truncate">{r.model}</span>
                        {r.credits !== undefined && (
                          <span className="flex shrink-0 items-center gap-0.5 text-amber-600"><Zap size={10} />{r.credits}</span>
                        )}
                      </div>
                      {r.error ? (
                        <p className="text-sm text-red-600">{r.error}</p>
                      ) : (
                        <p className="whitespace-pre-wrap text-sm leading-7 text-slate-700">{r.content}</p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className={`whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-7 ${item.role === 'assistant' ? 'rounded-tl-sm bg-slate-50 text-slate-700' : 'rounded-tr-sm bg-[#111827] text-white'}`}>
                    {item.content}
                  </div>
                  {item.model && item.role === 'assistant' && (
                    <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-400">
                      <span>{item.model}</span>
                      {item.credits && <><span>·</span><span className="flex items-center gap-0.5"><Zap size={8} className="text-amber-500" />{item.credits} credits</span></>}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        ))}
        {generating && (
          <div className="flex gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-pink-500 text-white">
              <Bot size={17} />
            </div>
            <div className="flex items-center gap-2 rounded-2xl rounded-tl-sm bg-slate-50 px-4 py-3">
              <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.3s]" />
              <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-400 [animation-delay:-0.15s]" />
              <span className="h-2 w-2 animate-bounce rounded-full bg-indigo-400" />
            </div>
          </div>
        )}
      </div>

      {isEmpty && (
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          <h2 className="heading text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">Hi {firstName}, how can I help you today?</h2>
        </div>
      )}

      {/* Input */}
      <div className="mt-4">
        {mode === 'compare' && compareModels.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-2">
            {compareModels.map(m => (
              <button
                key={m.id}
                onClick={() => toggleCompare(m.id)}
                className="flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700"
              >
                {m.display_name}
                <X size={11} />
              </button>
            ))}
          </div>
        )}
        <div className="flex items-end gap-2 rounded-[28px] border border-slate-200 bg-white p-2 shadow-[0_8px_30px_rgba(15,23,42,0.08)] focus-within:border-emerald-300 focus-within:ring-4 focus-within:ring-emerald-50">
          <button
            type="button"
            disabled
            title="File attachments are not available yet"
            aria-label="File attachments are not available yet"
            className="mb-0.5 flex h-10 w-10 shrink-0 cursor-not-allowed items-center justify-center rounded-xl text-slate-300"
          >
            <Paperclip size={19} />
          </button>
          <textarea
            value={message}
            onChange={e => setMessage(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={mode === 'compare' ? 'Ask the selected models…' : 'Message BDChat...'}
            rows={1}
            className="max-h-32 min-h-10 flex-1 resize-none bg-transparent px-2 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400"
          />
          <button
            onClick={send}
            disabled={generating}
            aria-label="Send message"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white transition hover:bg-indigo-700 disabled:opacity-60"
          >
            <Send size={17} />
          </button>
        </div>
        <div className="mt-3 flex flex-col gap-1 px-1 text-[11px] text-slate-400 sm:flex-row sm:items-center sm:justify-between">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>Press Enter to send · Shift + Enter for a new line</span>
            <span>File attachments coming soon</span>
          </span>
          <span className="flex items-center gap-1">
            <Sparkles size={11} className="text-indigo-400" />
            {mode === 'compare'
              ? `Comparing ${compareModels.length} model${compareModels.length === 1 ? '' : 's'} · 1 message each`
              : selectedModelId ? `Using ${displayLabel}` : 'Smart AI — best model selected automatically'}
          </span>
        </div>
      </div>

      {isEmpty && (
        <div className="mt-5 flex flex-wrap justify-center gap-2.5">
          <EmptyChip label="Websites" soon />
          <EmptyChip label="Videos" soon />
          <EmptyChip label="Slides" soon />
          <EmptyChip label="Images" onClick={() => navigate('/images')} />
          <EmptyChip label="Compare" onClick={() => setMode('compare')} />
        </div>
      )}

      {showBuyCredits && (
        <BuyCreditsInline credits={chatCredits} onClose={() => setShowBuyCredits(false)} onBuy={async (amount) => { const res = await purchaseCredits(amount); if (res.success) { setChatCredits(res.newBalance); setCreditError(''); } else { setCreditError(res.error ?? 'Purchase failed'); } setShowBuyCredits(false); }} />
      )}
    </div>
  );
}

function EmptyChip({ label, onClick, soon }: { label: string; onClick?: () => void; soon?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={soon}
      title={soon ? `${label} is coming soon` : label}
      className={`flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition ${soon ? 'cursor-not-allowed border-slate-200 bg-white/70 text-slate-400' : 'border-slate-200 bg-white text-slate-700 shadow-sm hover:border-emerald-300 hover:text-slate-900'}`}
    >
      {label}
      {soon && <span className="text-[10px] uppercase tracking-wider">soon</span>}
    </button>
  );
}

function ModeTab({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-semibold shadow-sm transition ${active ? 'border-indigo-200 bg-indigo-600 text-white' : 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300'}`}
    >
      {icon}
      {label}
    </button>
  );
}

function BuyCreditsInline({ credits, onClose, onBuy }: { credits: number; onClose: () => void; onBuy: (amount: number) => void }) {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-3xl bg-white p-6 shadow-2xl animate-in">
        <div className="mb-6 flex items-start justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600"><Zap size={20} /></div>
            <div>
              <h2 className="heading text-lg font-extrabold">Buy credits</h2>
              <p className="text-sm text-slate-500">Current balance: {credits} credits · ৳1 = 2.5 credits</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={20} /></button>
        </div>
        <div className="grid grid-cols-2 gap-3">
          {chatPacks.map(pack => (
            <button key={pack.amount} onClick={() => setSelected(pack.amount)} className={`relative rounded-2xl border-2 p-4 text-left transition ${selected === pack.amount ? 'border-indigo-500 bg-indigo-50' : 'border-slate-200 hover:border-slate-300'}`}>
              <div className="heading text-xl font-extrabold text-slate-900">{pack.label}</div>
              <div className="mt-1 text-xs text-slate-400">৳1 = 2.5 credits</div>
              <div className="mt-3"><span className="heading text-2xl font-extrabold text-indigo-600">৳{pack.price.toLocaleString()}</span></div>
            </button>
          ))}
        </div>
        <div className="mt-5 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
          Credits are used for both chat and image generation. Each model has a different credit cost. Credits never expire.
        </div>
        <button disabled={!selected} onClick={() => selected && onBuy(selected)} className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-[#111827] py-3.5 text-sm font-bold text-white transition hover:bg-indigo-600 disabled:opacity-50">
          {selected ? `Pay ৳${chatPacks.find(p => p.amount === selected)?.price.toLocaleString()}` : 'Select a pack'}
        </button>
      </div>
    </div>
  );
}
