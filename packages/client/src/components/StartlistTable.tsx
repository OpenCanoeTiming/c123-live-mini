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
 * Start list on the generic DS Table: Poř. · St. č. · ★ · Závodník (club, category tag) · Start.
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
      { key: 'order', header: 'Poř.', align: 'right', cell: (row) => row.order },
      {
        key: 'bib',
        header: 'St. č.',
        cell: (row) => (row.bib != null ? <BibBadge bib={row.bib} /> : '–'),
      },
    ];
    if (onToggleFavorite && raceClassId) {
      cols.push({
        key: 'favorite',
        header: <span className={styles.srOnly}>Oblíbení</span>,
        cell: (row) =>
          row.favorite !== undefined &&
          row.bib != null && (
            <StarButton
              pressed={row.favorite}
              label={`Oblíbený: ${row.name}`}
              onPressedChange={() => onToggleFavorite(row.bib!, raceClassId)}
            />
          ),
      });
    }
    cols.push({
      key: 'name',
      header: 'Závodník',
      cell: (row) => (
        <AthleteName
          name={row.name}
          categoryTag={row.categoryTag ?? undefined}
          secondary={row.club ?? undefined}
        />
      ),
    });
    if (start !== 'none') {
      cols.push({
        key: 'start',
        header: 'Start',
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
