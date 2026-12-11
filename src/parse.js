const {
  EOF,
  NIL,
  TRUE,
  FALSE,
  NUMBER,
  STAR,
  STAR_STAR,
  CARET,
  SLASH,
  PLUS,
  MINUS,
  GREATER_EQUAL,
  LESS_EQUAL,
  GREATER,
  LESS,
  AND,
  NOT,
  OR,
  EQUAL_EQUAL,
  BANG_EQUAL,
  EQUAL,
  STRING,
  LEFT_PAREN,
  RIGHT_PAREN,
  END,
  PRINT,
  IDENTIFIER,
  COLON,
  IF,
  ELSE,
  FUN,
  COMMA,
  RETURN,
  PIPE,
  LEFT_SQUARE,
  RIGHT_SQUARE,
  MAP,
  REDUCE,
  FILTER,
  MODULO,
  PLUS_PLUS
} = require('./TokenTypes')

const {
  createUnary,
  createBinary,
  createLiteral,
  createVariable,
  createGroup,
  createCall,
  createList
} = require('./ExpressionCreators')

const { VARIABLE } = require('./ExpressionTypes')

const {
  createPrint,
  createExpr,
  createIf,
  createFn,
  createReturn
} = require('./StatementCreators')

// Binary operator precedence, loosest to tightest. Every level is left-associative except
// exponentiation. One table lookup per token replaces a call per grammar level per operand
// (precedence climbing); the tree produced is the same as with one function per level.
const PIPING = 1,         // =>  >>  ->  |>
      CONCAT = 2,         // ++
      BOOLEAN = 3,        // ngan  o
      EQUALITY = 4,       // ==  !=
      COMPARISON = 5,     // >  >=  <  <=
      ADDITION = 6,       // +  -
      MULTIPLICATION = 7, // *  /  %
      EXPONENTIATION = 8  // ^  **

const binaryPrecedence = type => {
  switch (type) {
    // The tokens that usually end an operand come first: none of them is an operator,
    // and a switch on symbols compares the cases one by one.
    case END: case COMMA: case RIGHT_PAREN: case COLON: case RIGHT_SQUARE: return undefined
    case REDUCE: case MAP: case FILTER: case PIPE: return PIPING
    case PLUS_PLUS: return CONCAT
    case AND: case OR: return BOOLEAN
    case EQUAL_EQUAL: case BANG_EQUAL: return EQUALITY
    case GREATER: case GREATER_EQUAL: case LESS: case LESS_EQUAL: return COMPARISON
    case PLUS: case MINUS: return ADDITION
    case STAR: case SLASH: case MODULO: return MULTIPLICATION
    case CARET: case STAR_STAR: return EXPONENTIATION
    default: return undefined
  }
}

// Parser state. The parsing functions live at module level rather than as closures made
// inside parse(): V8 then sees each one as a single known function in a known context, so
// it can inline the small helpers (peek, match, ...) and the calls between grammar rules.
// Closures recreated on every parse() call defeat that and made parsing ~1.7x slower.
// parse() is not reentrant (nothing calls it recursively).
let tokens, current = 0, fnDepth = 0

// The token list always ends with EOF and EOF is never a type we look for, so comparing
// types directly needs no separate end-of-input guard and never runs past the end.
const peek     = () => tokens[current],
      previous = () => tokens[current - 1],
      eat      = () => tokens[current++],
      isAtEnd  = () => tokens[current].type === EOF,
      check    = type => tokens[current].type === type

const match = type => {
  if (tokens[current].type !== type) return false
  current++
  return true
}

const consume = (type, message) => {
  if (check(type)) return eat();

  // A missing token belongs to the line of the token before it, not to the next line (or EOF).
  throw `"${message}" sa may linya: ${(previous() || peek()).line}.`;
}

const primary = () => {
  const token = eat()

  switch (token.type) {
    case IDENTIFIER: return createVariable(token)
    case TRUE: return createLiteral(true)
    case FALSE: return createLiteral(false)
    case NIL: return createLiteral(null)
    case NUMBER:
    case STRING: return createLiteral(token.literal)

    case LEFT_PAREN: {
      const expr = expression()
      consume(RIGHT_PAREN, 'May kulang nga ")"')

      return createGroup(expr)
    }

    case LEFT_SQUARE: {
      const contents = []
      if (!check(RIGHT_SQUARE)) {
        do {
          contents.push(expression())
        } while(match(COMMA))
      }
      consume(RIGHT_SQUARE, `May kulang nga "]"`)

      return createList(contents)
    }
  }

  current--
  throw `"Waray expression" sa may linya: ${peek().line}.`
}

