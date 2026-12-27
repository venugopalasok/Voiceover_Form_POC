import type { FieldName } from '../voiceParser'

/*
 * The LLM may "helpfully" invent a value. Before one is used, check that
 * it was actually said: every part of it must appear, give or take a
 * letter or two, in what Whisper heard.
 */

/** Letters and digits only, lower case: "Venu Gopal, 98470" → "venugopal98470". */
export const alnum = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/**
 * The fewest edits that turn `pattern` into some substring of `text`
 * (approximate substring matching).
 */
export function substringDistance(pattern: string, text: string): number {
  // Matching may start anywhere in text, so row 0 is all zeros.
  let prev = new Array<number>(text.length + 1).fill(0)
  for (let i = 1; i <= pattern.length; i++) {
    const cur = [i]
    for (let j = 1; j <= text.length; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (pattern[i - 1] === text[j - 1] ? 0 : 1),
      )
    }
    prev = cur
  }
  return Math.min(...prev)
}

const MONTHS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
]

/**
 * True if `value` for `field` can be found in any of `heard` (the raw
 * transcript and its cleaned-up versions).
 */
export function isGrounded(field: FieldName, value: string, heard: string[]): boolean {
  const views = heard.map(alnum)
  if (field === 'dateOfBirth') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
    if (!m) return false
    const [, year, month, day] = m
    const has = (part: string) => views.some((v) => v.includes(part))
    // A day or month number said on its own, not a digit inside "1990".
    const said = (n: number) => heard.some((h) => new RegExp(`(?<!\\d)0?${n}(?!\\d)`).test(h))
    // The year (or its last two digits), and the month by name or number.
    const yearSaid = has(year) || has(year.slice(2))
    const monthSaid = has(MONTHS[+month - 1]) || said(+month)
    return yearSaid && monthSaid && said(+day)
  }
  // Compare piece by piece: "venu.k@gmail.com" → venu, k, gmail, com.
  const parts = value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  if (!parts.length) return false
  return parts.every((part) => {
    // Short pieces must match exactly; longer ones may be off by a quarter.
    const allowed = part.length <= 3 ? 0 : Math.floor(part.length / 4)
    return views.some((v) => substringDistance(part, v) <= allowed)
  })
}
