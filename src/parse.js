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

const parse = tokens => {
  let current = 0,
      fnDepth = 0

  const peek     = () => tokens[current],
        previous = () => tokens[current - 1],
        eat      = () => tokens[current++],
        isAtEnd  = () => peek().type == EOF,
        check    = type => isAtEnd() ? false : peek().type == type

  const match = (...typesToMatch) => {
    if (typesToMatch.some(check)) {
      eat()
      return true
    } else {
      return false
    }
  }

  const consume = (type, message) => {
    if (check(type)) return eat();

    // A missing token belongs to the line of the token before it, not to the next line (or EOF).
    throw `"${message}" sa may linya: ${(previous() || peek()).line}.`;
  }

  const primary = () => {
    if (match(IDENTIFIER)) return createVariable(previous())
    if (match(TRUE)) return createLiteral(true)
    if (match(FALSE)) return createLiteral(false)
    if (match(NIL)) return createLiteral(null)
    if (match(NUMBER, STRING)) return createLiteral(previous().literal)

    if (match(LEFT_PAREN)) {
      const expr = expression()
      consume(RIGHT_PAREN, 'May kulang nga ")"')

      return createGroup(expr)
    }

    if (match(LEFT_SQUARE)) {
      const contents = []
      if (!check(RIGHT_SQUARE)) {
        do {
          contents.push(expression())
        } while(match(COMMA))
      }
      consume(RIGHT_SQUARE, `May kulang nga "]"`)

      return createList(contents)
    }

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

    while (true) {
      if (match(LEFT_PAREN)) {
        expr = finishCall(expr);
      } else {
        break;
      }
    }

    return expr;
  }

  const unary = () => {
    let expr = null

    if (match(MINUS, NOT)) {
      const operator = previous()
      const right = unary()
      expr = createUnary(operator, right)
    } else {
      expr = call()
    }

    return expr
  }

  // Right-associative: 2 ^ 3 ^ 2 is 2 ^ (3 ^ 2).
  const exponentiation = () => {
    const expr = unary()

    if (match(CARET, STAR_STAR)) {
      const operator = previous()
      return createBinary(expr, operator, exponentiation())
    }

    return expr
  }

  const multiplication = () => {
    let expr = exponentiation()

    while (match(STAR, SLASH, MODULO)) {
      const operator = previous()
      const right = exponentiation()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const addition = () => {
    let expr = multiplication()

    while (match(PLUS, MINUS)) {
      const operator = previous()
      const right = multiplication()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const comparison = () => {
    let expr = addition()

    while (match(GREATER, GREATER_EQUAL, LESS, LESS_EQUAL)) {
      const operator = previous()
      const right = addition()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const equality = () => {
    let expr = comparison()

    while (match(EQUAL_EQUAL, BANG_EQUAL)) {
      const operator = previous()
      const right = comparison()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const boolean = () => {
    let expr = equality()

    while (match(AND, OR)) {
      const operator = previous()
      const right = equality()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const concat = () => {
    let expr = boolean()

    while (match(PLUS_PLUS)) {
      const operator = previous()
      const right = boolean()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  const piping = () => {
    let expr = concat()

    while (match(REDUCE, MAP, FILTER, PIPE)) {
      const operator = previous()
      const right = concat()

      expr = createBinary(expr, operator, right)
    }

    return expr
  }

  // Right-associative, and only a name can be assigned: a = b = 5 is a = (b = 5).
  const assignment = () => {
    const expr = piping()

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

  // Parses statements until one of the enders, and consumes that ender.
  const bodyStatements = (...enders) => {
    const statements = []

    while (!enders.some(check) && !isAtEnd()) {
      statements.push(declaration())
    }

    if (!match(...enders)) throw `"May kulang nga panapos" sa may linya: ${previous().line}.`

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
    fnDepth++
    try {
      return createFn(functionName, params, bodyStatements(END))
    } finally {
      fnDepth--
    }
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

  return program()
}

module.exports = parse