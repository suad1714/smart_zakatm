import { GoogleGenAI } from '@google/genai';
import { serverConfig } from '../../config';
import { getDb } from '../../db/sqlite/client';
import { ApprovedKnowledgeItem, LanguageCode } from '../../../src/domain/types';

function redactSensitiveInput(text: string): string {
  // Data minimization guard (BR-25): redact email, phone, and long card/account numbers
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/(\+?\d[\d\s-]{7,}\d)/g, '[redacted-number]');
}

const TOPIC_KEYWORDS: Record<string, string[]> = {
  savings: [
    'saving',
    'savings',
    'cash',
    'bank',
    'deposit',
    'fdr',
    'investment',
    'inventory',
    'zakatable wealth',
    'সঞ্চয়',
    'নগদ',
    'ব্যাংক',
    'বিনিয়োগ',
    'যাকাতযোগ্য সম্পদ',
  ],
  gold: [
    'gold',
    'silver',
    'gram',
    'grams',
    'carat',
    'jewelry',
    'jewellery',
    'value gold',
    'bullion',
    'স্বর্ণ',
    'সোনা',
    'রূপা',
    'রুপা',
    'গ্রাম',
    'মূল্য',
  ],
  debts: [
    'debt',
    'debts',
    'deduct',
    'deducting',
    'liability',
    'liabilities',
    'loan',
    'loans',
    'installment',
    'owe',
    'ঋণ',
    'দায়',
    'বাদ',
    'পরিশোধযোগ্য',
  ],
  recipients: [
    'recipient',
    'recipients',
    'receive',
    'eligible',
    'eligibility',
    'who can',
    'poor',
    'needy',
    'fuqara',
    'masakin',
    'sadaqah',
    'গ্রহীতা',
    'যোগ্য',
    'কারা',
    'পাওয়ার',
    'দরিদ্র',
    'মিসকিন',
  ],
  nisab: [
    'nisab',
    'hawl',
    'lunar',
    'threshold',
    '87.48',
    '612.36',
    'নিসাব',
    'হাওল',
    'চন্দ্রবছর',
    'সীমা',
  ],
  platform: [
    'how to use',
    'smart zakat',
    'calculator',
    'receipt',
    'pdf',
    'auto-pay',
    'autopay',
    'ramadan planner',
    'প্ল্যাটফর্ম',
    'ব্যবহার',
    'নির্দেশিকা',
    'ক্যালকুলেটর',
    'রসিদ',
  ],
};

function matchFixedTopic(query: string): string | null {
  const normalized = query
    .toLowerCase()
    .replace(/[?!.,।]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    normalized === 'what counts as savings' ||
    normalized === 'what counts as zakatable wealth' ||
    normalized.includes('নগদ অর্থ ও সঞ্চয়ে')
  ) {
    return 'savings';
  }
  if (
    normalized === 'how do i value gold' ||
    normalized === 'how to value gold & silver' ||
    normalized === 'how to value gold and silver' ||
    normalized.includes('স্বর্ণ ও রূপার মূল্য')
  ) {
    return 'gold';
  }
  if (
    normalized === 'can i deduct debts' ||
    normalized === 'deducting debts & liabilities' ||
    normalized === 'deducting debts and liabilities' ||
    normalized.includes('ঋণ বাদ দিতে পারি') ||
    normalized.includes('স্বল্পমেয়াদি ঋণ ও দায় বাদ')
  ) {
    return 'debts';
  }
  if (
    normalized === 'who can receive zakat' ||
    normalized.includes('যাকাত পাওয়ার যোগ্য কারা')
  ) {
    return 'recipients';
  }
  if (
    normalized === 'nisab threshold & lunar year (hawl)' ||
    normalized === 'nisab threshold and lunar year' ||
    normalized.includes('নিসাব সীমা ও পূর্ণ চন্দ্রবছর')
  ) {
    return 'nisab';
  }
  if (
    normalized === 'how to use smart zakat' ||
    normalized.includes('স্মার্ট যাকাত ব্যবহার নির্দেশিকা')
  ) {
    return 'platform';
  }
  return null;
}

