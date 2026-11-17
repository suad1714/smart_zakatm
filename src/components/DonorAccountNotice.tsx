import { ShieldAlert } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function DonorAccountNotice({ redirectPath = '/pay' }: { redirectPath?: string }) {
  const { language, navigate, logout } = useApp();

  const handleSwitchToDonor = async () => {
    await logout();
    navigate(`/login?redirect=${encodeURIComponent(redirectPath)}`);
  };

  return (
    <div className="max-w-xl mx-auto bg-white border border-[#E6E2D8] rounded-2xl p-6 sm:p-8 space-y-5">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-full bg-[#EAF0EC] border border-[#DCE5DE] flex items-center justify-center text-[#2F5241] shrink-0">
          <ShieldAlert className="w-5 h-5" aria-hidden="true" />
        </span>
        <div>
          <h1 className="text-xl font-bold text-[#1D2B24]">
            {language === 'bn' ? 'দাতার অ্যাকাউন্ট প্রয়োজন' : 'Donor account required'}
          </h1>
          <p className="text-sm text-[#5C6B62] mt-1 leading-relaxed">
            {language === 'bn'
              ? 'প্রশাসক (Admin) বা স্কলার অ্যাকাউন্ট থেকে দান, যাকাত পরিশোধ বা ব্যক্তিগত পরিকল্পনা সংরক্ষণ করা যায় না। অনুগ্রহ করে অ্যাডমিন প্যানেলে ফিরে যান অথবা একটি দাতা অ্যাকাউন্টে সাইন ইন করুন।'
              : 'Administrator and scholar accounts are restricted to platform verification and oversight and cannot donate, save personal Zakat plans, or manage Auto-Pay. Return to the Admin workspace or sign in with a donor account to give.'}
          </p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 pt-1">
        <button
          type="button"
          onClick={() => navigate('/admin')}
          className="flex-1 py-3 px-4 rounded-xl bg-[#2F5241] text-white text-sm font-semibold hover:bg-[#244032] transition-colors cursor-pointer"
        >
          {language === 'bn' ? 'অ্যাডমিন ওভারভিউতে যান' : 'Go to Admin overview'}
        </button>
        <button
          type="button"
          onClick={handleSwitchToDonor}
          className="flex-1 py-3 px-4 rounded-xl bg-white border border-[#D8D1C2] text-[#1D2B24] text-sm font-semibold hover:bg-[#FAF8F4] transition-colors cursor-pointer"
        >
          {language === 'bn' ? 'দাতা অ্যাকাউন্টে সাইন ইন করুন' : 'Switch to donor account'}
        </button>
      </div>
    </div>
  );
}
