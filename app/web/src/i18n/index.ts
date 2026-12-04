import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import de from './locales/de.json';
import en from './locales/en.json';
import es from './locales/es.json';
import fr from './locales/fr.json';
import it from './locales/it.json';
import pt from './locales/pt.json';
import ru from './locales/ru.json';
import zhTW from './locales/zh-TW.json';
import zh from './locales/zh.json';

export type Translation = typeof en;

// en.json is the base locale: the types come from it and scripts/check-i18n.js keeps the rest in sync.
// Same languages as drive-web, where pt is Brazilian Portuguese.
const resources = {
  de: { translation: de },
  en: { translation: en },
  es: { translation: es },
  fr: { translation: fr },
  it: { translation: it },
  pt: { translation: pt },
  ru: { translation: ru },
  zh: { translation: zh },
  'zh-TW': { translation: zhTW },
} satisfies Record<string, { translation: Translation }>;

// Traditional Chinese is the only locale that needs more than the base language code.
function toSupportedCode(language: string): string {
  return /^zh-(TW|HK|MO|Hant)/i.test(language) ? 'zh-TW' : language.split('-')[0];
}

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
      convertDetectedLanguage: toSupportedCode,
    },
    interpolation: { escapeValue: false },
  });

// DSM's own language codes, mapped to the same codes the browser detection produces.
const DSM_LANGUAGES: Record<string, string> = {
  enu: 'en', spn: 'es', ger: 'de', fre: 'fr', ita: 'it', ptb: 'pt', ptg: 'pt', nld: 'nl', dan: 'da', nor: 'nb', sve: 'sv',
  plk: 'pl', hun: 'hu', csy: 'cs', trk: 'tr', rus: 'ru', jpn: 'ja', krn: 'ko', chs: 'zh', cht: 'zh-TW', tha: 'th',
};

// On Synology, follow the DSM user's display language. When it's left on DSM's default, DSM
// already resolves it from the browser. ?lng still wins, and a language we don't ship keeps
// the browser detection.
export async function applyDsmLanguage(): Promise<void> {
  if (new URLSearchParams(location.search).has('lng')) return;
  try {
    const response = await fetch('/webapi/entry.cgi?api=SYNO.Core.Desktop.SessionData&method=getjs&version=1');
    // getjs answers with a script that assigns SYNO.SDS.Session, not with JSON.
    const dsmLanguage = /"lang"\s*:\s*"(\w+)"/.exec(await response.text())?.[1];
    const language = dsmLanguage && DSM_LANGUAGES[dsmLanguage];
    if (language && language in resources) await i18n.changeLanguage(language);
  } catch {
    // Not on Synology: keep the browser language.
  }
}

export default i18n;
