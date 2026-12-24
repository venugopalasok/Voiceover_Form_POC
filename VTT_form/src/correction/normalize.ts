/*
 * Rule-based fixes for what Whisper writes, run on every phrase before the
 * parser (src/voiceParser.ts) sees it. Each fix targets a way of speaking
 * the parser doesn't expect: Indian-English "at the rate" for @, email
 * domains split into words, letter names in a spelling ("double you" for
 * W), and numbers said in pairs ("ninety eight forty seven").
 */

/** Spoken phrases rewritten to the form the parser understands. */
const PHRASES: [RegExp, string][] = [
  // "venu at the rate gmail dot com", common in Indian English.
  [/\bat the rate(?: of)?\b/gi, 'at'],
  [/\bat the rate sign\b/gi, 'at'],
  // Email domains Whisper splits or respells.
  [/\b(?:g|gee|jee|ji)[\s-]?mail\b/gi, 'gmail'],
  [/\bhot[\s-]mail\b/gi, 'hotmail'],
  [/\bout[\s-]look\b/gi, 'outlook'],
  [/\bya[\s-]hoo\b/gi, 'yahoo'],
  [/\bredif+[\s-]?mail\b/gi, 'rediffmail'],
  [/\bi[\s-]cloud\b/gi, 'icloud'],
  [/\bdot\s+co\s+dot\s+in\b/gi, 'dot co dot in'],
  [/\bfull ?stop\b/gi, 'dot'],
]

/* ------------------------------------------------------- letter names */

// Letter names Whisper writes when someone spells: "V, E, N, you".
const LETTER_NAMES: Record<string, string> = {
  ay: 'A', bee: 'B', be: 'B', see: 'C', cee: 'C', sea: 'C', dee: 'D', ee: 'E',
  ef: 'F', eff: 'F', gee: 'G', jee: 'G', aitch: 'H', haitch: 'H', eye: 'I',
  jay: 'J', kay: 'K', el: 'L', ell: 'L', em: 'M', en: 'N', pee: 'P', pea: 'P',
  cue: 'Q', queue: 'Q', ar: 'R', are: 'R', ess: 'S', tee: 'T', tea: 'T',
  you: 'U', yu: 'U', vee: 'V', ex: 'X', why: 'Y', zed: 'Z', zee: 'Z',
}

/**
 * Inside a spelling, turn letter names into letters: "V, E, N, you" →
 * "V, E, N, U", "double you, A, L, T, E, R" → "W, A, L, T, E, R". A run
 * needs at least three letters, two of them plain single letters, so
 * ordinary words like "see you" are left alone.
 */
function fixLetterNames(text: string): string {
  const joined = text.replace(/\bdouble[\s-]+(?:you|u)\b/gi, 'W')
  const tokens = [...joined.matchAll(/[^\s,-]+|[\s,-]+/g)].map((m) => m[0])
  const isGap = (t: string) => /^[\s,-]+$/.test(t)
  const core = (t: string) => t.replace(/[.!?;:]+$/, '')
  const kindOf = (t: string) => {
    const c = core(t)
    if (/^[A-Za-z]$/.test(c)) return 'letter'
    if (LETTER_NAMES[c.toLowerCase()]) return 'name'
    return null
  }

  const out = [...tokens]
  for (let i = 0; i < tokens.length; ) {
    if (isGap(tokens[i]) || !kindOf(tokens[i])) {
      i++
      continue
    }
    // Collect a run of letters and letter names separated by spaces,
    // commas or hyphens. A full stop ends it.
    const run: number[] = []
    let j = i
    while (j < tokens.length) {
      if (isGap(tokens[j])) {
        j++
        continue
      }
      if (!kindOf(tokens[j])) break
      run.push(j)
      const stops = /[.!?;:]$/.test(tokens[j])
      j++
      if (stops) break
    }
    const plain = run.filter((k) => kindOf(tokens[k]) === 'letter').length
    if (run.length >= 3 && plain >= 2) {
      for (const k of run) {
        if (kindOf(tokens[k]) === 'name') {
          const c = core(tokens[k])
          out[k] = LETTER_NAMES[c.toLowerCase()] + tokens[k].slice(c.length)
        }
      }
    }
    i = j
  }
  return out.join('')
}