export function retrieveApprovedKnowledge(
  query: string,
  lang: LanguageCode,
): ApprovedKnowledgeItem[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM approved_knowledge_items
       WHERE scholar_approval_status = 'approved' AND language = ?`,
    )
    .all(lang) as Record<string, unknown>[];

  const allItems: ApprovedKnowledgeItem[] = rows.map((r) => ({
    id: Number(r.id),
    topic: String(r.topic),
    language: String(r.language) as LanguageCode,
    title: String(r.title),
    content: String(r.content),
    source: String(r.source),
    scholarApprovalStatus: 'approved',
    version: String(r.version),
  }));

  const exactTopic = matchFixedTopic(query);
  if (exactTopic) {
    const exactItem = allItems.find((i) => i.topic === exactTopic);
    if (exactItem) {
      return [exactItem];
    }
  }

  const lower = query.toLowerCase();
  const queryWords = lower
    .replace(/[?!.,।]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2);

  const scored = allItems.map((item) => {
    let score = 0;
    if (lower.includes(item.topic)) score += 6;
    if (lower.includes(item.title.toLowerCase())) score += 12;

    const keywords = TOPIC_KEYWORDS[item.topic] ?? [];
    for (const kw of keywords) {
      if (lower.includes(kw)) {
        score += kw.includes(' ') ? 8 : 5;
      }
    }

    const titleLower = item.title.toLowerCase();
    const contentLower = item.content.toLowerCase();
    for (const word of queryWords) {
      if (titleLower.includes(word)) score += 2;
      if (contentLower.includes(word)) score += 1;
    }

    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const matched = scored.filter((s) => s.score > 0);
  if (matched.length > 0) {
    return matched.slice(0, 2).map((s) => s.item);
  }
  return scored.slice(0, 2).map((s) => s.item);
}

function shouldEscalateToScholar(question: string): boolean {
  const lower = question.toLowerCase();
  const complexKeywords = [
    'fatwa',
    'divorce',
    'inheritance',
    'mortgage',
    'crypto',
    'stock options',
    'disputed',
    'madhab',
    'hanafi',
    'shafi',
    'ফতোয়া',
    'বিবাদ',
    'মাজহাব',
    'শেয়ার',
  ];
  return complexKeywords.some((k) => lower.includes(k));
}

function formatApprovedKnowledgeReply(
  lang: LanguageCode,
  primary: ApprovedKnowledgeItem,
  calculatorSummary?: { netWealth: number; zakatDue: number } | null,
): string {
  if (lang === 'bn') {
    const calcLine = calculatorSummary
      ? `\n\nআপনার সাম্প্রতিক ক্যালকুলেটর হিসাব অনুযায়ী নিট সম্পদ BDT ${calculatorSummary.netWealth.toLocaleString('en-IN')} এবং আনুমানিক যাকাত BDT ${calculatorSummary.zakatDue.toLocaleString('en-IN')}।`
      : '';
    return `${primary.title}\n${primary.content}${calcLine}\n\nদ্রষ্টব্য: এটি সাধারণ শিক্ষামূলক তথ্য; ব্যক্তিগত বা জটিল মাসআলার জন্য অনুগ্রহ করে যোগ্য আলেমের পরামর্শ নিন।`;
  }

  const calcLine = calculatorSummary
    ? `\n\nBased on your latest saved calculation, your net wealth is BDT ${calculatorSummary.netWealth.toLocaleString('en-IN')} with an estimated Zakat due of BDT ${calculatorSummary.zakatDue.toLocaleString('en-IN')}.`
    : '';
  return `${primary.title}\n${primary.content}${calcLine}\n\nNote: This is general educational guidance from Smart Zakat's scholar-approved knowledge base. Consult a qualified scholar for personal rulings.`;
}

