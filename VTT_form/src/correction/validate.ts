import type { FieldName } from '../voiceParser'

/*
 * Checks on a field's value after parsing. A value that fails isn't thrown
 * away: it's marked uncertain, so the correction engine knows to ask the
 * local LLM (when enabled) for a second opinion.
 */

// Email providers people here mostly use. A domain one or two letters off
// one of these is almost always a mishearing ("gmial.com", "gmail.con").
const KNOWN_DOMAINS = [
  'gmail.com',
  'yahoo.com',
  'yahoo.co.in',
  'hotmail.com',
  'outlook.com',
  'icloud.com',
  'rediffmail.com',
]

const EMAIL_RE = /^[a-z0-9](?:[a-z0-9._%+-]*[a-z0-9])?@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  return prev[b.length]
}

/** "venu@gmial.com" → "venu@gmail.com". Leaves other domains alone. */
export function fixEmailDomain(email: string): string {
  const at = email.lastIndexOf('@')
  if (at < 0) return email
  const domain = email.slice(at + 1)
  if (KNOWN_DOMAINS.includes(domain)) return email
  let best: { domain: string; d: number } | null = null
  for (const known of KNOWN_DOMAINS) {
    const d = editDistance(domain, known)
    if (!best || d < best.d) best = { domain: known, d }
  }
  // More than one edit on a short domain could be a different real one.
  const allowed = domain.length >= 9 ? 2 : domain.length >= 7 ? 1 : 0
  return best && best.d <= allowed ? `${email.slice(0, at + 1)}${best.domain}` : email
}

export type Check = { value: string; problem: string | null }

/**
 * Tidy a parsed value where that's safe (email domains), and say what's
 * wrong with it, if anything.
 */
export function checkValue(field: FieldName, value: string, today = new Date()): Check {
  const ok = (v: string): Check => ({ value: v, problem: null })
  const bad = (v: string, problem: string): Check => ({ value: v, problem })
  switch (field) {
    case 'firstName':
    case 'lastName': {
      if (!value) return bad(value, 'empty')
      if (!/^\p{L}[\p{L}\p{M}' .-]*$/u.test(value)) return bad(value, 'not only letters')
      if (value.split(/\s+/).length > 3) return bad(value, 'too many words for a name')
      return ok(value)
    }
    case 'email': {
      const fixed = fixEmailDomain(value.toLowerCase())
      return EMAIL_RE.test(fixed) ? ok(fixed) : bad(value, 'not an email address')
    }
    case 'phone': {
      const digits = value.replace(/\D/g, '')
      const indian =
        digits.length === 10 ||
        (digits.length === 11 && digits.startsWith('0')) ||
        (digits.length === 12 && digits.startsWith('91'))
      const international = value.startsWith('+') && digits.length >= 8 && digits.length <= 15
      return indian || international ? ok(value) : bad(value, `${digits.length} digits`)
    }
    case 'dateOfBirth': {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
      if (!m) return bad(value, 'not a date')
      const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
      const age = (today.getTime() - date.getTime()) / (365.25 * 24 * 3600 * 1000)
      return age >= 0 && age <= 120 ? ok(value) : bad(value, 'not a plausible birth date')
    }
    case 'address':
      return value.trim() ? ok(value) : bad(value, 'empty')
  }
}

const nameWords = (names: string[]) => [
  ...new Set(
    names.flatMap((n) => n.toLowerCase().split(/[\s.'-]+/)).filter((w) => /^[a-z]{2,}$/.test(w)),
  ),
]

/** One or two letters off a name, by length; short names must match exactly. */
const nearName = (word: string, words: string[]) =>
  words.some((w) => editDistance(word, w) <= (w.length >= 9 ? 2 : w.length >= 5 ? 1 : 0))

/**
 * The parser takes only the word just before "at" ("contact venu at …"
 * shouldn't give "contactvenu"), so "venu gopal at gmail dot com" gives
 * gopal@gmail.com. Names said just before it are part of the email too:
 * with Venu Gopal in the form, that becomes venugopal@gmail.com.
 */
export function addNameWordsToEmail(email: string, text: string, names: string[]): string {
  const at = email.indexOf('@')
  const words = nameWords(names)
  if (at <= 0 || !words.length) return email
  const local = email.slice(0, at)
  const tokens = text
    .toLowerCase()
    .replace(/@/g, ' at ')
    .split(/\s+/)
    .map((t) => t.replace(/[^a-z0-9._-]/g, ''))
    .filter(Boolean)
  for (let k = tokens.length - 1; k > 0; k--) {
    if (tokens[k] !== 'at' || !local.endsWith(tokens[k - 1])) continue
    const before: string[] = []
    for (let j = k - 2; j >= 0 && before.length < 3; j--) {
      const t = tokens[j]
      // A name, or a name's initial ("v gopal at …").
      const initial = t.length === 1 && words.some((w) => w[0] === t)
      if (!/^[a-z]+$/.test(t) || !(initial || nearName(t, words))) break
      before.unshift(t)
    }
    // Only when the email doesn't already start with them.
    const joined = before.join('')
    if (joined && !local.startsWith(joined)) return joined + email
    return email
  }
  return email
}

/** Every way to write up to 3 of the names in one email part: "venugopal", "vgopal", "gopalvenu". */
function nameSpellings(words: string[]): string[] {
  const out = new Set<string>()
  const walk = (used: number[], text: string, full: number) => {
    if (full > 0) out.add(text)
    if (used.length === 3) return
    words.forEach((w, i) => {
      if (used.includes(i)) return
      walk([...used, i], text + w, full + 1)
      walk([...used, i], text + w[0], full)
    })
  }
  walk([], '', 0)
  return [...out]
}

/**
 * Whisper often gets a name right in the name fields but slightly wrong in
 * the email ("venugopaal@gmail.com" for Venu Gopal). Each part of the
 * email's local part that is one or two letters off the names already in
 * the form is spelled the way the names are. Short names need an exact
 * match ("venus" stays "venus" for Venu), and a near miss that matches two
 * spellings equally well is left alone.
 */
export function matchEmailToNames(email: string, names: string[]): string {
  const at = email.indexOf('@')
  if (at <= 0) return email
  const words = nameWords(names)
  if (!words.length) return email
  const spellings = nameSpellings(words)

  const local = email
    .slice(0, at)
    .split(/([._-])/)
    .map((part) => {
      const m = /^([a-z]{4,})(\d*)$/.exec(part)
      if (!m) return part
      const [, letters, digits] = m
      let best: { text: string; d: number } | null = null
      let tie = false
      for (const s of spellings) {
        const d = editDistance(letters, s)
        if (!best || d < best.d) {
          best = { text: s, d }
          tie = false
        } else if (d === best.d && s !== best.text) tie = true
      }
      if (!best || best.d === 0 || tie) return part
      const allowed = best.text.length >= 9 ? 2 : best.text.length >= 5 ? 1 : 0
      return best.d <= allowed ? best.text + digits : part
    })
    .join('')
  return local + email.slice(at)
}
