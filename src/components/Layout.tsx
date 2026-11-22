import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Menu, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { NotificationBell } from './NotificationBell';
import { ManobshetuLogo } from './ManobshetuLogo';

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, language, setLanguage, t, currentPath, navigate, logout } = useApp();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [zakatMenuOpen, setZakatMenuOpen] = useState(false);
  const [mobileZakatOpen, setMobileZakatOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const zakatMenuRef = useRef<HTMLDivElement>(null);

  const caps = user?.capabilities ?? [];
  const isAdminOrCoordinator = Boolean(
    user &&
      (user.role === 'admin' ||
        user.role === 'scholar' ||
        user.role === 'volunteer_coordinator' ||
        user.role === 'blood_coordinator' ||
        caps.includes('super_admin') ||
        caps.includes('volunteer_coordinator') ||
        caps.includes('blood_coordinator')),
  );

  const zakatSubItems: { label: string; desc: string; path: string }[] = isAdminOrCoordinator
    ? [
        {
          label: t.nav.calculate,
          desc: language === 'bn' ? 'স্বর্ণ ও রূপার নিসাব হিসাব' : 'Nisab & wealth calculator',
          path: '/calculator',
        },
        {
          label: t.nav.cases,
          desc: language === 'bn' ? 'হাসপাতাল-যাচাইকৃত রোগী সহায়তা' : 'Hospital-verified patient bills',
          path: '/cases',
        },
        {
          label: language === 'bn' ? 'স্বচ্ছতা খতিয়ান' : 'Transparency Ledger',
          desc: language === 'bn' ? 'সরাসরি যাচাইকৃত বণ্টন ও প্রভাব' : 'Live verified funds & impact',
          path: '/transparency',
        },
        {
          label: language === 'bn' ? 'রেকর্ড যাচাই' : 'Verify Record',
          desc: language === 'bn' ? 'রসিদ, সনদ ও রক্তের অনুরোধ যাচাই' : 'Verify receipts, IDs & certificates',
          path: '/verify',
        },
        {
          label: t.nav.assistant,
          desc: language === 'bn' ? 'যাকাত বিষয়ক সাধারণ নির্দেশনা' : 'AI Zakat guidance & Q&A',
          path: '/assistant',
        },
      ]
    : [
        {
          label: t.nav.calculate,
          desc: language === 'bn' ? 'স্বর্ণ ও রূপার নিসাব হিসাব' : 'Nisab & wealth calculator',
          path: '/calculator',
        },
        {
          label: t.nav.give,
          desc: language === 'bn' ? 'যাকাত ও সাধারণ দান প্রদান' : 'Donate to verified campaigns',
          path: '/donate',
        },
        {
          label: t.nav.cases,
          desc: language === 'bn' ? 'হাসপাতাল-যাচাইকৃত রোগী সহায়তা' : 'Hospital-verified patient bills',
          path: '/cases',
        },
        {
          label: t.nav.ramadan,
          desc: language === 'bn' ? 'রমজান যাকাত লক্ষ্য পরিকল্পনা' : 'Ramadan Zakat goal planner',
          path: '/planner/ramadan',
        },
        {
          label: t.nav.history,
          desc: language === 'bn' ? 'রসিদ, বিবরণী ও অটো-পে' : 'Receipts, statements & Auto-Pay',
          path: '/history',
        },
        {
          label: language === 'bn' ? 'স্বচ্ছতা খতিয়ান' : 'Transparency Ledger',
          desc: language === 'bn' ? 'সরাসরি যাচাইকৃত বণ্টন ও প্রভাব' : 'Live verified funds & impact',
          path: '/transparency',
        },
        {
          label: language === 'bn' ? 'রেকর্ড যাচাই' : 'Verify Record',
          desc: language === 'bn' ? 'রসিদ, সনদ ও রক্তের অনুরোধ যাচাই' : 'Verify receipts, IDs & certificates',
          path: '/verify',
        },
        {
          label: t.nav.assistant,
          desc: language === 'bn' ? 'যাকাত বিষয়ক সাধারণ নির্দেশনা' : 'AI Zakat guidance & Q&A',
          path: '/assistant',
        },
      ];

  const isZakatSectionActive =
    currentPath.startsWith('/calculator') ||
    currentPath.startsWith('/donate') ||
    currentPath.startsWith('/cases') ||
    currentPath.startsWith('/history') ||
    currentPath.startsWith('/planner') ||
    currentPath.startsWith('/transparency') ||
    currentPath.startsWith('/verify') ||
    currentPath.startsWith('/assistant') ||
    currentPath.startsWith('/pay') ||
    currentPath.startsWith('/receipt');

  const isActive = (path: string) => {
    if (path === '/') return currentPath === '/';
    return currentPath === path || currentPath.startsWith(path + '/');
  };

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (zakatMenuRef.current && !zakatMenuRef.current.contains(e.target as Node)) {
        setZakatMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZakatMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const handleNav = (path: string) => {
    setMobileMenuOpen(false);
    setZakatMenuOpen(false);
    navigate(path);
  };

  const zakatLabel = language === 'bn' ? 'যাকাত ও দান' : 'Zakat & Donations';
  const volunteerLabel = language === 'bn' ? 'স্বেচ্ছাসেবক ব্যবস্থাপনা' : 'Volunteer Management';
  const bloodLabel = language === 'bn' ? 'রক্তদান নেটওয়ার্ক' : 'Blood Donation Network';
  const signInPath =
    currentPath &&
    currentPath !== '/' &&
    currentPath !== '/login' &&
    currentPath !== '/register'
      ? `/login?redirect=${encodeURIComponent(currentPath)}`
      : '/login';

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F5F0] text-[#1D2B24]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#2F5241] focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        {language === 'bn' ? 'মূল বিষয়বস্তুতে যান' : 'Skip to main content'}
      </a>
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
            <ManobshetuLogo className="w-9 h-9 shrink-0 shadow-xs rounded-xl" />
            <span className="text-[19px] font-bold tracking-tight leading-none">{t.brand}</span>
          </a>

          {/* Zone 2: Clean navigation centered on the 3 main platform pillars */}
          <nav
            aria-label="Main navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-medium"
          >
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/');
              }}
              aria-current={isActive('/') ? 'page' : undefined}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                isActive('/')
                  ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                  : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
              }`}
            >
              {t.nav.home}
            </a>

            {/* Pillar 1: Zakat & Donations dropdown */}
            <div ref={zakatMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setZakatMenuOpen((v) => !v)}
                aria-expanded={zakatMenuOpen}
                aria-haspopup="menu"
                className={`py-5 border-b-2 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                  isZakatSectionActive
                    ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                    : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
                }`}
              >
                <span>{zakatLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${zakatMenuOpen ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {zakatMenuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-1 w-64 rounded-2xl bg-white border border-[#E6E2D8] shadow-lg p-2 space-y-0.5 z-50"
                >
                  {zakatSubItems.map((sub) => {
                    const active = isActive(sub.path);
                    return (
                      <a
                        key={sub.path}
                        href={sub.path}
                        role="menuitem"
                        onClick={(e) => {
                          e.preventDefault();
                          handleNav(sub.path);
                        }}
                        className={`block px-3 py-2 rounded-xl transition-colors ${
                          active
                            ? 'bg-[#EAF0EC] text-[#1D2B24]'
                            : 'text-[#1D2B24] hover:bg-[#F7F5F0]'
                        }`}
                      >
                        <span className="block text-sm font-semibold">{sub.label}</span>
                        <span className="block text-[11px] text-[#5C6B62]">{sub.desc}</span>
                      </a>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Pillar 2: Volunteer Management */}
            <a
              href="/volunteers"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/volunteers');
              }}
              aria-current={isActive('/volunteers') ? 'page' : undefined}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                isActive('/volunteers')
                  ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                  : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
              }`}
            >
              {volunteerLabel}
            </a>

            {/* Pillar 3: Blood Donation Network */}
            <a
              href="/blood"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/blood');
              }}
              aria-current={isActive('/blood') ? 'page' : undefined}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                isActive('/blood')
                  ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                  : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
              }`}
            >
              {bloodLabel}
            </a>

            {isAdminOrCoordinator && (
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  handleNav('/admin');
                }}
                aria-current={isActive('/admin') ? 'page' : undefined}
                className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2F5241] ${
                  isActive('/admin')
                    ? 'border-[#2F5241] text-[#1D2B24] font-semibold'
                    : 'border-transparent text-[#55645C] hover:text-[#1D2B24]'
                }`}
              >
                {t.nav.admin}
              </a>
            )}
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

            {user && <NotificationBell />}

            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleNav(isAdminOrCoordinator ? '/admin' : '/dashboard')}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-[#2F5241] text-white hover:bg-[#244032] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isAdminOrCoordinator ? t.nav.admin : t.nav.dashboard}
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
                onClick={() => handleNav(signInPath)}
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

        {/* Mobile navigation drawer centered on the 3 main features */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-[#E6E2D8] bg-[#FAF8F4] px-4 py-4 space-y-1.5">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/');
              }}
              className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                isActive('/') ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold' : 'text-[#55645C]'
              }`}
            >
              {t.nav.home}
            </a>

            <div>
              <button
                type="button"
                onClick={() => setMobileZakatOpen((v) => !v)}
                aria-expanded={mobileZakatOpen || isZakatSectionActive}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium cursor-pointer ${
                  isZakatSectionActive
                    ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold'
                    : 'text-[#55645C]'
                }`}
              >
                <span>{zakatLabel}</span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${
                    mobileZakatOpen || isZakatSectionActive ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
              {(mobileZakatOpen || isZakatSectionActive) && (
                <div className="mt-1 ml-3 pl-3 border-l border-[#D8D1C2] space-y-1">
                  {zakatSubItems.map((sub) => (
                    <a
                      key={sub.path}
                      href={sub.path}
                      onClick={(e) => {
                        e.preventDefault();
                        handleNav(sub.path);
                      }}
                      className={`block px-3 py-2 rounded-lg text-xs font-medium ${
                        isActive(sub.path)
                          ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold'
                          : 'text-[#55645C]'
                      }`}
                    >
                      {sub.label}
                    </a>
                  ))}
                </div>
              )}
            </div>

            <a
              href="/volunteers"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/volunteers');
              }}
              className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                isActive('/volunteers')
                  ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold'
                  : 'text-[#55645C]'
              }`}
            >
              {volunteerLabel}
            </a>

            <a
              href="/blood"
              onClick={(e) => {
                e.preventDefault();
                handleNav('/blood');
              }}
              className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                isActive('/blood') ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold' : 'text-[#55645C]'
              }`}
            >
              {bloodLabel}
            </a>

            {isAdminOrCoordinator && (
              <a
                href="/admin"
                onClick={(e) => {
                  e.preventDefault();
                  handleNav('/admin');
                }}
                className={`block px-3 py-2.5 rounded-lg text-sm font-medium ${
                  isActive('/admin')
                    ? 'bg-[#EAF0EC] text-[#1D2B24] font-semibold'
                    : 'text-[#55645C]'
                }`}
              >
                {t.nav.admin}
              </a>
            )}

            <div className="pt-2 border-t border-[#E6E2D8] flex flex-col gap-2">
              {user ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleNav(isAdminOrCoordinator ? '/admin' : '/dashboard')}
                    className="w-full py-2.5 px-4 rounded-xl bg-[#2F5241] text-white text-sm font-semibold text-center cursor-pointer"
                  >
                    {isAdminOrCoordinator ? t.nav.admin : t.nav.dashboard}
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
                  onClick={() => handleNav(signInPath)}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#2F5241] text-white text-sm font-semibold text-center cursor-pointer"
                >
                  {t.nav.signIn}
                </button>
              )}
            </div>
          </div>
        )}
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10 focus:outline-none"
      >
        {children}
      </main>

      <footer className="border-t border-[#E6E2D8] bg-[#FAF8F4] mt-14">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-10 grid grid-cols-1 md:grid-cols-12 gap-8 text-xs text-[#5C6B62]">
          <div className="md:col-span-5 space-y-2.5">
            <div className="flex items-center gap-2.5 text-[#1D2B24]">
              <ManobshetuLogo className="w-8 h-8 shrink-0 rounded-lg" />
              <div>
                <span className="font-bold text-base tracking-tight block leading-tight">{t.brand}</span>
                <span className="text-[11px] text-[#5C6B62] block">মানুষের জন্য, মানুষের পাশে</span>
              </div>
            </div>
            <p className="leading-relaxed max-w-md">
              {language === 'bn'
                ? 'স্বচ্ছ যাকাত ও হাসপাতাল-যাচাইকৃত চিকিৎসা সহায়তা, সংগঠিত স্বেচ্ছাসেবক কার্যক্রম এবং সম্মতি-সুরক্ষিত রক্তদান নেটওয়ার্ক—দেশের মানুষের পাশে এক সমন্বিত প্ল্যাটফর্ম।'
                : "Bangladesh's unified humanitarian platform for transparent Zakat & hospital aid, organized volunteer missions, and consent-safe blood donation."}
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
              <li>
                <a
                  href="/volunteers"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/volunteers');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.volunteers}
                </a>
              </li>
              <li>
                <a
                  href="/blood"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/blood');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {t.nav.blood}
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
                  href="/transparency"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/transparency');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {language === 'bn' ? 'পাবলিক স্বচ্ছতা খতিয়ান' : 'Public Transparency Ledger'}
                </a>
              </li>
              <li>
                <a
                  href="/verify"
                  onClick={(e) => {
                    e.preventDefault();
                    handleNav('/verify');
                  }}
                  className="hover:text-[#1D2B24] transition-colors"
                >
                  {language === 'bn' ? 'রসিদ ও সনদ যাচাই করুন' : 'Verify Receipt / ID / Certificate'}
                </a>
              </li>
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
