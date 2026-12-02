import { useId } from 'react';
import {
  AthleteName,
  Badge,
  BibBadge,
  DataAge,
  GateGrid,
  ON_COURSE_PANEL_LABELS,
  ON_COURSE_RIDER_LABELS,
  RunningTime,
  StatusBadge,
  TimeValue,
} from '@czechcanoe/rvp-design-system';
import type { OnCourseRiderView } from '../utils/onCourse';
import styles from './OnCoursePanel.module.css';

interface OnCoursePanelProps {
  riders: OnCourseRiderView[];
  /** Race of the riders, e.g. "K1 muži · 2. jízda" (utils/onCourse). */
  phaseLabel?: string;
  isOpen: boolean;
  onToggle: () => void;
  /** `clock.now()` when the on-course list arrived: the running times tick from it. */
  receivedAt: number | null;
  /** No live data: the riders stay, the header says since when. */
  stale?: boolean;
}

interface RiderTimeProps {
  seconds: number | null;
  running: boolean;
  receivedAt: number | null;
  showAge?: boolean;
}

/** A running time ticks through the injected Clock; a finished one stands with two decimals. */
function RiderTime({ seconds, running, receivedAt, showAge = true }: RiderTimeProps) {
  if (running && seconds !== null && receivedAt !== null) {
    return (
      <RunningTime
        elapsedSeconds={seconds}
        receivedAt={receivedAt}
        showAge={showAge}
        ageLabel={ON_COURSE_RIDER_LABELS.stopped}
      />
    );
  }
  return <TimeValue value={seconds} precision={running ? 1 : 2} />;
}

function OnCourseRider({ rider, receivedAt }: { rider: OnCourseRiderView; receivedAt: number | null }) {
  const total = (
    <strong className={styles.total}>
      <RiderTime seconds={rider.total} running={rider.running} receivedAt={receivedAt} />
    </strong>
  );

  return (
    <div className={styles.rider}>
      <div className={styles.lead}>
        <BibBadge bib={rider.bib} />
        <AthleteName className={styles.name} name={rider.name} categoryTag={rider.tag} secondary={rider.club} />
      </div>
      <div className={styles.result}>
        {rider.penalty !== undefined ? (
          // Time and total tick in step: both are delivered values with the same receipt.
          <span className={styles.formula}>
            <RiderTime seconds={rider.time} running={rider.running} receivedAt={receivedAt} showAge={false} />
            {` +${rider.penalty} = `}
            {total}
          </span>
        ) : (
          total
        )}
        {rider.rank !== undefined && (
          <Badge variant="primary" size="sm" title="Průběžné pořadí">
            #{rider.rank}
          </Badge>
        )}
      </div>
      {rider.gates && <GateGrid className={styles.gates} gates={rider.gates} size="sm" />}
    </div>
  );
}

/**
 * Athletes on the water, event-wide, between the navigation and the results.
 *
 * Interim until DS OnCourseRider has a total and a live rank (OnCourseRider.total /
 * .rank, see #270, G1 + G2): the panel mirrors DS OnCoursePanel / OnCourseRider with
 * DS BibBadge, AthleteName, RunningTime, TimeValue, GateGrid, Badge, StatusBadge and
 * DataAge on the app's own elements, so it can show "time +pen = total" and "#N".
 */
export function OnCoursePanel({ riders, phaseLabel, isOpen, onToggle, receivedAt, stale = false }: OnCoursePanelProps) {
  const bodyId = useId();
  if (riders.length === 0) return null;
  const labels = ON_COURSE_PANEL_LABELS;

  return (
    <section
      className={stale ? `${styles.panel} ${styles.stale}` : styles.panel}
      aria-label={labels.title}
    >
      <div className={isOpen ? styles.header : `${styles.header} ${styles.headerCollapsed}`}>
        <button
          type="button"
          className={styles.toggle}
          aria-expanded={isOpen}
          aria-controls={isOpen ? bodyId : undefined}
          aria-label={isOpen ? labels.collapse : labels.expand}
          onClick={onToggle}
        >
          <span className={styles.title}>{labels.title}</span>
          <Badge variant={stale ? 'default' : 'level'} size="sm">
            {riders.length}
          </Badge>
          <span className={isOpen ? styles.chevron : `${styles.chevron} ${styles.chevronCollapsed}`} aria-hidden="true" />
        </button>
        {stale && <StatusBadge state="stale" size="sm" />}
        <span className={styles.meta}>
          {stale ? <DataAge receivedAt={receivedAt} mode="absolute" /> : phaseLabel}
        </span>
      </div>
      {isOpen && stale && phaseLabel && <div className={styles.subheader}>{phaseLabel}</div>}
      {/* Collapsed: the riders are not rendered, so no running time ticks in the background. */}
      {isOpen && (
        <ul id={bodyId} className={styles.riders}>
          {riders.map((rider) => (
            <li key={rider.key} className={styles.item}>
              <OnCourseRider rider={rider} receivedAt={receivedAt} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
