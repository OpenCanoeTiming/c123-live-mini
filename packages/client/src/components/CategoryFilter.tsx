import { Dropdown, DropdownButton, Icon, type DropdownItem } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import type { CategoryOptionView } from '../view/types';

interface CategoryFilterProps {
  categories: CategoryOptionView[];
  selectedCatId: string | null;
  onCategoryChange: (catId: string | null) => void;
}

/** ✓ before the current choice. */
const CHECK = <Icon name="check" size="sm" />;

/**
 * Category filter as a pill menu ("Category ▾", MIGRATION T19): "All" clears the
 * filter, then the categories present in the race. The trigger names the current
 * category, so another one is one step away.
 */
export function CategoryFilter({ categories, selectedCatId, onCategoryChange }: CategoryFilterProps) {
  const { t } = useI18n();
  if (categories.length === 0) return null;

  const selected = selectedCatId ? categories.find((c) => c.id === selectedCatId) : undefined;

  const items: DropdownItem[] = [
    {
      id: '__all__',
      label: t('category.all'),
      icon: selectedCatId === null ? CHECK : undefined,
      onClick: () => onCategoryChange(null),
    },
    ...categories.map((cat) => ({
      id: cat.id,
      label: cat.label,
      icon: cat.id === selectedCatId ? CHECK : undefined,
      onClick: () => onCategoryChange(cat.id),
    })),
  ];

  return (
    <Dropdown
      trigger={<DropdownButton variant="pill">{selected?.label ?? t('category.trigger')}</DropdownButton>}
      items={items}
      position="bottom-end"
      aria-label={t('category.filter')}
    />
  );
}
