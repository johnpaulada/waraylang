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
  POUND,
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
  NIL,
  EOF,
  COLON,
  END,
  PIPE,
  MAP,
  REDUCE,
  FILTER,
  CARET,
  MODULO,
  PLUS_PLUS
} = TokenTypes

const tokenize = source => {
    const sourceLength = source.length
    const tokens = []
    let start = 0, current = 0, line = 1

    const isAtEnd = () => current >= sourceLength
    const advance = () => source.charAt(current++)
    const peek = () => isAtEnd() ? '\0' : source.charAt(current)
    const peekNext = () => current + 1 >= sourceLength ? '\0' : source.charAt(current + 1)
    const isDigit = c => c >= '0' && c <= '9'
    const isAlpha = c => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'
    const isAlphaNumeric = c => isAlpha(c) || isDigit(c);

    const match = expected => {
      if (isAtEnd()) return false;
      if (source.charAt(current) != expected) return false;
      current++;

      return true;
    }

    const addToken = (type, literal = null) => {
        const text = source.substring(start, current)
        tokens.push(createToken(type, text, literal, line))
    }

    const string = () => {
      const startLine = line
      while (peek() != '"' && !isAtEnd()) {
        if (peek() == '\n') line++;
        advance();
      }
  
      // Unterminated string.
      if (isAtEnd()) {
        throw `"Unterminated string." sa may linya: ${startLine}.`
      }
  
      // The closing ".
      advance();
  
      // Trim the surrounding quotes.
      const value = source.substring(start + 1, current - 1);
      addToken(STRING, value);
    }

    const number = () => {
      while (isDigit(peek())) advance();
  
      // Look for a fractional part.
      if (peek() == '.' && isDigit(peekNext())) {
        // Consume the "."
        advance();
  
        while (isDigit(peek())) advance();
      }
  
      addToken(NUMBER, parseFloat(source.substring(start, current)));
    }

    const identifier = () => {
      while (isAlphaNumeric(peek())) advance();
      const text = source.substring(start, current);
      addToken(Object.hasOwn(reservedWords, text) ? reservedWords[text] : IDENTIFIER, text);
    }

    const doEqual = () => match('=') ? EQUAL_EQUAL : match('>') ? MAP : EQUAL

    const doGreater = () => match('=') ? GREATER_EQUAL : match('>') ? REDUCE : GREATER

    const unexpected = c => { throw `"Dafuq is this doing here: ${c}" sa may linya: ${line}.` }

    const scanToken = () => {
        const c = advance()

        switch (c) {
            case '(': addToken(LEFT_PAREN); break;
            case ')': addToken(RIGHT_PAREN); break;
            case '[': addToken(LEFT_SQUARE); break;
            case ']': addToken(RIGHT_SQUARE); break;
            case ',': addToken(COMMA); break;
            case '/': addToken(SLASH); break;
            case '%': addToken(MODULO); break;
            case '-': addToken(match('>') ? FILTER : MINUS); break;
            case '+': addToken(match('+') ? PLUS_PLUS : PLUS); break;
            case ':': addToken(COLON); break;
            case '^': addToken(CARET); break;
            case '*': addToken(match('*') ? STAR_STAR : STAR); break;
            case '!': if (match('=')) addToken(BANG_EQUAL); else unexpected(c); break;
            case '=': addToken(doEqual()); break;
            case '<': addToken(match('=') ? LESS_EQUAL : LESS); break;
            case '>': addToken(doGreater()); break;
            case '|': if (match('>')) addToken(PIPE); else unexpected(c); break;
            case '#': while (peek() != '\n' && !isAtEnd()) advance(); break;
            case ' ': case '\r': case '\t': case '\f': case '\v': case '\u00A0': case '\uFEFF': break;
            case '\n': line++; break;
            case '"': string(); break;
            default:
              if (isDigit(c)) number();
              else if (isAlpha(c)) identifier();
              else unexpected(c);
              break;
        }
    }

    while (!isAtEnd()) {
        start = current
        scanToken()
    }

    addToken(EOF)

    return tokens
}

module.exports = tokenize