/* ------------------------------------------------------------ numbers */

const UNITS: Record<string, number> = {
  zero: 0, oh: 0, o: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9,
}
const TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
}
const TENS: Record<string, number> = {
  twenty: 2, thirty: 3, forty: 4, fourty: 4, fifty: 5, sixty: 6, seventy: 7,
  eighty: 8, ninety: 9,
}

/**
 * Turn a run of spoken numbers into digits: "nine eight four seven one
 * two three four five six" → "9847123456", "ninety eight forty seven" →
 * "9847", "nineteen eighty five" → "1985". Only runs of three or more
 * number words, or ones that make at least four digits, are changed, so
 * "twenty first" or "flat two" stay as they are for the date and address
 * parsers.
 */
export function spokenNumbersToDigits(text: string): string {
  const tokens = [...text.matchAll(/\S+/g)]
  type Tok = { start: number; end: number; digits: string; words: number; tail: string }
  const toks: (Tok | null)[] = []
  for (let i = 0; i < tokens.length; i++) {
    const raw = tokens[i][0]
    const word = raw.toLowerCase().replace(/[,.;:!?]+$/, '')
    const tail = raw.slice(word.length)
    const start = tokens[i].index
    const next = tokens[i + 1]?.[0].toLowerCase().replace(/[,.;:!?]+$/, '')
    let digits: string | null = null
    let span = 1
    if (word in TENS) {
      // "ninety eight" is one pair; "ninety" alone is 90.
      if (next && next in UNITS && next !== 'oh' && next !== 'o' && next !== 'zero' && !tail) {
        digits = `${TENS[word]}${UNITS[next]}`
        span = 2
      } else digits = `${TENS[word]}0`
    } else if (word in TEENS) digits = String(TEENS[word])
    else if (word in UNITS) digits = String(UNITS[word])
    else if ((word === 'double' || word === 'triple') && next && next in UNITS) {
      digits = String(UNITS[next]).repeat(word === 'double' ? 2 : 3)
      span = 2
    } else if (/^\d+$/.test(word)) digits = word
    if (digits === null) {
      toks.push(null)
      continue
    }
    const last = tokens[i + span - 1]
    const lastWord = last[0].toLowerCase().replace(/[,.;:!?]+$/, '')
    toks.push({
      start,
      end: last.index + lastWord.length,
      digits,
      words: /^\d+$/.test(word) ? 0 : span,
      tail: last[0].slice(lastWord.length),
    })
    i += span - 1
  }

  let out = ''
  let pos = 0
  for (let i = 0; i < toks.length; ) {
    const t = toks[i]
    if (!t) {
      i++
      continue
    }
    // A run: consecutive number tokens, ended by punctuation after one.
    const run: Tok[] = [t]
    let j = i + 1
    while (!run[run.length - 1].tail && j < toks.length && toks[j]) {
      run.push(toks[j]!)
      j++
    }
    const words = run.reduce((n, r) => n + r.words, 0)
    const digits = run.map((r) => r.digits).join('')
    const loneOh = run.length === 1 || run.every((r) => r.digits === '0')
    if (words > 0 && !loneOh && (run.length >= 3 || digits.length >= 4)) {
      const last = run[run.length - 1]
      out += text.slice(pos, run[0].start) + digits
      pos = last.end
    }
    i = j
  }
  return out + text.slice(pos)
}

/** All the rule-based fixes, in order. */
export function normalizeTranscript(text: string): string {
  let out = text
  for (const [re, to] of PHRASES) out = out.replace(re, to)
  out = fixLetterNames(out)
  out = spokenNumbersToDigits(out)
  return out
}
