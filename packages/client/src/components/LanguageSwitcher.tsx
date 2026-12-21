import { DropdownButton, Dropdown, Icon, type DropdownItem } from '@czechcanoe/rvp-design-system';
import { LANGUAGES, LANGUAGE_NAMES, useI18n, useLanguage } from '../i18n';

/**
 * One pill with the current code; it opens the list of the languages by their names, the current one
 * ticked. The pill is named "EN, Language: English": its visible code first, then the
 * word in the page's language and the current language, since the tick is only seen.
 */
export function LanguageSwitcher() {
  const { t } = useI18n();
  const { lang, setLang } = useLanguage();
  const items: DropdownItem[] = LANGUAGES.map((l) => ({
    id: l,
    // each language is written in itself, so a screen reader reads it with its own voice
    label: <span lang={l}>{LANGUAGE_NAMES[l]}</span>,
    icon: l === lang ? <Icon name="check" size="sm" /> : undefined,
    onClick: () => setLang(l),
  }));
  return (
    <Dropdown
      trigger={<DropdownButton variant="pill" aria-label={`${lang.toUpperCase()}, ${t('lang.switch')}: ${LANGUAGE_NAMES[lang]}`}>
          {lang.toUpperCase()}
        </DropdownButton>}
      items={items}
      position="bottom-end"
      aria-label={t('lang.switch')}
    />
  );
}
