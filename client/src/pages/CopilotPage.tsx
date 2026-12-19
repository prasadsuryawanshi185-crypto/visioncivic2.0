import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bot, Database, Send, Sparkles } from 'lucide-react';
import { CopilotResponse } from '../types';
import { askCopilot } from '../services/api';
import { useAuth } from '../context/AuthContext';

interface Message {
  role: 'user' | 'assistant';
  text: string;
  meta?: CopilotResponse;
}

const SUGGESTIONS = [
  'Which ward has the most unresolved complaints?',
  'Show the five most critical civic issues.',
  'Which locations have repeated pothole failures?',
  'What are the highest-risk areas during monsoon?',
  'Which contractor has the most pending repairs?',
  'How many complaints were resolved this month?',
  'Which maintenance activities should be prioritized?',
];

export const CopilotPage: React.FC = () => {
  const { user } = useAuth();
  const [messages, setMessages] = useState<Message[]>([
    {
      role: 'assistant',
      text: 'Hello! I am the CivicSense Municipal AI Copilot. Every answer I provide is queried directly from the live backend database—no fabricated ward rankings or statistics. Choose a question below or type your own.',
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;
    setMessages((prev) => [...prev, { role: 'user', text: trimmed }]);
    setInput('');
    setLoading(true);
    try {
      const res = await askCopilot(trimmed);
      setMessages((prev) => [...prev, { role: 'assistant', text: res.answer, meta: res }]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `Unable to query Copilot: ${(err as Error).message}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (user?.role !== 'AUTHORITY') {
    return (
      <div className="max-w-lg mx-auto py-16 text-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 space-y-4">
        <Bot className="h-10 w-10 text-blue-700 mx-auto" />
        <h1 className="text-xl font-bold">Municipal Authority Access Required</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          The AI Municipal Copilot queries internal ward, contractor, and work-order data and is protected by
          server-side RBAC.
        </p>
        <Link
          to="/login"
          className="inline-block px-5 py-2.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm"
        >
          Sign In as Authority Officer
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <Bot className="h-6 w-6 text-blue-700 dark:text-sky-400" /> AI Copilot for Municipal Officials
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Grounded directly in live database records. Uses Gemini when configured, or deterministic live-DB query engine
          in fallback mode.
        </p>
      </div>

      {/* Prompt Pills */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            disabled={loading}
            onClick={() => sendQuestion(s)}
            className="px-3 py-1.5 rounded-full text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-blue-500 transition-colors"
          >
            {s}
          </button>
        ))}
      </div>

      {/* Chat Area */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm flex flex-col h-[520px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((m, idx) => (
            <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                }`}
              >
                <div className="whitespace-pre-line">{m.text.replace(/\*\*/g, '')}</div>

                {m.meta && (
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                    {m.meta.structuredHighlights.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {m.meta.structuredHighlights.map((h, i) =>
                          h.link ? (
                            <Link
                              key={i}
                              to={h.link}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold hover:border-blue-500"
                            >
                              {h.label}: <span className="text-blue-700 dark:text-sky-400">{h.value}</span>
                            </Link>
                          ) : (
                            <span
                              key={i}
                              className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 text-[11px] font-semibold"
                            >
                              {h.label}: {h.value}
                            </span>
                          )
                        )}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="flex items-center gap-1">
                        <Sparkles className="h-3 w-3" /> {m.meta.provider}
                      </span>
                      <span className="flex items-center gap-1">
                        <Database className="h-3 w-3" /> Sources: {m.meta.dataSources.join(', ')}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ))}
          {loading && <div className="text-xs text-slate-500 italic">Querying live CivicSense database...</div>}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuestion(input);
          }}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex gap-2"
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about wards, critical issues, repeat failures, contractors, or monsoon risks..."
            className="flex-1 px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-transparent text-sm outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="px-4 py-2 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white font-semibold text-sm flex items-center gap-1.5"
          >
            <Send className="h-4 w-4" /> Ask
          </button>
        </form>
      </div>
    </div>
  );
};