const finishCall = (expr) => {
  const line = previous().line
  const args = []
  if (!check(RIGHT_PAREN)) {
    do {
      args.push(expression());
    } while (match(COMMA));
  }

  consume(RIGHT_PAREN, 'May kulang nga ")"')

  return createCall(expr, args, line)
}

const call = () => {
  let expr = primary();

  while (match(LEFT_PAREN)) {
    expr = finishCall(expr);
  }

  return expr;
}

const unary = () => {
  const type = tokens[current].type
  if (type === MINUS || type === NOT) {
    const operator = eat()
    return createUnary(operator, unary())
  }

  return call()
}

// Parses a chain of binary operators whose precedence is at least minPrecedence.
const binary = minPrecedence => {
  let expr = unary()

  while (true) {
    const operator = tokens[current]
    const precedence = binaryPrecedence(operator.type)
    if (precedence === undefined || precedence < minPrecedence) return expr
    current++

    // Right-associative: 2 ^ 3 ^ 2 is 2 ^ (3 ^ 2).
    const right = binary(precedence === EXPONENTIATION ? precedence : precedence + 1)
    expr = createBinary(expr, operator, right)
  }
}

// Right-associative, and only a name can be assigned: a = b = 5 is a = (b = 5).
const assignment = () => {
  const expr = binary(PIPING)

  if (match(EQUAL)) {
    const operator = previous()
    if (expr.type !== VARIABLE) throw `"Sayop nga pag-gamit." sa may linya: ${operator.line}.`

    return createBinary(expr, operator, assignment())
  }

  return expr
}

const expression = assignment

const printStatement = () => {
  const expr = expression()
  consume(END, 'May kulang nga "tapos".')

  return createPrint(expr)
}

const returnStatement = () => {
  if (fnDepth === 0) throw `"Waray hirimuon nga babalikan" sa may linya: ${previous().line}.`
  const expr = expression()
  consume(END, 'May kulang nga "tapos".')

  return createReturn(expr)
}

const expressionStatement = () => {
  const expr = expression()
  consume(END, 'May kulang nga "tapos".')

  return createExpr(expr)
}

const ifStatement = () => {
  const line = previous().line
  const condition = expression()
  consume(COLON, 'May kulang nga ":"')

  // kun c: S [kundire: T] tapos — one tapos closes the whole kun.
  const body = bodyStatements(END, ELSE)
  if (previous().type !== ELSE) return createIf(condition, body, null, line)

  consume(COLON, 'May kulang nga ":"')

  return createIf(condition, body, bodyStatements(END), line)
}

const statement = () => {
  if (match(PRINT)) return printStatement()
  if (match(RETURN)) return returnStatement()
  if (match(IF)) return ifStatement()

  return expressionStatement()
}

// Parses statements until the ender (or the optional second ender), and consumes that ender.
const bodyStatements = (ender, otherEnder) => {
  const statements = []

  for (let type = peek().type; type !== ender && type !== otherEnder && type !== EOF; type = peek().type) {
    statements.push(declaration())
  }

  if (!match(ender) && !match(otherEnder)) throw `"May kulang nga panapos" sa may linya: ${previous().line}.`

  return statements
}

const functionDeclaration = () => {
  const functionName = consume(IDENTIFIER, 'Waray ngaran')
  consume(LEFT_PAREN, `Waray "(" kahuman han ngaran`)
  const params = []
  if (!check(RIGHT_PAREN)) {
    do {
      const param = consume(IDENTIFIER, 'May kulang nga ngaran')
      if (params.some(p => p.literal === param.literal)) throw `"Doble nga ngaran: ${param.literal}" sa may linya: ${param.line}.`
      params.push(param)
    } while(match(COMMA))
  }
  consume(RIGHT_PAREN, `Waray ")" kahuman han mga ngaran`)
  consume(COLON, `May kulang nga ":"`)
  // No try/finally needed: an error ends the whole parse, and parse() resets fnDepth.
  fnDepth++
  const body = bodyStatements(END)
  fnDepth--

  return createFn(functionName, params, body)
}

const declaration = () => {
  if (match(FUN)) return functionDeclaration()

  return statement();
}

const program = () => {
  const statements = []

  while(!isAtEnd()) {
    statements.push(declaration())
  }

  return statements
}

const parse = input => {
  tokens = input
  current = 0
  fnDepth = 0
  try {
    return program()
  } finally {
    tokens = undefined // don't keep the token list alive after parsing
  }
}

module.exports = parse
