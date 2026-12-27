import type { FieldName } from '../voiceParser'
import { editDistance } from './distance'

/*
 * Misheard names, checked against lists of common Indian names
 * (./names/). Indian names have several correct spellings, so the rule is:
 * fix only when sure, otherwise suggest.
 *
 *   - A listed spelling is kept.
 *   - An English word close to a listed name is a mishearing, and fixed:
 *     "Venue" → Venu. So are two words that join into one: "Our June" → Arjun.
 *   - Any other near miss is kept as heard, with the listed spellings
 *     suggested: "Shreja" → did you mean Sreeja?
 *   - Unknown names, and names of three letters or fewer, are left alone.
 */

type Entry = { spellings: string[]; rank: number; surname: boolean }

export type NameData = {
  /** Lower-case spelling → its entry. */
  bySpelling: Map<string, Entry>
  /** Every entry with its sound keys. */
  keyed: { entry: Entry; keys: string[] }[]
  english: Set<string>
}

export type NameCheck = {
  value: string
  /** Whole values to offer instead, best first. */
  suggestions: string[]
  /** What was heard, if the value was changed. */
  fixed: string | null
  /** Every word of the value is a listed name. */
  known: boolean
}

/**
 * A sound key for Indian names written in English letters, so spellings
 * that sound alike match: Sreeja/Shreeja → "sreja", Venu/Venoo/Venue → "venu".
 */
export function nameKey(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z]/g, '')
  w = w
    .replace(/ph/g, 'f')
    .replace(/sch/g, 's')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'C')
    .replace(/([tdbkgj])h/g, '$1')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c/g, 'k')
    .replace(/C/g, 'c')
    .replace(/q/g, 'k')
    .replace(/x/g, 'ks')
    .replace(/z/g, 'j')
    .replace(/w/g, 'v')
    .replace(/ee|ie|ii|ea/g, 'i')
    .replace(/oo|ou|uu|ue/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/(?<=[a-z]{2})y$/, 'i')
    .replace(/ey$/, 'i')
  // A silent final "e" ("June" → "jun"), and a final "h" after a vowel.
  if (w.length > 3) w = w.replace(/(?<=[^aeiou])e$/, '').replace(/(?<=[aeiou])h$/, '')
  return w.replace(/(.)\1+/g, '$1')
}

function parseList(text: string, surname: boolean, into: Entry[]) {
  for (const line of text.split('\n')) {
    if (line.trim().startsWith('#')) continue
    for (const group of line.split(',')) {
      const spellings = group
        .split('/')
        .map((s) => s.trim())
        .filter(Boolean)
      if (spellings.length) into.push({ spellings, rank: into.length, surname })
    }
  }
}

/** Build the lookup tables from list text (see ./names/). */
export function buildNameData(firstNames: string, surnames: string, englishWords: string): NameData {
  const entries: Entry[] = []
  parseList(firstNames, false, entries)
  parseList(surnames, true, entries)
  const bySpelling = new Map<string, Entry>()
  for (const e of entries) {
    for (const s of e.spellings) if (!bySpelling.has(s.toLowerCase())) bySpelling.set(s.toLowerCase(), e)
  }
  const english = new Set<string>()
  for (const line of englishWords.split('\n')) {
    if (line.trim().startsWith('#')) continue
    for (const w of line.split(',')) {
      const word = w.trim().toLowerCase()
      if (word.length > 3 && !bySpelling.has(word)) english.add(word)
    }
  }
  const keyed = entries.map((entry) => ({ entry, keys: [...new Set(entry.spellings.map(nameKey))] }))
  return { bySpelling, keyed, english }
}

let loading: Promise<NameData> | null = null

/** The name lists, loaded the first time they're needed (their own chunk in a build). */
export function loadNameData(): Promise<NameData> {
  loading ??= Promise.all([
    import('./names/firstNames'),
    import('./names/surnames'),
    import('./names/englishWords'),
  ]).then(([f, s, e]) => buildNameData(f.default, s.default, e.default))
  return loading
}

const isListed = (word: string, data: NameData) => data.bySpelling.has(word.toLowerCase())

