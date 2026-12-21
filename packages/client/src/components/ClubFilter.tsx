/**
 * Club filter, three variants to choose from (proposal #373 for #151). The variant is read from
 * `?variant=a|b|c` of the address; without it nothing here renders and the site is today's.
 */
import { useState, type MouseEvent, type ReactNode } from 'react';
import {
  Button,
  Dropdown,
  DropdownButton,
  FilterPills,
  Icon,
  Modal,
  Select,
  TableToolbarButton,
} from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import { useMediaQuery, DESKTOP_QUERY } from '../hooks/useMediaQuery';
import type { CategoryOptionView } from '../view/types';
import { CategoryFilter } from './CategoryFilter';
import styles from './ClubFilter.module.css';

export type ClubVariant = 'a' | 'b' | 'c';

/** The variant of the address, or `null`. Read once per render; the address does not change it. */
export function clubVariant(): ClubVariant | null {
  const v = new URLSearchParams(window.location.search).get('variant');
  return v === 'a' || v === 'b' || v === 'c' ? v : null;
}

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

/** Variant a (and c on a desktop): a pill with a dropdown of the clubs present. */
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

/** Variant b: the active club as a chip with a cross. */
function ClubChip({ club, onClubChange }: Pick<ClubFilterProps, 'club' | 'onClubChange'>) {
  const { t } = useI18n();
  if (!club) return null;
  return (
    <FilterPills
      hideWhenEmpty
      size="sm"
      filters={[{ key: 'club', label: club, dismissible: true }]}
      onRemove={() => onClubChange(null)}
      aria-label={t('club.remove', { club })}
    />
  );
}

/** Variant c on a phone: one button, a sheet with category and club together. */
function FilterSheet({ clubs, club, onClubChange, categories = [], selectedCatId = null, onCategoryChange }: ClubFilterProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const count = (club ? 1 : 0) + (selectedCatId ? 1 : 0);
  const clubOptions = [{ value: '', label: t('club.all') }, ...(club && !clubs.includes(club) ? [club] : []).concat(clubs).map((c) => ({ value: c, label: c }))];
  const catOptions = [{ value: '', label: t('category.all') }, ...categories.map((c) => ({ value: c.id, label: c.label }))];
  return (
    <>
      <TableToolbarButton pressed={count > 0} onClick={() => setOpen(true)} aria-haspopup="dialog">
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

/** What goes into the toolbar's filter slot for the variant of the address (`undefined` = today's). */
export function ClubToolbar(props: ClubFilterProps): ReactNode {
  return <ClubToolbarImpl {...props} />;
}

function ClubToolbarImpl(props: ClubFilterProps) {
  const variant = clubVariant();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const { categories = [], selectedCatId = null, onCategoryChange } = props;
  const category =
    onCategoryChange && categories.length > 0 ? (
      <CategoryFilter categories={categories} selectedCatId={selectedCatId} onCategoryChange={onCategoryChange} />
    ) : null;
  if (variant === 'a') return <>{category}<ClubPill {...props} /></>;
  if (variant === 'b') return <>{category}<ClubChip club={props.club} onClubChange={props.onClubChange} /></>;
  if (variant === 'c') {
    return desktop ? <>{category}<ClubPill {...props} /></> : <FilterSheet {...props} />;
  }
  return category;
}

/** Whether the toolbar has anything to show for the variant (so the slot is not an empty bar). */
export function hasClubFilter(clubs: string[], club: string | null): boolean {
  return clubVariant() !== null && (clubs.length > 0 || club !== null);
}

/**
 * Variant b: a tap on the club of a row (results: the inline club or the club column; start list:
 * the second line of the name) sets the filter. Delegated, so the design system's table stays as it is;
 * the capture phase keeps the tap from also expanding the row.
 */
export function ClubTapZone({ children, onClub, clubs }: { children: ReactNode; onClub: (club: string) => void; clubs: string[] }) {
  if (clubVariant() !== 'b') return <>{children}</>;
  const onClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest('.csk-results-table__club-inline, .csk-results-table__club:not(th), .csk-athlete-name__secondary');
    if (!el) return;
    const text = (el.textContent ?? '').replace(/^\s*·\s*/, '').trim();
    if (!clubs.includes(text)) return;
    e.stopPropagation();
    e.preventDefault();
    onClub(text);
  };
  return (
    <div className={styles.tap} onClickCapture={onClickCapture}>
      {children}
    </div>
  );
}
