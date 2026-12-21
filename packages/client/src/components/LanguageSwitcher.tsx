import { DropdownButton, Dropdown, Icon, type DropdownItem } from '@czechcanoe/rvp-design-system';
import { LANGUAGES, LANGUAGE_NAMES, useI18n, useLanguage } from '../i18n';

/** One pill with the current code; it opens the list of the languages by their names, the current one ticked. */
export function LanguageSwitcher() {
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
      trigger={<DropdownButton variant="pill">{lang.toUpperCase()}</DropdownButton>}
      items={items}
      position="bottom-end"
      aria-label={t('lang.switch')}
    />
  );
}
