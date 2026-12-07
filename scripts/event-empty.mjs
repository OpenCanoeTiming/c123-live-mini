// An event is empty when it has no classes and no phases of its own. asOfSeq of /public/events/{eventId} is the
// service's global sequence, nonzero on any database that holds other events, so it says nothing about this event.
export function eventIsEmpty(event) {
  return (event.classes?.length ?? 0) === 0 && (event.phases?.length ?? 0) === 0
}
