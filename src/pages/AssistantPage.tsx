import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronRight, RefreshCw, Send, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { apiRequest, ApiError } from '../services/api';
import { AIMessage, ApprovedKnowledgeItem } from '../domain/types';
import { formatBdt } from '../i18n/formatters';

export function AssistantPage() {
  const { language, t, latestCalc, navigate } = useApp();
  const [messages, setMessages] = useState<AIMessage[]>([]);
  const [knowledge, setKnowledge] = useState<ApprovedKnowledgeItem[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    apiRequest<{ messages: AIMessage[] }>('/api/v1/assistant/conversations/latest')
      .then((res) => setMessages(res.messages))
      .catch(() => setMessages([]));

    apiRequest<{ items: ApprovedKnowledgeItem[] }>(
      `/api/v1/assistant/knowledge?language=${language}`,
    )
      .then((res) => setKnowledge(res.items))
      .catch(() => setKnowledge([]));
  }, [language]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, loading]);

  const quickQuestions: Array<{ category: string; question: string }> =
    language === 'bn'
      ? [
          { category: 'নগদ ও সঞ্চয়', question: 'নগদ অর্থ ও সঞ্চয়ে কী কী অন্তর্ভুক্ত?' },
          { category: 'স্বর্ণ ও রূপা', question: 'স্বর্ণ ও রূপার মূল্য কীভাবে হিসাব করব?' },
          { category: 'ঋণ ও দায়', question: 'আমি কি ঋণ বাদ দিতে পারি?' },
          { category: 'যোগ্যতা', question: 'যাকাত পাওয়ার যোগ্য কারা?' },
        ]
      : [
          { category: 'Savings', question: 'What counts as savings?' },
          { category: 'Gold & Silver', question: 'How do I value gold?' },
          { category: 'Debts', question: 'Can I deduct debts?' },
          { category: 'Eligibility', question: 'Who can receive Zakat?' },
        ];

  const handleSend = async (questionText: string) => {
    const clean = questionText.trim();
    if (!clean || loading) return;

    setError(null);
    setLoading(true);
    setInput('');

    // Optimistic user bubble
    const tempId = Date.now();
    const optimisticUser: AIMessage = {
      id: tempId,
      conversationId: 0,
      role: 'user',
      messageText: clean,
      safetyFlag: null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      const res = await apiRequest<{
        userMessage: AIMessage;
        assistantMessage: AIMessage;
        usedFallback: boolean;
      }>('/api/v1/assistant/ask', {
        method: 'POST',
        body: JSON.stringify({
          question: clean,
          language,
          calculatorSummary: latestCalc
            ? { netWealth: latestCalc.netWealth, zakatDue: latestCalc.zakatDue }
            : null,
        }),
      });
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== tempId),
        res.userMessage,
        res.assistantMessage,
      ]);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t.assistant.errorFallback);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSend(input);
  };

  const handleClear = async () => {
    try {
      await apiRequest('/api/v1/assistant/conversations/clear', { method: 'POST' });
      setMessages([]);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to reset conversation right now.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-[#1D2B24]">
            {t.assistant.title}
          </h1>
          <p className="text-sm text-[#5C6B62] mt-1">{t.assistant.subtitle}</p>
        </div>
        <p className="text-xs text-[#55645C]">
          {language === 'bn'
            ? 'আলেম-অনুমোদিত সাধারণ নির্দেশনা'
            : 'Grounded in scholar-approved guidance'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Quick Questions & Privacy */}
        <div className="lg:col-span-3 space-y-5">
          <div className="surface-card rounded-2xl overflow-hidden">
            <div className="bg-[#EAF0EC] border-b border-[#DCE5DE] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#1D2B24]">
                {t.assistant.quickQuestions}
              </h2>
            </div>
            <div className="divide-y divide-[#EFECE4]">
              {quickQuestions.map((item) => (
                <button
                  key={item.question}
                  type="button"
                  disabled={loading}
                  onClick={() => handleSend(item.question)}
                  className="group w-full text-left px-5 py-3.5 hover:bg-[#FAF8F4] transition-colors flex items-center justify-between gap-3 cursor-pointer disabled:opacity-60"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] font-semibold text-[#2F5241]">{item.category}</p>
                    <p className="text-xs font-medium text-[#1D2B24] mt-0.5 leading-snug">
                      {item.question}
                    </p>
                  </div>
                  <ChevronRight
                    className="w-4 h-4 text-[#7D8C83] group-hover:text-[#2F5241] transition-colors shrink-0"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>

          <div className="bg-[#2F5241] text-white rounded-2xl p-5 space-y-2 shadow-xs">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold">{t.assistant.privacyTitle}</h2>
            </div>
            <p className="text-xs text-white/85 leading-relaxed">{t.assistant.privacyDesc}</p>
          </div>
        </div>

        {/* Center Conversation */}
        <div className="lg:col-span-6 surface-card rounded-2xl p-5 sm:p-6 flex flex-col min-h-[540px] space-y-4">
          <div className="flex items-center justify-between border-b border-[#EFECE4] pb-3.5 gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#1D2B24]">
                {t.assistant.conversationTitle}
              </h2>
              <p className="text-[11px] text-[#5C6B62] mt-0.5">{t.assistant.disclaimer}</p>
            </div>
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EAF0EC] text-[#1D2B24] text-xs font-semibold hover:bg-[#DCE5DE] shrink-0 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.assistant.clear}</span>
            </button>
          </div>

          <div className="flex-1 space-y-3.5 overflow-y-auto max-h-[440px] pr-1">
            {messages.length === 0 && (
              <div className="bg-[#FAF8F4] border border-[#E6E2D8] rounded-xl p-5 text-xs text-[#43524A] space-y-2">
                <p className="text-sm font-semibold text-[#1D2B24]">
                  {language === 'bn'
                    ? 'যাকাত ও মানবসেতু বিষয়ে প্রশ্ন করুন'
                    : 'Ask a general question about Zakat or মানবসেতু'}
                </p>
                <p className="leading-relaxed">
                  {language === 'bn'
                    ? 'বাঁ পাশের দ্রুত প্রশ্নগুলোর যেকোনো একটি নির্বাচন করুন অথবা নিচে আপনার প্রশ্ন লিখুন।'
                    : 'Select any Quick question on the left for instant scholar-approved guidance, or type your own question below.'}
                </p>
                <p className="text-[#5C6B62]">{t.assistant.disclaimer}</p>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`rounded-2xl text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-[#2F5241] text-white px-4 py-3 max-w-[85%] rounded-tr-sm'
                      : 'bg-[#FAF8F4] border border-[#E6E2D8] text-[#1D2B24] px-5 py-4 max-w-[94%] rounded-tl-sm space-y-2.5'
                  }`}
                >
                  {m.role === 'assistant' && (
                    <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#2F5241]">
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {language === 'bn' ? 'মানবসেতু সহায়ক' : 'মানবসেতু Guide'}
                      </span>
                    </div>
                  )}
                  <p className="whitespace-pre-line">{m.messageText}</p>
                  {m.role === 'assistant' && m.citations && m.citations.length > 0 && (
                    <p className="text-[11px] text-[#5C6B62] pt-2 border-t border-[#E6E2D8]">
                      {language === 'bn' ? 'তথ্যসূত্র: ' : 'Source: '}
                      {m.citations.map((c) => c.title).join(' · ')}
                    </p>
                  )}
                  {m.role === 'assistant' && m.escalateToScholar && (
                    <p className="text-[11px] font-semibold text-[#8C6429] bg-[#FDF6EA] border border-[#E9D4AA] rounded-lg px-3 py-2">
                      {language === 'bn'
                        ? 'পরামর্শ: এই ব্যক্তিগত বা জটিল মাসআলার জন্য অনুগ্রহ করে যোগ্য আলেমের পরামর্শ নিন।'
                        : 'Recommended: Consult a qualified scholar for this personal or complex ruling.'}
                    </p>
                  )}
                </div>
              </div>
            ))}

            {loading && (
              <div className="p-3.5 rounded-xl bg-[#FAF8F4] border border-[#E6E2D8] text-xs text-[#5C6B62] max-w-[75%]">
                {t.assistant.loading}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900"
              >
                {error}
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={handleSubmit}
            className="pt-3 border-t border-[#EFECE4] flex items-center gap-2.5"
          >
            <label htmlFor="assistant-input" className="sr-only">
              {t.assistant.placeholder}
            </label>
            <input
              id="assistant-input"
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={t.assistant.placeholder}
              className="flex-1 px-4 py-3 rounded-xl border border-[#D4CEC0] bg-[#FAF8F4] text-sm focus:outline-none focus:ring-2 focus:ring-[#2F5241] focus:border-[#2F5241]"
            />
            <button
              type="submit"
              disabled={loading || input.trim().length < 2}
              className="inline-flex items-center gap-1.5 px-5 py-3 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] disabled:opacity-50 cursor-pointer shrink-0 transition-colors"
            >
              <Send className="w-4 h-4" aria-hidden="true" />
              <span>{t.assistant.send}</span>
            </button>
          </form>
        </div>

        {/* Right Context & Approved Topics */}
        <div className="lg:col-span-3 space-y-5">
          <div className="surface-card rounded-2xl p-5 space-y-2">
            <p className="text-xs font-medium text-[#5C6B62]">{t.assistant.calcResult}</p>
            <p className="text-2xl font-bold text-[#1D2B24] tabular-nums">
              {latestCalc ? formatBdt(latestCalc.zakatDue, language) : '—'}
            </p>
            <button
              type="button"
              onClick={() => navigate('/calculator')}
              className="text-xs font-semibold text-[#2F5241] hover:underline pt-1 cursor-pointer inline-flex items-center gap-1"
            >
              <span>{t.nav.calculate}</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="surface-card rounded-2xl overflow-hidden">
            <div className="bg-[#EAF0EC] border-b border-[#DCE5DE] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#1D2B24]">{t.assistant.relatedTopics}</h2>
            </div>
            <div className="divide-y divide-[#EFECE4]">
              {knowledge.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  disabled={loading}
                  onClick={() => handleSend(k.title)}
                  className="group w-full text-left px-5 py-3 hover:bg-[#FAF8F4] transition-colors flex items-center justify-between gap-2 text-xs font-medium text-[#1D2B24] cursor-pointer disabled:opacity-60"
                >
                  <span>{k.title}</span>
                  <ChevronRight
                    className="w-3.5 h-3.5 text-[#7D8C83] group-hover:text-[#2F5241] shrink-0"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>

          <p className="text-[11px] text-[#55645C] px-1 leading-relaxed">
            {t.assistant.disclaimer}
          </p>
        </div>
      </div>
    </div>
  );
}
