import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createI18n } from './createI18n';
import { I18nProvider } from './I18nProvider';
import { CATALOGUES, initialLanguage, keepLanguage, type Language } from './language';

interface LanguageState {
  lang: Language;
  setLang: (lang: Language) => void;
}

const LanguageContext = createContext<LanguageState>({ lang: 'cs', setLang: () => {} });

/** Chooses the language once, hands its catalogue to the page, and keeps `<html lang>` in step. */
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Language>(initialLanguage);
  const i18n = useMemo(() => createI18n(lang, CATALOGUES[lang]), [lang]);
  const state = useMemo<LanguageState>(
    () => ({
      lang,
      setLang: (next) => {
        keepLanguage(next);
        setLangState(next);
      },
    }),
    [lang],
  );
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <LanguageContext.Provider value={state}>
      <I18nProvider value={i18n}>{children}</I18nProvider>
    </LanguageContext.Provider>
  );
}

export const useLanguage = (): LanguageState => useContext(LanguageContext);
