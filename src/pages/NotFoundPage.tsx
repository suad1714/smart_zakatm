import { ArrowLeft, Calculator, Droplets, ShieldCheck, Users } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function NotFoundPage() {
  const { language, navigate, currentPath } = useApp();

  return (
    <div className="max-w-2xl mx-auto py-12 text-center space-y-6">
      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg bg-[#EAF0EC] text-[#2F5241] text-xs font-bold font-mono">
        HTTP 404
      </div>
      <div className="space-y-2">
        <h1 className="text-3xl sm:text-4xl font-bold text-[#1D2B24]">
          {language === 'bn' ? 'পৃষ্ঠাটি খুঁজে পাওয়া যায়নি' : 'Page Not Found'}
        </h1>
        <p className="text-sm text-[#5C6B62]">
          {language === 'bn'
            ? `আপনি যে ঠিকানায় (${currentPath}) প্রবেশ করার চেষ্টা করেছেন তা মানবসেতুতে পাওয়া যায়নি।`
            : `The path "${currentPath}" does not match an active Manobshetu route.`}
        </p>
      </div>

      <div className="flex justify-center">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>{language === 'bn' ? 'হোমপেজে ফিরে যান' : 'Return to Home'}</span>
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 text-left">
        {[
          {
            path: '/calculator',
            icon: Calculator,
            title: language === 'bn' ? 'যাকাত ক্যালকুলেটর' : 'Zakat Calculator',
            desc: language === 'bn' ? 'স্বর্ণ ও রূপার নিসাব হিসাব' : 'Calculate Nisab & 2.5% Zakat',
          },
          {
            path: '/transparency',
            icon: ShieldCheck,
            title: language === 'bn' ? 'স্বচ্ছতা খতিয়ান' : 'Transparency Ledger',
            desc: language === 'bn' ? 'যাচাইকৃত বণ্টন ও রসিদ দেখুন' : 'Live verified funds & receipts',
          },
          {
            path: '/volunteers',
            icon: Users,
            title: language === 'bn' ? 'স্বেচ্ছাসেবক কার্যক্রম' : 'Volunteer Network',
            desc: language === 'bn' ? 'মাঠপর্যায়ের ত্রাণ ও সেবায় যোগ দিন' : 'Join community relief missions',
          },
          {
            path: '/blood',
            icon: Droplets,
            title: language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donation Network',
            desc: language === 'bn' ? 'সম্মতি-সুরক্ষিত রক্তদাতা খুঁজুন' : 'Consent-safe blood donor directory',
          },
        ].map((card) => (
          <button
            key={card.path}
            type="button"
            onClick={() => navigate(card.path)}
            className="bg-white border border-[#E6E2D8] hover:border-[#2F5241]/50 rounded-2xl p-4 flex items-start gap-3 transition-colors cursor-pointer"
          >
            <div className="w-9 h-9 rounded-xl bg-[#EAF0EC] text-[#2F5241] flex items-center justify-center shrink-0">
              <card.icon className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-semibold text-[#1D2B24]">{card.title}</p>
              <p className="text-xs text-[#5C6B62] mt-0.5">{card.desc}</p>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
