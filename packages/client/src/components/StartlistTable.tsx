import { useMemo } from 'react';
import {
  AthleteName,
  BibBadge,
  EmptyState,
  StarButton,
  Table,
  type ColumnDef,
} from '@czechcanoe/rvp-design-system';
import type { StartlistDisplayRow } from '../services/api';
import { startColumn, toStartlistRows, type StartColumn, type StartlistTableRow } from '../utils/startlist';
import styles from './StartlistTable.module.css';

interface StartlistTableProps {
  entries: StartlistDisplayRow[];
  isFavorite?: (bib: number, classId: string) => boolean;
  onToggleFavorite?: (bib: number, classId: string) => void;
  raceClassId?: string | null;
}

/** Column as narrow as its content; the name column takes the rest. */
const SHRINK = '1%';

const EMPTY = (
  <EmptyState size="sm" title="Startovní listina je prázdná" description="Zatím nebyli přiřazeni žádní závodníci." />
);

function StartCell({ starts, column }: { starts: string[]; column: StartColumn }) {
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
 * Start list on the generic DS Table: Poř. · St. č. · ★ Závodník (club, category tag) · Start.
 * The star sits in the name cell, so a 390 px phone keeps room for the name.
 *
 * Interim until DS StartlistTable can leave out its Start column (see #270, G4): its
 * columns are fixed, so the start list composes the DS Table from BibBadge, StarButton
 * and AthleteName, and the Start column appears only when some entry has a start time.
 */
export function StartlistTable({ entries, isFavorite, onToggleFavorite, raceClassId = null }: StartlistTableProps) {
  const rows = useMemo(
    () => toStartlistRows(entries, { classId: raceClassId, isFavorite }),
    [entries, raceClassId, isFavorite]
  );
  const start = useMemo(() => startColumn(entries), [entries]);

  const columns = useMemo(() => {
    const cols: ColumnDef<StartlistTableRow>[] = [
      { key: 'order', header: 'Poř.', align: 'right', width: SHRINK, cell: (row) => row.order },
      {
        key: 'bib',
        header: 'St. č.',
        width: SHRINK,
        cell: (row) => (row.bib != null ? <BibBadge bib={row.bib} /> : '–'),
      },
    ];
    const withStar = Boolean(onToggleFavorite && raceClassId);
    cols.push({
      key: 'name',
      header: 'Závodník',
      width: '100%',
      cell: (row) => (
        <span className={styles.athlete}>
          {withStar && row.favorite !== undefined && row.bib != null && (
            <span className={styles.star}>
              <StarButton
                pressed={row.favorite}
                label={`Oblíbený: ${row.name}`}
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
        header: 'Start',
        width: SHRINK,
        cell: (row) => <StartCell starts={row.starts} column={start} />,
      });
    }
    return cols;
  }, [onToggleFavorite, raceClassId, start]);

  return (
    <Table
      columns={columns}
      data={rows}
      rowKey="id"
      size="sm"
      caption="Startovní listina"
      emptyState={EMPTY}
    />
  );
}
