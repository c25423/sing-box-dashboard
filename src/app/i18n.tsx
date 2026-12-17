import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { DirectionProvider } from "@base-ui/react/direction-provider";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { watchStoredValues } from "@/lib/storage";
import {
  detectSystemLanguage,
  loadLanguagePreference,
  saveLanguagePreference,
  subscribeSystemLanguage,
  type LanguagePreference,
} from "./i18nCore";
import {
  LANGUAGES,
  TRANSLATIONS,
  type Language,
  type MessageKey,
  type PluralForms,
} from "./translations";

export type { Language, LanguagePreference, MessageKey };

export type TextDirection = "ltr" | "rtl";
export type TranslateParams = Record<string, string | number>;
export type Translate = (key: MessageKey, params?: TranslateParams) => string;

const pluralRulesCache = new Map<Language, Intl.PluralRules>();

function translate(language: Language, key: MessageKey, params?: TranslateParams): string {
  const entry: string | PluralForms =
    language === "en" ? key : (TRANSLATIONS[key]?.[language] ?? key);
  let text: string;
  if (typeof entry === "string") {
    text = entry;
  } else {
    const count = typeof params?.count === "number" ? params.count : null;
    if (count === null) {
      text = entry.other;
    } else {
      let rules = pluralRulesCache.get(language);
      if (!rules) {
        rules = new Intl.PluralRules(language);
        pluralRulesCache.set(language, rules);
      }
      text = entry[rules.select(count)] ?? entry.other;
    }
  }
  if (params) {
    for (const [name, value] of Object.entries(params)) {
      text = text.replaceAll(`{${name}}`, String(value));
    }
  }
  return text;
}

export interface I18n {
  language: Language;
  dir: TextDirection;
  isRtl: boolean;
  preference: LanguagePreference;
  setPreference: (preference: LanguagePreference) => void;
  t: Translate;
}

const I18nContext = createContext<I18n | null>(null);

export function useI18n(): I18n {
  const i18n = useContext(I18nContext);
  if (!i18n) {
    throw new Error("missing i18n context");
  }
  return i18n;
}

export function I18nProvider(props: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LanguagePreference>(() =>
    loadLanguagePreference(),
  );
  useEffect(() => watchStoredValues(() => setPreferenceState(loadLanguagePreference())), []);
  const systemLanguage = useSyncExternalStore(
    subscribeSystemLanguage,
    detectSystemLanguage,
    detectSystemLanguage,
  );

  const language = preference === "auto" ? systemLanguage : preference;
  const dir: TextDirection = language === "fa" ? "rtl" : "ltr";
  const isRtl = dir === "rtl";

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = dir;
  }, [language, dir]);

  const value = useMemo<I18n>(
    () => ({
      language,
      dir,
      isRtl,
      preference,
      setPreference: (next) => {
        saveLanguagePreference(next);
        setPreferenceState(() => next);
      },
      t: (key, params) => translate(language, key, params),
    }),
    [language, dir, isRtl, preference],
  );

  return (
    <DirectionProvider direction={dir}>
      <I18nContext.Provider value={value}>{props.children}</I18nContext.Provider>
    </DirectionProvider>
  );
}

export function LanguageSelect(props: { className?: string }) {
  const { t, preference, setPreference } = useI18n();
  const items = useMemo(() => {
    const map: Record<string, string> = { auto: t("System") };
    for (const lang of LANGUAGES) {
      map[lang.value] = lang.label;
    }
    return map;
  }, [t]);

  return (
    <Select
      value={preference}
      items={items}
      onValueChange={(value) => {
        if (value !== null) {
          setPreference(value as LanguagePreference);
        }
      }}
    >
      <SelectTrigger className={props.className} aria-label={t("Language")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        <SelectItem value="auto">{t("System")}</SelectItem>
        {LANGUAGES.map((lang) => (
          <SelectItem key={lang.value} value={lang.value}>
            {lang.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
