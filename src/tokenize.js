const TokenTypes = require('./TokenTypes')
const createToken = require('./createToken')
const reservedWords = require('./reserved')

const {
  LEFT_PAREN,
  RIGHT_PAREN,
  LEFT_SQUARE,
  RIGHT_SQUARE,
  COMMA,
  SLASH,
  MINUS,
  PLUS,
  STAR,
  STAR_STAR,
  EQUAL,
  LESS,
  GREATER,
  BANG_EQUAL,
  EQUAL_EQUAL,
  LESS_EQUAL,
  GREATER_EQUAL,
  STRING,
  NUMBER,
  IDENTIFIER,
  EOF,
  COLON,
  PIPE,
  MAP,
  REDUCE,
  FILTER,
  CARET,
  MODULO,
  PLUS_PLUS
} = TokenTypes

// Keywords hashed by first char code and length; waray and while share a slot, so a slot
// holds a short chain. Each entry also stores its spelling code (below), so a candidate
// is confirmed with one number comparison, and keyword tokens never slice the source.
const MAX_KEYWORD_LENGTH = Math.max(...Object.keys(reservedWords).map(word => word.length))
const keywordSlot = (firstCode, length) => firstCode * (MAX_KEYWORD_LENGTH + 1) + length

// A word's spelling code reads its ASCII chars as base-128 digits. Up to 7 chars this is
// exact in a double (49 bits < 53), so two words of the same length are equal exactly
// when their codes are. The scanner computes it while it walks over the word.
const spellingCode = word => {
  let code = 0
  for (let i = 0; i < word.length; i++) code = code * 128 + word.charCodeAt(i)
  return code
}
if (MAX_KEYWORD_LENGTH > 7) throw new Error('keyword spelling codes are only exact up to 7 chars')

const keywordSlots = []
for (const word of Object.keys(reservedWords)) {
  const slot = keywordSlot(word.charCodeAt(0), word.length)
  keywordSlots[slot] = { word, type: reservedWords[word], code: spellingCode(word), next: keywordSlots[slot] }
}

// Returns the keyword entry ({word, type}) of the given length and spelling code, if any.
const findKeyword = (firstCode, length, code) => {
  if (length > MAX_KEYWORD_LENGTH) return undefined
  for (let k = keywordSlots[keywordSlot(firstCode, length)]; k !== undefined; k = k.next) {
    if (k.code === code) return k
  }
  return undefined
}

// Character classes for the ASCII range, indexed by char code.
const OTHER = 0, ALPHA = 1, DIGIT = 2
const charClass = new Uint8Array(128)
for (let c = 48; c <= 57; c++) charClass[c] = DIGIT                 // 0-9
for (let c = 65; c <= 90; c++) charClass[c] = ALPHA                 // A-Z
for (let c = 97; c <= 122; c++) charClass[c] = ALPHA                // a-z
charClass[95] = ALPHA                                               // _

// Non-ASCII chars and NaN (charCodeAt past the end) have class OTHER. Guarding the
// index keeps the typed-array reads in bounds, which keeps them on V8's fast path.
const classOf = c => c < 128 ? charClass[c] : OTHER
const isDigitCode = c => classOf(c) === DIGIT
const isAlphaNumericCode = c => classOf(c) !== OTHER

// A thrown string, like every scan error; c is the offending char.
const unexpected = (c, line) => {
  throw `"Dafuq is this doing here: ${c}" sa may linya: ${line}.`
}

