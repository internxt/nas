import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import es from './locales/es.json';

export type Translation = typeof en;

// en.json is the base locale: the types come from it and scripts/check-i18n.js keeps the rest in sync.
const resources = {
  en: { translation: en },
  es: { translation: es },
} satisfies Record<string, { translation: Translation }>;

i18n.on('languageChanged', (language) => {
  document.documentElement.lang = language;
});

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources,
    supportedLngs: Object.keys(resources),
    fallbackLng: 'en',
    // Resources are bundled, so there is nothing to wait for before the first render.
    initAsync: false,
    detection: {
      // ?lng=es overrides the browser language, handy for testing. No cache, so it follows the browser.
      order: ['querystring', 'navigator'],
      caches: [],
      convertDetectedLanguage: (language) => language.split('-')[0],
    },
    interpolation: { escapeValue: false },
  });

export default i18n;