/** How many key edits still count as close, by the listed name's key length. */
const reach = (key: string) => (key.length >= 7 ? 2 : key.length >= 4 ? 1 : 0)

type Match = { entry: Entry; d: number }

/** Listed names that sound like `word`, closest and most common first. */
function matches(word: string, field: FieldName, data: NameData): Match[] {
  const key = nameKey(word)
  const out: Match[] = []
  for (const { entry, keys } of data.keyed) {
    const d = Math.min(...keys.map((k) => (Math.abs(k.length - key.length) > 2 ? 9 : editDistance(key, k))))
    if (d <= reach(keys[0])) out.push({ entry, d })
  }
  // Prefer the list for the field: surnames for the last name.
  const wantSurname = field === 'lastName'
  return out.sort(
    (a, b) =>
      a.d - b.d ||
      Number(a.entry.surname !== wantSurname) - Number(b.entry.surname !== wantSurname) ||
      a.entry.rank - b.entry.rank,
  )
}

/** One spelling per name, so "Sreeja / Shreeja" isn't offered as two names. */
const distinct = (ms: Match[]) => [...new Map(ms.map((m) => [m.entry.spellings[0], m])).values()]

/**
 * Names worth offering: the closest ones only (a variant with the same sound
 * beats a near miss), starting with the same sound as what was heard if any
 * do ("Pilla" → Pillai, not Leela).
 */
function closest(word: string, ms: Match[]): Match[] {
  const best = distinct(ms)
  if (!best.length) return []
  const group = best.filter((m) => m.d === best[0].d)
  const first = nameKey(word)[0]
  const same = group.filter((m) => nameKey(m.entry.spellings[0])[0] === first)
  return same.length ? same : group
}

/**
 * A sure replacement: exactly one closest name, within `maxD` sound edits
 * (and one edit only on a key of 5+ letters).
 */
function sureMatch(word: string, ms: Match[], maxD: 0 | 1): string | null {
  const group = closest(word, ms)
  if (group.length !== 1) return null
  const [m] = group
  const ok = m.d === 0 || (m.d <= maxD && nameKey(m.entry.spellings[0]).length >= 5)
  return ok ? m.entry.spellings[0] : null
}

/** Check a name field's value against the lists. */
export function checkName(value: string, field: FieldName, data: NameData): NameCheck {
  let words = value.split(/\s+/).filter(Boolean)
  const heard = value
  let suggestions: string[] = []
  let changed = false

  // "Our June" → Arjun: two words that aren't names but join into one.
  for (let i = 0; i + 1 < words.length; i++) {
    const [a, b] = [words[i], words[i + 1]]
    if (isListed(a, data) || isListed(b, data)) continue
    if (!data.english.has(a.toLowerCase()) && !data.english.has(b.toLowerCase())) continue
    const sure = sureMatch(a + b, matches(a + b, field, data), 1)
    if (sure) {
      words.splice(i, 2, sure)
      changed = true
    }
  }

  words = words.map((word, i) => {
    if (word.length <= 3 || isListed(word, data) || !/^\p{L}+$/u.test(word)) return word
    const ms = matches(word, field, data)
    if (!ms.length) return word
    // An English word that sounds exactly like a name: "Venue" → Venu.
    const english = data.english.has(word.toLowerCase())
    const sure = english ? sureMatch(word, ms, 0) : null
    if (sure) {
      changed = true
      return sure
    }
    // Suggest for the first doubtful word only, up to three names.
    if (!suggestions.length) {
      suggestions = closest(word, ms)
        .slice(0, 3)
        .map((m) => [...words.slice(0, i), m.entry.spellings[0], ...words.slice(i + 1)].join(' '))
    }
    return word
  })

  const result = words.join(' ')
  // Suggestions were built before later words were fixed; rebuild them on the result.
  if (changed && suggestions.length) {
    const again = checkName(result, field, data)
    suggestions = again.suggestions
  }
  return {
    value: result,
    suggestions: suggestions.filter((s) => s !== result),
    fixed: changed ? heard : null,
    known: words.length > 0 && words.every((w) => isListed(w, data)),
  }
}