// All scanner state lives in locals of this one function, with no inner closures:
// state captured by a closure would live in a heap context, and every current++
// would become a memory store instead of a register update.
const tokenize = source => {
  const sourceLength = source.length
  // Pre-sized (a source of n chars has at most n + 1 tokens, EOF included) so the array
  // never grows and copies itself; the unused tail is trimmed off at the end.
  const tokens = new Array(sourceLength + 1)
  let count = 0
  let start = 0, current = 0, line = 1

  // charCodeAt past the end is NaN, which matches no case or class.
  while (current < sourceLength) {
    start = current
    const c = source.charCodeAt(current++)

    // Fixed-spelling tokens use a constant lexeme instead of slicing the source.
    switch (c) {
      case 32: case 13: case 9: case 12: case 11: case 0xA0: case 0xFEFF: break    // whitespace
      case 10: line++; break                                                       // \n
      case 40: tokens[count++] = createToken(LEFT_PAREN, '(', null, line); break   // (
      case 41: tokens[count++] = createToken(RIGHT_PAREN, ')', null, line); break  // )
      case 91: tokens[count++] = createToken(LEFT_SQUARE, '[', null, line); break  // [
      case 93: tokens[count++] = createToken(RIGHT_SQUARE, ']', null, line); break // ]
      case 44: tokens[count++] = createToken(COMMA, ',', null, line); break        // ,
      case 47: tokens[count++] = createToken(SLASH, '/', null, line); break        // /
      case 37: tokens[count++] = createToken(MODULO, '%', null, line); break       // %
      case 58: tokens[count++] = createToken(COLON, ':', null, line); break        // :
      case 94: tokens[count++] = createToken(CARET, '^', null, line); break        // ^
      case 45: // -  or  ->
        if (source.charCodeAt(current) === 62) { current++; tokens[count++] = createToken(FILTER, '->', null, line) }
        else tokens[count++] = createToken(MINUS, '-', null, line)
        break
      case 43: // +  or  ++
        if (source.charCodeAt(current) === 43) { current++; tokens[count++] = createToken(PLUS_PLUS, '++', null, line) }
        else tokens[count++] = createToken(PLUS, '+', null, line)
        break
      case 42: // *  or  **
        if (source.charCodeAt(current) === 42) { current++; tokens[count++] = createToken(STAR_STAR, '**', null, line) }
        else tokens[count++] = createToken(STAR, '*', null, line)
        break
      case 60: // <  or  <=
        if (source.charCodeAt(current) === 61) { current++; tokens[count++] = createToken(LESS_EQUAL, '<=', null, line) }
        else tokens[count++] = createToken(LESS, '<', null, line)
        break
      case 61: { // =  ==  =>
        const next = source.charCodeAt(current)
        if (next === 61) { current++; tokens[count++] = createToken(EQUAL_EQUAL, '==', null, line) }
        else if (next === 62) { current++; tokens[count++] = createToken(MAP, '=>', null, line) }
        else tokens[count++] = createToken(EQUAL, '=', null, line)
        break
      }
      case 62: { // >  >=  >>
        const next = source.charCodeAt(current)
        if (next === 61) { current++; tokens[count++] = createToken(GREATER_EQUAL, '>=', null, line) }
        else if (next === 62) { current++; tokens[count++] = createToken(REDUCE, '>>', null, line) }
        else tokens[count++] = createToken(GREATER, '>', null, line)
        break
      }
      case 33: // != (a lone ! is an error)
        if (source.charCodeAt(current) !== 61) unexpected('!', line)
        current++
        tokens[count++] = createToken(BANG_EQUAL, '!=', null, line)
        break
      case 124: // |> (a lone | is an error)
        if (source.charCodeAt(current) !== 62) unexpected('|', line)
        current++
        tokens[count++] = createToken(PIPE, '|>', null, line)
        break
      case 35: { // # comment runs to the end of the line; the \n itself is scanned next
        const eol = source.indexOf('\n', current)
        current = eol === -1 ? sourceLength : eol
        break
      }
      case 34: { // "string"
        const startLine = line
        const close = source.indexOf('"', current)
        // Unterminated string.
        if (close === -1) throw `"Unterminated string." sa may linya: ${startLine}.`
        // Strings may span lines; the token gets the line of its closing quote.
        for (let nl = source.indexOf('\n', current); nl !== -1 && nl < close; nl = source.indexOf('\n', nl + 1)) line++
        current = close + 1
        // The lexeme keeps the quotes; the literal trims them.
        tokens[count++] = createToken(STRING, source.substring(start, current), source.substring(start + 1, close), line)
        break
      }
      default:
        if (isDigitCode(c)) {
          while (isDigitCode(source.charCodeAt(current))) current++
          // A fractional part needs at least one digit after the ".".
          if (source.charCodeAt(current) === 46 && isDigitCode(source.charCodeAt(current + 1))) {
            current += 2
            while (isDigitCode(source.charCodeAt(current))) current++
          }
          const text = source.substring(start, current)
          tokens[count++] = createToken(NUMBER, text, parseFloat(text), line)
        } else if (classOf(c) === ALPHA) {
          // Past 7 chars the code loses precision, but no keyword is that long.
          let code = c
          for (let d = source.charCodeAt(current); isAlphaNumericCode(d); d = source.charCodeAt(++current)) code = code * 128 + d
          const keyword = findKeyword(c, current - start, code)
          if (keyword !== undefined) {
            tokens[count++] = createToken(keyword.type, keyword.word, keyword.word, line)
          } else {
            const text = source.substring(start, current)
            tokens[count++] = createToken(IDENTIFIER, text, text, line)
          }
        } else {
          unexpected(source.charAt(start), line)
        }
        break
    }
  }

  // EOF's lexeme is whatever the last scan step consumed (a token, whitespace or a
  // comment), as in the original scanner; it is the empty string for empty input.
  tokens[count++] = createToken(EOF, source.substring(start, current), null, line)

  tokens.length = count
  return tokens
}

module.exports = tokenize
