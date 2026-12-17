import React, { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Check,
  Send,
  Settings,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import {
  AiChatResponse,
  AiStatusResponse,
  fetchAiStatus,
  sendAiChat,
  updateAiConfig,
} from '../api/client';
import { VaultProject } from '../types/vault';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  proposal?: {
    summary: AiChatResponse['summary'];
    project: VaultProject;
    quickReplies: string[];
    engineUsed: string;
  };
}

interface AiArchitectDrawerProps {
  open: boolean;
  onClose: () => void;
  printerId: string;
  onApplyProject: (proj: VaultProject) => void;
}

const EXAMPLE_PROMPTS = [
  'I want an under-desk shelving, max 500mm high, space for basic stationery, some papers, and some cables, just general office style stuff.',
  'Rolling workshop cart on TPU wheels for M3-M5 bolts, electronics PCBs, and hand tools, stealth black & orange.',
  'Compact wall-mounted M4 organizer for soldering tools and resistors, clean minimal style.',
  'Portable S4 organizer with top carry handle for camera batteries, SD cards, and USB cables.',
];

function renderBoldText(text: string): React.ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) {
      return (
        <strong key={i} className="font-semibold text-white">
          {p.slice(2, -2)}
        </strong>
      );
    }
    if (p.startsWith('`') && p.endsWith('`')) {
      return (
        <code key={i} className="px-1 py-0.2 rounded bg-zinc-950 text-[#E8742F] font-mono text-[11px]">
          {p.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={i}>{p}</React.Fragment>;
  });
}