export async function askZakatAssistant(params: {
  question: string;
  language: LanguageCode;
  calculatorSummary?: { netWealth: number; zakatDue: number } | null;
}): Promise<{
  answer: string;
  citations: { title: string; source: string }[];
  escalateToScholar: boolean;
  usedFallback: boolean;
}> {
  const sanitizedQuestion = redactSensitiveInput(params.question.trim()).slice(0, 800);
  const knowledge = retrieveApprovedKnowledge(sanitizedQuestion, params.language);
  const citations = knowledge.map((k) => ({ title: k.title, source: k.source }));
  const escalate = shouldEscalateToScholar(sanitizedQuestion);

  // Return deterministic, scholar-approved guidance immediately for fixed quick questions and guide topics
  const fixedTopic = matchFixedTopic(sanitizedQuestion);
  if (fixedTopic && knowledge[0] && !escalate) {
    return {
      answer: formatApprovedKnowledgeReply(
        params.language,
        knowledge[0],
        params.calculatorSummary,
      ),
      citations: [{ title: knowledge[0].title, source: knowledge[0].source }],
      escalateToScholar: false,
      usedFallback: false,
    };
  }

  const knowledgeContext = knowledge
    .map((k) => `[${k.title} — ${k.source}]\n${k.content}`)
    .join('\n\n');

  const hasValidApiKey =
    Boolean(serverConfig.geminiApiKey) &&
    serverConfig.geminiApiKey !== 'MY_GEMINI_API_KEY' &&
    serverConfig.geminiApiKey.length > 10;

  if (!hasValidApiKey) {
    return buildFallbackAnswer(params.language, knowledge, escalate, params.calculatorSummary);
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: serverConfig.geminiApiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction =
      params.language === 'bn'
        ? `আপনি স্মার্ট যাকাত-এর তথ্যমূলক সহায়ক। কেবল সাধারণ শিক্ষামূলক এবং প্ল্যাটফর্ম ব্যবহারের নির্দেশনা দিন। আপনি কোনো ফতোয়া বা চূড়ান্ত ধর্মীয় রায় দেবেন না। জটিল বা ব্যক্তিগত প্রশ্নে যোগ্য আলেম বা স্কলার বোর্ডের পরামর্শ নিতে বলুন। উত্তর সংক্ষিপ্ত ও স্পষ্ট রাখুন (সর্বোচ্চ ১২০ শব্দ)। প্রদত্ত অনুমোদিত তথ্য থেকে উত্তর দিন।`
        : `You are the informational Smart Zakat Assistant. Provide concise, plain-language educational guidance on Zakat concepts and how to use Smart Zakat (calculator, distribute & pay, proof of payment, Ramadan Planner). Never issue an authoritative fatwa, never fabricate scholar approvals, and advise consulting a qualified scholar for personal, complex, or disputed rulings. Keep answers concise (<= 130 words) and grounded in the approved knowledge items below.`;

    const calcHint = params.calculatorSummary
      ? `\nNon-personal calculation context shared by user: Net wealth BDT ${params.calculatorSummary.netWealth}, Estimated Zakat BDT ${params.calculatorSummary.zakatDue}.`
      : '';

    const prompt = `Approved Knowledge Context:\n${knowledgeContext}${calcHint}\n\nUser Question: ${sanitizedQuestion}`;

    let timeoutId: NodeJS.Timeout | undefined;
    const response = await Promise.race([
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
        },
      }),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => reject(new Error('AI request timed out')), 12_000);
      }),
    ]).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
    });

    const text = response.text?.trim();
    if (!text) {
      return buildFallbackAnswer(params.language, knowledge, escalate, params.calculatorSummary);
    }

    return {
      answer: text,
      citations,
      escalateToScholar: escalate,
      usedFallback: false,
    };
  } catch {
    return buildFallbackAnswer(params.language, knowledge, escalate, params.calculatorSummary);
  }
}

function buildFallbackAnswer(
  lang: LanguageCode,
  knowledge: ApprovedKnowledgeItem[],
  escalate: boolean,
  calculatorSummary?: { netWealth: number; zakatDue: number } | null,
): {
  answer: string;
  citations: { title: string; source: string }[];
  escalateToScholar: boolean;
  usedFallback: boolean;
} {
  const top = knowledge[0];
  const citations = knowledge.map((k) => ({ title: k.title, source: k.source }));
  if (top) {
    return {
      answer: formatApprovedKnowledgeReply(lang, top, calculatorSummary),
      citations,
      escalateToScholar: escalate,
      usedFallback: true,
    };
  }

  if (lang === 'bn') {
    return {
      answer:
        'যাকাত সাধারণত পূর্ণ এক চন্দ্রবছর নিসাব পরিমাণ সম্পদ থাকলে নিট সম্পদের ২.৫% হারে প্রদেয় হয়। ব্যক্তিগত বিষয়ে যোগ্য আলেমের পরামর্শ নিন।',
      citations,
      escalateToScholar: escalate,
      usedFallback: true,
    };
  }

  return {
    answer:
      'Zakat is generally 2.5% of net zakatable wealth held above Nisab for a full lunar year. Please consult a qualified scholar for personal rulings.',
    citations,
    escalateToScholar: escalate,
    usedFallback: true,
  };
}
