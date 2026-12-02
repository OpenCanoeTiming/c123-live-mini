import { Dropdown, DropdownButton, Icon, type DropdownItem } from '@czechcanoe/rvp-design-system';
import type { CategoryInfo } from '../services/api';

interface CategoryFilterProps {
  categories: CategoryInfo[];
  selectedCatId: string | null;
  onCategoryChange: (catId: string | null) => void;
}

/** ✓ before the current choice; fill="none": interim until the DS Icon fill fix (see #270). */
const CHECK = <Icon name="check" size="sm" fill="none" />;

/**
 * Category filter as a pill menu ("Kategorie ▾", MIGRATION T19): "Vše" clears the
 * filter, then the categories present in the race. The trigger names the current
 * category, so another one is one step away.
 */
export function CategoryFilter({ categories, selectedCatId, onCategoryChange }: CategoryFilterProps) {
  if (categories.length === 0) return null;

  const selected = selectedCatId ? categories.find((c) => c.catId === selectedCatId) : undefined;

  const items: DropdownItem[] = [
    {
      id: '__all__',
      label: 'Vše',
      icon: selectedCatId === null ? CHECK : undefined,
      onClick: () => onCategoryChange(null),
    },
    ...categories.map((cat) => ({
      id: cat.catId,
      label: cat.name,
      icon: cat.catId === selectedCatId ? CHECK : undefined,
      onClick: () => onCategoryChange(cat.catId),
    })),
  ];

  return (
    <Dropdown
      trigger={<DropdownButton variant="pill">{selected?.name ?? 'Kategorie'}</DropdownButton>}
      items={items}
      position="bottom-end"
      aria-label="Filtr kategorie"
    />
  );
}