export const AiArchitectDrawer: React.FC<AiArchitectDrawerProps> = ({
  open,
  onClose,
  printerId,
  onApplyProject,
}) => {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [aiState, setAiState] = useState<Record<string, unknown>>({});
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [autoApply, setAutoApply] = useState(true);
  const [status, setStatus] = useState<AiStatusResponse | null>(null);
  const [showSettings, setShowSettings] = useState(false);

  const [cfgMode, setCfgMode] = useState('auto');
  const [cfgUrl, setCfgUrl] = useState('');
  const [cfgModel, setCfgModel] = useState('');

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      fetchAiStatus()
        .then((st) => {
          setStatus(st);
          setCfgMode(st.config.mode || 'auto');
          setCfgUrl(st.config.customUrl || st.config.ollamaUrl || '');
          setCfgModel(st.config.model || st.availableModels[0] || '');
        })
        .catch(() => {});
    }
  }, [open]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  if (!open) return null;

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || loading) return;
    const nextHistory = [...messages, { role: 'user' as const, content: trimmed }];
    setMessages(nextHistory);
    setInput('');
    setLoading(true);
    try {
      const apiMsgs = nextHistory.map((m) => ({ role: m.role, content: m.content }));
      const res = await sendAiChat(apiMsgs, aiState, printerId);
      setAiState(res.updatedState || {});
      const assistantMsg: ChatMessage = {
        role: 'assistant',
        content: res.reply,
        proposal: {
          summary: res.summary,
          project: res.proposedProject,
          quickReplies: res.quickReplies || [],
          engineUsed: res.engineUsed,
        },
      };
      setMessages([...nextHistory, assistantMsg]);
      if (autoApply && res.proposedProject) {
        onApplyProject(res.proposedProject);
      }
    } catch (err: any) {
      setMessages([
        ...nextHistory,
        { role: 'assistant', content: `Error: ${err?.message || 'Could not reach AI Architect.'}` },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const latestProposal = [...messages].reverse().find((m) => m.proposal)?.proposal;

  return (
    <aside className="w-[380px] shrink-0 border-l border-zinc-800 bg-zinc-950 flex flex-col min-h-0 shadow-2xl z-30">
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-zinc-800 flex items-center justify-between bg-zinc-900/60">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#E8742F]/20 border border-[#E8742F]/60 flex items-center justify-center text-[#E8742F]">
            <Bot className="w-4 h-4" />
          </div>
          <div>
            <div className="text-xs font-bold text-zinc-100 flex items-center gap-1.5">
              <span>Vault AI Architect</span>
              <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-300">
                {status?.activeEngine === 'builtin'
                  ? 'Local Rules'
                  : status?.activeEngine || 'Local'}
              </span>
            </div>
            <div className="text-[10px] text-zinc-400">Describe what you want to store</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setShowSettings(!showSettings)}
            className={`p-1.5 rounded-md ${
              showSettings ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
            }`}
            title="Local LLM Settings (Ollama / LM Studio)"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onClose}
            className="p-1.5 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800"
            title="Close AI Architect"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Engine Settings Popover */}
      {showSettings && (
        <div className="p-3 border-b border-zinc-800 bg-zinc-900/90 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-zinc-200">AI Backend</span>
            <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoApply}
                onChange={(e) => setAutoApply(e.target.checked)}
                className="accent-[#E8742F]"
              />
              Auto-apply to 3D
            </label>
          </div>
          <select
            value={cfgMode}
            onChange={(e) => setCfgMode(e.target.value)}
            className="w-full bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
          >
            <option value="auto">Auto (Ollama / LM Studio if running, else Built-in)</option>
            <option value="builtin">Built-in Offline Vault Engineer (instant)</option>
            <option value="ollama">Local Ollama (127.0.0.1:11434)</option>
            <option value="lmstudio">Local LM Studio (127.0.0.1:1234)</option>
            <option value="openai_compat">Custom OpenAI-Compatible Endpoint</option>
          </select>
          {cfgMode !== 'builtin' && (
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                placeholder="Model (e.g. qwen2.5)"
                value={cfgModel}
                onChange={(e) => setCfgModel(e.target.value)}
                className="bg-zinc-950 border border-zinc-700 rounded px-2 py-1 text-zinc-100"
              />
              <button
                onClick={async () => {
                  const next = await updateAiConfig({
                    mode: cfgMode,
                    model: cfgModel,
                    ...(cfgMode === 'openai_compat' ? { customUrl: cfgUrl } : {}),
                  });
                  setStatus(next);
                  setShowSettings(false);
                }}
                className="bg-[#E8742F] text-zinc-950 font-semibold rounded px-2 py-1"
              >
                Save & Probe
              </button>
            </div>
          )}
        </div>
      )}

      {/* Messages Timeline */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="space-y-3 pt-2">
            <div className="bg-zinc-900/70 border border-zinc-800 rounded-xl p-3 text-xs text-zinc-300 space-y-1.5">
              <div className="font-semibold text-zinc-100 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#E8742F]" /> Tell me what you want to build
              </div>
              <p className="text-[11px] text-zinc-400">
                Mention where it goes (under-desk, wall, rolling cart), size limits, items to store, and style. I’ll draft a Vault stack, ask follow-up questions, and update your 3D view live.
              </p>
            </div>

            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                Try an example
              </div>
              {EXAMPLE_PROMPTS.map((ex, idx) => (
                <button
                  key={idx}
                  onClick={() => sendMessage(ex)}
                  className="w-full text-left text-[11px] p-2.5 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-[#E8742F]/70 text-zinc-300 hover:text-white transition leading-relaxed"
                >
                  “{ex}”
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => (
          <div key={idx} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div
              className={`max-w-[92%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-line ${
                m.role === 'user'
                  ? 'bg-[#E8742F] text-zinc-950 font-medium'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-200'
              }`}
            >
              {m.role === 'assistant' ? renderBoldText(m.content) : m.content}
            </div>

            {m.proposal && (
              <div className="mt-2 w-full bg-zinc-900/90 border border-zinc-700/80 rounded-xl p-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-zinc-100">{m.proposal.project.name}</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-800 text-[#E8742F]">
                    {m.proposal.summary.familyCode} · {m.proposal.summary.floors}F
                  </span>
                </div>
                <div className="text-[11px] font-mono text-zinc-400">
                  {m.proposal.summary.widthMm} × {m.proposal.summary.depthMm} × {m.proposal.summary.heightMm} mm ·{' '}
                  {m.proposal.summary.layerCount} layers
                </div>
                <button
                  onClick={() => onApplyProject(m.proposal!.project)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-[#E8742F] hover:text-zinc-950 text-zinc-100 font-semibold text-[11px] transition"
                >
                  {autoApply ? <Check className="w-3.5 h-3.5" /> : <Wand2 className="w-3.5 h-3.5" />}
                  <span>{autoApply ? 'Applied to 3D Workbench (Re-apply)' : 'Apply to 3D Workbench'}</span>
                </button>
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 rounded-xl px-3 py-2 w-fit">
            Designing Vault configuration…
          </div>
        )}

        {/* Clickable Follow-Up Chips */}
        {!loading && latestProposal && latestProposal.quickReplies.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {latestProposal.quickReplies.map((qr, i) => (
              <button
                key={i}
                onClick={() => sendMessage(qr)}
                className="text-[11px] px-2.5 py-1 rounded-full bg-zinc-900 border border-[#E8742F]/50 hover:bg-[#E8742F] hover:text-zinc-950 text-zinc-200 transition"
              >
                {qr}
              </button>
            ))}
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendMessage(input);
        }}
        className="p-3 border-t border-zinc-800 bg-zinc-950 flex items-center gap-2"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask or refine (e.g. flat A4, dark stealth)…"
          className="flex-1 bg-zinc-900 border border-zinc-800 rounded-lg px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#E8742F]"
        />
        <button
          type="submit"
          disabled={!input.trim() || loading}
          className="p-2 rounded-lg bg-[#E8742F] hover:bg-[#f08342] text-zinc-950 disabled:opacity-40"
          title="Send"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
};
