import React, { createContext, useContext, useEffect, useMemo } from 'react';
import { DICTIONARIES } from './dictionary';
import { DEFAULT_LANGUAGE, Language } from './languages';

interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

/**
 * Global language mirror so non-React helpers and App.tsx (which renders the
 * provider itself, so it cannot call useI18n) can still translate strings.
 * The provider updates it on every render; App re-renders on language changes.
 */
let currentLanguage: Language = DEFAULT_LANGUAGE;

export function setCurrentLanguage(language: Language): void {
  currentLanguage = language;
}

export function translate(
  key: string,
  vars?: Record<string, string | number>
): string {
  const template =
    DICTIONARIES[currentLanguage]?.[key] ?? DICTIONARIES[DEFAULT_LANGUAGE][key] ?? key;
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    vars[name] === undefined ? match : String(vars[name])
  );
}

interface LanguageProviderProps {
  language: Language;
  onLanguageChange: (language: Language) => void;
  children: React.ReactNode;
}

export const LanguageProvider: React.FC<LanguageProviderProps> = ({
  language,
  onLanguageChange,
  children,
}) => {
  setCurrentLanguage(language);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const value = useMemo<I18nContextValue>(() => {
    return { language, setLanguage: onLanguageChange, t: translate };
  }, [language, onLanguageChange]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export function useI18n(): I18nContextValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error('useI18n must be used inside a LanguageProvider');
  return value;
}
