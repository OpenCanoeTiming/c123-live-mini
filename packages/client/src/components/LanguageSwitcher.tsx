import { Button, Dropdown, DropdownButton, Icon, SegmentedControl, type DropdownItem } from '@czechcanoe/rvp-design-system';
import { LANGUAGES, LANGUAGE_NAMES, useI18n, useLanguage, type Language } from '../i18n';

/** Proposal for #11: the three ways to switch, chosen by `?variant=a|b|c`. Without it there is no switcher. */
export type SwitcherVariant = 'a' | 'b' | 'c';

export function switcherVariant(search: string): SwitcherVariant | null {
  const v = new URLSearchParams(search).get('variant');
  return v === 'a' || v === 'b' || v === 'c' ? v : null;
}

const CODE = (lang: Language) => lang.toUpperCase();

/** a: the three codes side by side, the current one marked. */
function Codes() {
  const { t } = useI18n();
  const { lang, setLang } = useLanguage();
  return (
    <SegmentedControl
      size="sm"
      aria-label={t('lang.switch')}
      value={lang}
      onChange={(v) => setLang(v as Language)}
      items={LANGUAGES.map((l) => ({ value: l, label: CODE(l) }))}
    />
  );
}

/** b: one pill with the current code; it opens the list of the languages by name. */
function Menu() {
  const { t } = useI18n();
  const { lang, setLang } = useLanguage();
  const items: DropdownItem[] = LANGUAGES.map((l) => ({
    id: l,
    label: LANGUAGE_NAMES[l],
    icon: l === lang ? <Icon name="check" size="sm" /> : undefined,
    onClick: () => setLang(l),
  }));
  return (
    <Dropdown
      trigger={<DropdownButton variant="pill">{CODE(lang)}</DropdownButton>}
      items={items}
      position="bottom-end"
      aria-label={t('lang.switch')}
    />
  );
}

/** c: the names of the languages in the footer, the current one marked. */
function FooterLinks() {
  const { t } = useI18n();
  const { lang, setLang } = useLanguage();
  return (
    <span role="group" aria-label={t('lang.switch')}>
      {LANGUAGES.map((l) => (
        <Button key={l} variant="ghost" size="sm" aria-pressed={l === lang} onClick={() => setLang(l)}>
          {l === lang ? <strong>{LANGUAGE_NAMES[l]}</strong> : LANGUAGE_NAMES[l]}
        </Button>
      ))}
    </span>
  );
}

/** The switcher of a variant for its place: `header` (a, b) or `footer` (c); null elsewhere. */
export function LanguageSwitcher({ variant, place }: { variant: SwitcherVariant | null; place: 'header' | 'footer' }) {
  if (variant === 'a' && place === 'header') return <Codes />;
  if (variant === 'b' && place === 'header') return <Menu />;
  if (variant === 'c' && place === 'footer') return <FooterLinks />;
  return null;
}
