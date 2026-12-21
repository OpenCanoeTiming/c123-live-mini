import { useMemo } from 'react';
import {
  AthleteName,
  BibBadge,
  EmptyState,
  StarButton,
  Table,
  type ColumnDef,
} from '@czechcanoe/rvp-design-system';
import { useI18n } from '../i18n';
import type { StartColumnView, StartlistRowView, StartlistView } from '../view/types';
import styles from './StartlistTable.module.css';

interface StartlistTableProps {
  view: StartlistView;
  onToggleFavorite?: (bib: number, classId: string) => void;
  raceClassId?: string | null;
}

/** Column as narrow as its content; the name column takes the rest. */
const SHRINK = '1%';

function StartCell({ starts, column }: { starts: string[]; column: StartColumnView }) {
  if (column === 'single') return <span className={styles.time}>{starts[0]}</span>;
  return (
    <span className={styles.runs}>
      {starts.map((time, i) => (
        <span key={i} className={styles.run}>
          <span className={styles.runLabel}>{i + 1}.</span>
          <span className={styles.time}>{time}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * Start list on the generic DS Table: order · bib · ★ competitor (club, category tag) · start.
 * The star sits in the name cell, so a 390 px phone keeps room for the name.
 *
 * Interim until DS StartlistTable can leave out its Start column (see #270, G4): its
 * columns are fixed, so the start list composes the DS Table from BibBadge, StarButton
 * and AthleteName, and the Start column appears only when some entry has a start time.
 */
export function StartlistTable({ view, onToggleFavorite, raceClassId = null }: StartlistTableProps) {
  const { t } = useI18n();
  const { rows, start } = view;

  const columns = useMemo(() => {
    const cols: ColumnDef<StartlistRowView>[] = [
      { key: 'order', header: t('startlist.col.order'), align: 'right', width: SHRINK, cell: (row) => row.order },
      {
        key: 'bib',
        header: t('startlist.col.bib'),
        width: SHRINK,
        cell: (row) => (row.bib != null ? <BibBadge bib={row.bib} /> : '–'),
      },
    ];
    const withStar = Boolean(onToggleFavorite && raceClassId);
    cols.push({
      key: 'name',
      header: t('startlist.col.name'),
      width: '100%',
      cell: (row) => (
        <span className={styles.athlete}>
          {withStar && row.favorite !== undefined && row.bib != null && (
            <span className={styles.star}>
              <StarButton
                pressed={row.favorite}
                label={t('favourite.label', { name: row.name })}
                onPressedChange={() => onToggleFavorite!(row.bib!, raceClassId!)}
              />
            </span>
          )}
          <AthleteName
            className={styles.name}
            name={row.name}
            categoryTag={row.categoryTag ?? undefined}
            secondary={row.club ?? undefined}
          />
        </span>
      ),
    });
    if (start !== 'none') {
      cols.push({
        key: 'start',
        header: t('startlist.col.start'),
        width: SHRINK,
        cell: (row) => <StartCell starts={row.starts} column={start} />,
      });
    }
    return cols;
  }, [onToggleFavorite, raceClassId, start, t]);

  return (
    <Table
      columns={columns}
      data={rows}
      rowKey="id"
      size="sm"
      caption={t('startlist.caption')}
      emptyState={<EmptyState size="sm" title={t('startlist.empty.title')} description={t('startlist.empty.description')} />}
    />
  );
}
