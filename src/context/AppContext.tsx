import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { signOut } from 'firebase/auth';
import {
  GiftType,
  LanguageCode,
  User,
  ZakatCalculationResult,
  ZakatConfig,
} from '../domain/types';
import { DEFAULT_ZAKAT_CONFIG } from '../domain/zakat';
import { getTranslations, TranslationDict } from '../i18n/translations';
import { auth } from '../lib/firebase';
import {
  apiRequest,
  clearFirebaseIdToken,
  clearSessionToken,
  persistLanguagePreference,
} from '../services/api';

export interface GivingDraft {
  type: GiftType;
  amountBdt: number;
  caseId?: number | null;
  campaignId?: number | null;
  recipientId?: number | null;
  label?: string;
  anonymous?: boolean;
  recurring?: boolean;
  planId?: number | null;
}

interface AppContextValue {
  user: User | null;
  authLoaded: boolean;
  language: LanguageCode;
  t: TranslationDict;
  zakatConfig: ZakatConfig;
  currentPath: string;
  latestCalc: ZakatCalculationResult | null;
  givingDraft: GivingDraft | null;
  navigate: (path: string) => void;
  setLanguage: (lang: LanguageCode) => void;
  setUser: (user: User | null) => void;
  refreshUser: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  setLatestCalc: (calc: ZakatCalculationResult | null) => void;
  setGivingDraft: (draft: GivingDraft | null) => void;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [language, setLanguageState] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem('sz_lang');
    return saved === 'bn' ? 'bn' : 'en';
  });
  const [zakatConfig, setZakatConfig] = useState<ZakatConfig>(DEFAULT_ZAKAT_CONFIG);
  const [currentPath, setCurrentPath] = useState<string>(() => window.location.pathname || '/');
  const [latestCalc, setLatestCalc] = useState<ZakatCalculationResult | null>(null);
  const [givingDraft, setGivingDraft] = useState<GivingDraft | null>(null);

  const navigate = useCallback((path: string) => {
    if (path !== window.location.pathname + window.location.search) {
      window.history.pushState({}, '', path);
    }
    const cleanPathname = path.split('?')[0] || '/';
    setCurrentPath(cleanPathname);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await apiRequest<{ user: User | null }>('/api/v1/auth/me');
      setUser(res.user);
      if (!res.user) {
        clearSessionToken();
      } else if (res.user.preferredLanguage) {
        setLanguageState(res.user.preferredLanguage);
        localStorage.setItem('sz_lang', res.user.preferredLanguage);
      }
    } catch {
      clearSessionToken();
      setUser(null);
    } finally {
      setAuthLoaded(true);
    }
  }, []);

  const refreshConfig = useCallback(async () => {
    try {
      const res = await apiRequest<{ config: ZakatConfig }>('/api/v1/public/config');
      if (res.config) setZakatConfig(res.config);
    } catch {
      // Fallback to default config
    }
  }, []);

  useEffect(() => {
    refreshUser();
    refreshConfig();
  }, [refreshUser, refreshConfig]);

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    persistLanguagePreference(lang);
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      clearSessionToken();
      clearFirebaseIdToken();
      await signOut(auth).catch(() => {});
      setUser(null);
      navigate('/');
    }
  }, [navigate]);

  const t = getTranslations(language);

  return (
    <AppContext.Provider
      value={{
        user,
        authLoaded,
        language,
        t,
        zakatConfig,
        currentPath,
        latestCalc,
        givingDraft,
        navigate,
        setLanguage,
        setUser,
        refreshUser,
        refreshConfig,
        setLatestCalc,
        setGivingDraft,
        logout,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
