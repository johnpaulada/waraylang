// Tokens are class instances rather than object literals. V8 tracks object literals with
// allocation sites and may decide to pretenure them (allocate them straight in old space),
// which made tokenizing ~20% slower when it happened; `new` has no such site.
// Every token has the same four fields in the same order, so all tokens share one hidden
// class and property reads on them stay monomorphic.
class Token {
  constructor(type, lexeme, literal, line) {
    this.type = type
    this.lexeme = lexeme
    this.literal = literal
    this.line = line
  }

  // A prototype method (as the original per-token closure did, minus the closure), so
  // the four own fields and the shared hidden class stay as they are.
  toString() {
    return `${this.lexeme} ${this.literal}`
  }
}

const createToken = (type, lexeme, literal, line) => new Token(type, lexeme, literal, line)

module.exports = createToken
