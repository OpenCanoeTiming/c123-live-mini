import type { Entry, Person, PublicEntry, PublicPerson, PublicStanding, Standing } from '@opencanoetiming/c123-contract'
import type { BirthDatePublication } from './provision.js'

// The public shapes of the live tier (CONTRACTS §8.4), shared by the reads and the stream: birth
// data per the event's `birthDatePublication`, and no `anomalies` on a Standing (§2.7).

/** A member as published: `'year'` serves `birthYear` only, `'full'` the pushed `birthDate`, `'none'` neither. */
export function publicPerson(person: Person, setting: BirthDatePublication): PublicPerson {
  const { birthDate, ...rest } = person
  switch (setting) {
    case 'year':
      return { ...rest, birthYear: birthDate === undefined ? null : Number(birthDate.slice(0, 4)) }
    case 'full':
      return birthDate === undefined ? rest : { ...rest, birthDate }
    case 'none':
      return rest
  }
}

export function publicEntry(entry: Entry, setting: BirthDatePublication): PublicEntry {
  const { members } = entry
  return {
    ...entry,
    members: members.state === 'known' ? { ...members, value: members.value.map((p) => publicPerson(p, setting)) } : members,
  }
}

export function publicStanding(standing: Standing | PublicStanding): PublicStanding {
  const { anomalies: _anomalies, ...rest } = standing as Standing
  return rest
}
