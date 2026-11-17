import React, { useState } from 'react';
import { Menu, Scale, X } from 'lucide-react';
import { useApp } from '../context/AppContext';

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, language, setLanguage, t, currentPath, navigate, logout } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const isAdminOrScholar = Boolean(user && (user.role === 'admin' || user.role === 'scholar'));

  const navItems: { label: string; path: string }[] = isAdminOrScholar
    ? [
        { label: t.nav.home, path: '/' },
        { label: t.nav.calculate, path: '/calculator' },
        { label: t.nav.cases, path: '/cases' },
        { label: t.nav.assistant, path: '/assistant' },
        { label: t.nav.admin, path: '/admin' },
      ]
    : [
        { label: t.nav.home, path: '/' },
        { label: t.nav.calculate, path: '/calculator' },
        { label: t.nav.give, path: '/donate' },
        { label: t.nav.cases, path: '/cases' },
        { label: t.nav.history, path: '/history' },
        { label: t.nav.ramadan, path: '/planner/ramadan' },
        { label: t.nav.assistant, path: '/assistant' },
      ];

  const isActive = (path: string) => {
    if (path === '/') return currentPath === '/';
    return currentPath === path || currentPath.startsWith(path + '/');
  };

  const handleNav = (path: string) => {
    setMobileMenuOpen(false);
    navigate(path);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F5F0] text-[#1D2B24]">
      <header className="sticky top-0 z-40 bg-[#FAF8F4]/95 backdrop-blur-md border-b border-[#E6E2D8]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4 lg:gap-8">
          {/* Zone 1: Clean single-line brand wordmark */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/');
            }}
            className="flex items-center gap-2.5 text-lg font-bold tracking-tight text-[#1D2B24] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] rounded-md"
          >
            <span
              className="w-8 h-8 rounded-lg bg-[#2F5241] text-[#FAF8F4] flex items-center justify-center shrink-0 shadow-xs"
              aria-hidden="true"
            >
              <Scale className="w-4 h-4" />
            </span>
            <span>{t.brand}</span>
          </a>

          {/* Zone 2: Clean single-line navigation links */}
          <nav
            aria-label="Main navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = isActive(item.path);
              return (
                <a
                  key={item.path}
                  href={item.path}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav(item.path);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                    active
                      ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                      : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          {/* Zone 3: Language Switch + Primary Action */}
          <div className="flex items-center gap-3 shrink-0">
            <div
              role="group"
              aria-label="Language selector"
              className="inline-flex items-center border border-[#DDD8CC] rounded-lg bg-white p-0.5 text-xs font-semibold"
            >
              <button
                type="button"
                onClick={() => setLanguage('en')}
                aria-pressed={language === 'en'}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  language === 'en'
                    ? 'bg-[#2F5241] text-white'
                    : 'text-[#55645C] hover:text-[#1D2B24]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLanguage('bn')}
                aria-pressed={language === 'bn'}
                className={`px-2.5 py-1.5 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  language === 'bn'
                    ? 'bg-[#2F5241] text-white'
                    : 'text-[#55645C] hover:text-[#1D2B24]'
                }`}
              >
                BN
              </button>
            </div>

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleNav(isAdminOrScholar ? '/admin' : '/dashboard')}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-[#2F5241] text-white hover:bg-[#244032] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAdminOrScholar ? t.nav.admin : t.nav.dashboard}
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="px-3 py-2 text-sm font-medium rounded-xl border border-[#DDD8CC] bg-white text-[#1D2B24] hover:bg-[#F1EEE6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {t.nav.signOut}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => handleNav('/login')}
                className="hidden sm:inline-flex px-5 py-2 text-sm font-semibold rounded-xl bg-[#2F5241] text-white hover:bg-[#244032] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.nav.signIn}
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="lg:hidden p-2 rounded-lg border border-[#DDD8CC] bg-white text-[#1D2B24] min-w-[44px] min-h-[44px] flex items-center justify-center cursor-pointer"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {/* Mobile navigation drawer */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#E6E2D8] bg-[#FAF8F4] px-4 py-4 space-y-2">
            {navItems.map((item) => {
              const active = isActive(item.path);
              return (
                <a
                  key={item.path}
                  href={item.path}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav(item.path);
                  }}
                  className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                    active ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold' : 'text-[#55645C]'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
            <div className="pt-2 border-t border-[#E6E2D8] flex flex-col gap-2">
              {user ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleNav(isAdminOrScholar ? '/admin' : '/dashboard')}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#2F5241] text-white text-sm font-semibold text-center cursor-pointer"
                  >
                    {isAdminOrScholar ? t.nav.admin : t.nav.dashboard}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      logout();
                    }}
                    className="w-full py-2.5 px-4 rounded-xl border border-[#DDD8CC] bg-white text-[#1D2B24] text-sm font-medium text-center cursor-pointer"
                  >
                    {t.nav.signOut}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => handleNav('/login')}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2F5241] text-white text-sm font-semibold text-center cursor-pointer"
                >
                  {t.nav.signIn}
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {children}
      </main>

      <footer className="border-t border-[#E6E2D8] bg-[#FAF8F4] mt-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-12 gap-8 text-xs text-[#5C6B62]">
          <div className="md:col-span-5 space-y-2.5">
            <div className="flex items-center gap-2 text-[#1D2B24]">
              <span
                className="w-6 h-6 rounded-md bg-[#2F5241] text-[#FAF8F4] flex items-center justify-center shrink-0"
                aria-hidden="true"
              >
                <Scale className="w-3.5 h-3.5" />
              </span>
              <span className="font-bold text-sm tracking-tight">{t.brand}</span>
            </div>
            <p className="leading-relaxed max-w-md">
              {language === 'bn'
                ? 'স্বচ্ছ যাকাত বণ্টন ও হাসপাতাল-যাচাইকৃত রোগী সহায়তা। পেমেন্ট ও SMS গেটওয়ে বর্তমানে স্যান্ডবক্স মোডে চলছে।'
                : 'Transparent Zakat distribution and hospital-verified patient support. Payments and OTP run in sandbox simulation mode.'}
            </p>
          </div>

          <div className="md:col-span-4 space-y-2.5">
            <p className="font-semibold text-[#1D2B24]">
              {language === 'bn' ? 'প্ল্যাটফর্ম' : 'Platform'}
            </p>
            <ul className="grid grid-cols-2 gap-y-2 gap-x-4">
              <li>
                <a
                  href="/calculator"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/calculator');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.calculate}
                </a>
              </li>
              <li>
                <a
                  href="/donate"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/donate');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.give}
                </a>
              </li>
              <li>
                <a
                  href="/cases"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/cases');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.cases}
                </a>
              </li>
              <li>
                <a
                  href="/planner/ramadan"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/planner/ramadan');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.ramadan}
                </a>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3 space-y-2.5">
            <p className="font-semibold text-[#1D2B24]">
              {language === 'bn' ? 'নির্দেশনা ও গোপনীয়তা' : 'Guidance & Privacy'}
            </p>
            <ul className="space-y-2">
              <li>
                <a
                  href="/assistant"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/assistant');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.assistant}
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => setHelpOpen(true)}
                  className="hover:text-[#1D2B24] transition-colors cursor-pointer text-left"
                >
                  {language === 'bn' ? 'সহায়তা ও নিসাব তথ্য' : 'FAQ & Nisab Guide'}
                </button>
              </li>
            </ul>
          </div>
        </div>
      </footer>

      {helpOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="faq-modal-title"
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-[#E6E2D8] rounded-2xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 id="faq-modal-title" className="text-lg font-bold text-[#1D2B24]">
                {language === 'bn' ? 'যাকাত ও নিসাব নির্দেশিকা' : 'Zakat, Nisab & Privacy Guide'}
              </h2>
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                aria-label="Close help dialog"
                className="p-2 rounded-lg hover:bg-[#F7F5F0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-sm text-[#43524A] space-y-3 leading-relaxed">
              <p>
                {language === 'bn'
                  ? 'নিসাব হলো ন্যূনতম সম্পদ সীমা (৮৭.৪৮ গ্রাম স্বর্ণ বা ৬১২.৩৬ গ্রাম রূপা)। পূর্ণ এক চন্দ্রবছর (হাওল) নিসাবের উপরে সম্পদ থাকলে ২.৫% যাকাত প্রযোজ্য হয়।'
                  : 'Nisab is the minimum wealth threshold (87.48g gold or 612.36g silver). Zakat of 2.5% applies when net eligible wealth remains above Nisab for one full lunar year (Hawl).'}
              </p>
              <p>
                {language === 'bn'
                  ? 'সাধারণ দান (সদকা) এবং যাকাত সর্বদা আলাদা রাখা হয়। রোগীর নাম ও ব্যক্তিগত তথ্য রসিদে গোপন রাখা হয়।'
                  : 'General donations (Sadaqah) are kept strictly separate from Zakat. Patient names and medical records remain anonymised across all donor screens and receipts.'}
              </p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setHelpOpen(false)}
                className="px-4 py-2 rounded-xl bg-[#2F5241] text-white text-sm font-semibold cursor-pointer"
              >
                {t.common.close}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
