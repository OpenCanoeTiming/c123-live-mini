/**
 * The filters of the results and the start list in the toolbar: on a phone one "Filtr" button that
 * opens a sheet with category and club, on a desktop a pill for each.
 */
import { useState } from 'react';
import { Button, Dropdown, DropdownButton, Icon, Modal, Select, TableToolbarButton } from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { useMediaQuery, DESKTOP_QUERY } from '../hooks/useMediaQuery';
import type { CategoryOptionView } from '../view/types';
import { CategoryFilter } from './CategoryFilter';

export interface ClubFilterProps {
  clubs: string[];
  club: string | null;
  onClubChange: (club: string | null) => void;
  /** Results only; the start list has no category filter. */
  categories?: CategoryOptionView[];
  selectedCatId?: string | null;
  onCategoryChange?: (catId: string | null) => void;
}

const CHECK = <Icon name="check" size="sm" />;

/** A pill with a dropdown of the clubs present. */
function ClubPill({ clubs, club, onClubChange }: ClubFilterProps) {
  const { t } = useI18n();
  if (clubs.length === 0 && !club) return null;
  const items = [
    { id: '__all__', label: t('club.all'), icon: club === null ? CHECK : undefined, onClick: () => onClubChange(null) },
    ...clubs.map((c) => ({ id: c, label: c, icon: c === club ? CHECK : undefined, onClick: () => onClubChange(c) })),
  ];
  return (
    <Dropdown
      trigger={<DropdownButton variant="pill">{club ?? t('club.trigger')}</DropdownButton>}
      items={items}
      position="bottom-end"
      maxHeight={320}
      aria-label={t('club.filter')}
    />
  );
}

/** One button, a sheet with category and club together. */
function FilterSheet({ clubs, club, onClubChange, categories = [], selectedCatId = null, onCategoryChange }: ClubFilterProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const count = (club ? 1 : 0) + (selectedCatId ? 1 : 0);
  const clubOptions = [{ value: '', label: t('club.all') }, ...[...(club && !clubs.includes(club) ? [club] : []), ...clubs].map((c) => ({ value: c, label: c }))];
  const catOptions = [{ value: '', label: t('category.all') }, ...categories.map((c) => ({ value: c.id, label: c.label }))];
  return (
    <>
      <TableToolbarButton onClick={() => setOpen(true)} aria-haspopup="dialog" aria-expanded={open}>
        {count > 0 ? t('filter.buttonCount', { count }) : t('filter.button')}
      </TableToolbarButton>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('filter.title')}
        size="sm"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                onClubChange(null);
                onCategoryChange?.(null);
              }}
            >
              {t('filter.reset')}
            </Button>
            <Button onClick={() => setOpen(false)}>{t('filter.done')}</Button>
          </>
        }
      >
        {onCategoryChange && categories.length > 0 && (
          <Select
            fullWidth
            label={t('filter.category')}
            options={catOptions}
            value={selectedCatId ?? ''}
            onChange={(e) => onCategoryChange(e.target.value || null)}
          />
        )}
        <Select
          fullWidth
          label={t('filter.club')}
          options={clubOptions}
          value={club ?? ''}
          onChange={(e) => onClubChange(e.target.value || null)}
        />
      </Modal>
    </>
  );
}

/** Whether the toolbar has anything to show: a category filter, or clubs to choose from (or one chosen). */
export function hasClubFilter(clubs: string[], club: string | null): boolean {
  return clubs.length > 0 || club !== null;
}

export function ClubFilter(props: ClubFilterProps) {
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const { categories = [], selectedCatId = null, onCategoryChange } = props;
  if (categories.length === 0 && !hasClubFilter(props.clubs, props.club)) return null;
  if (!desktop) return <FilterSheet {...props} />;
  return (
    <>
      {onCategoryChange && categories.length > 0 && (
        <CategoryFilter categories={categories} selectedCatId={selectedCatId} onCategoryChange={onCategoryChange} />
      )}
      <ClubPill {...props} />
    </>
  );
}
