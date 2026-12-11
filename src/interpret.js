const {
  UNARY,
  BINARY,
  LITERAL,
  VARIABLE,
  GROUP,
  CALL,
  LIST
} = require('./ExpressionTypes')

const { createList } = require('./ExpressionCreators')

const {
  PRINT_STMT,
  EXPR_STMT,
  IF_STMT,
  FN_STMT,
  RETURN_STMT
} = require('./StatementTypes')

const {
  MINUS,
  PLUS,
  STAR,
  STAR_STAR,
  CARET,
  EQUAL,
  LESS,
  GREATER,
  BANG_EQUAL,
  EQUAL_EQUAL,
  LESS_EQUAL,
  GREATER_EQUAL,
  NOT,
  SLASH,
  AND,
  OR,
  PIPE,
  MAP,
  REDUCE,
  FILTER,
  MODULO,
  PLUS_PLUS
} = require('./TokenTypes')

const globals = require('./global')

const isObject   = value => value !== null && typeof value === 'object'
const isCallable = value => isObject(value) && 'call' in value
const isList     = value => isObject(value) && value.type == LIST
const isReturn   = value => isObject(value) && value.type == RETURN_STMT
const isNumber   = value => typeof value === 'number'
const isString   = value => typeof value === 'string'
const isBoolean  = value => typeof value === 'boolean'
const eitherType = (value, ...typeCheckers) => typeCheckers.some(typeChecker => typeChecker(value))
const ofType     = (typeChecker, ...values) => values.every(value => typeChecker(value))
const evaluate   = (node, state) => expressionVisitors[node.type](node, state)
// ponytail: stack overflow is the only host error expected here; anything else still shows its JS text.
const withLine   = (line, e) => String(e).startsWith('May sayop ka ha linya') ? e
  : `May sayop ka ha linya ${line}: ${e instanceof RangeError ? 'Sobra kadamo nga tawag (stack overflow).' : e}`
const display    = value =>
  value === null || value === undefined ? "waray" :
  value === true ? "tuod" :
  value === false ? "buwa" :
  isList(value) ? value.value.map(display) :
  isCallable(value) ? "<hirimuon>" :
  value

// Globals are plain JS functions: hand them arrays instead of LIST nodes, and wrap arrays they return.
const toJs     = value => isList(value) ? value.value.map(toJs) : value
const toWaray  = value => Array.isArray(value) ? createList(value.map(toWaray)) : value
const globalScope = Object.create(null)
for (const [name, fn] of Object.entries(globals)) {
  globalScope[name] = {
    call: args => {
      try {
        return toWaray(fn(...args.map(toJs)))
      } catch {
        throw `Sayop nga pag-gamit han "${name}".`
      }
    }
  }
}

const numeric = (op, message) => (left, right) => {
  if (ofType(isNumber, left, right)) return op(left, right)
  throw message
}

const binaryOps = {
  [PIPE]: (left, right) => {
    if (isCallable(right)) return right.call([left])
    throw "Sayop nga pag-gamit."
  },
  [MAP]: (left, right) => {
    if (isList(left) && isCallable(right)) {
      return createList(left.value.map((x, i) => right.call([x, i, left])))
    }
    throw "Sayop nga pag-gamit."
  },
  [REDUCE]: (left, right) => {
    if (isList(left) && left.value.length > 0 && isCallable(right)) {
      return left.value.reduce((acc, x, i) => right.call([acc, x, i, left]))
    }
    throw "Sayop nga pag-gamit."
  },
  [FILTER]: (left, right) => {
    if (isList(left) && isCallable(right)) {
      return createList(left.value.filter((x, i) => right.call([x, i, left]) === true))
    }
    throw "Sayop nga pag-gamit."
  },
  [PLUS]: (left, right) => {
    // TODO: [1, 2, 3] + 5 => [6, 7, 8]
    if (eitherType(left, isNumber, isString) && eitherType(right, isNumber, isString)) return left + right
    throw "Sayop nga pag-dugang."
  },
  [PLUS_PLUS]: (left, right) => {
    if (ofType(isList, left, right)) return createList(left.value.concat(right.value))
    throw "Sayop nga pag-dugang."
  },
  [MINUS]: numeric((left, right) => left - right, "Dire pwede mag-iban dire numero."),
  [STAR]: (left, right) => {
    // TODO: [1, 2, 3] * 2 => [2, 4, 6]
    if (ofType(isNumber, left, right)) return left * right
    const isCount = n => Number.isInteger(n) && n >= 0
    if (isCount(left) && isString(right)) return right.repeat(left)
    if (isString(left) && isCount(right)) return left.repeat(right)
    throw "Sayop nga pag multiply."
  },
  [SLASH]: numeric((left, right) => left / right, "Sayop nga pag divide."),
  [MODULO]: numeric((left, right) => left % right, "Sayop nga pag modulo."),
  [STAR_STAR]: numeric(Math.pow, "Sayop nga pag exponent."),
  [CARET]: numeric(Math.pow, "Sayop nga pag exponent."),
  [EQUAL_EQUAL]: (left, right) => left === right,
  [BANG_EQUAL]: (left, right) => left !== right,
  [LESS]: numeric((left, right) => left < right, "Sayop."),
  [GREATER]: numeric((left, right) => left > right, "Sayop."),
  [LESS_EQUAL]: numeric((left, right) => left <= right, "Sayop."),
  [GREATER_EQUAL]: numeric((left, right) => left >= right, "Sayop."),
  [EQUAL]: (name, right, state) => {
    if (Object.hasOwn(state, name)) throw `Mayda na "${name}".`

    state[name] = right
    return right
  }
}

const unaryOps = {
  [NOT]: value => {
    if (eitherType(value, isBoolean, isNumber)) return !value
    throw "Sayop."
  },
  [MINUS]: value => {
    if (isNumber(value)) return -value
    throw "Sayop."
  }
}

const requireBoolean = value => {
  if (!isBoolean(value)) throw "Sayop."
  return value
}

const expressionVisitors = {
  [BINARY]: (node, state) => {
    const type = node.value.type
    try {
      // The parser guarantees the target of "=" is a VARIABLE node: assign to its name, don't evaluate it.
      if (type == EQUAL) return binaryOps[EQUAL](node.left.value.literal, evaluate(node.right, state), state)

      // ngan / o short-circuit: the right side only runs when the left side doesn't decide the result.
      if (type == AND || type == OR) {
        const left = requireBoolean(evaluate(node.left, state))
        if (left === (type == OR)) return left
        return requireBoolean(evaluate(node.right, state))
      }

      const left = evaluate(node.left, state)
      const right = evaluate(node.right, state)

      if (type in binaryOps) return binaryOps[type](left, right, state)
      throw `Sayop nga operasyon.`
    } catch(e) {
      throw withLine(node.value.line, e)
    }
  },
  [UNARY]: (node, state) => {
    try {
      const right = evaluate(node.right, state)

      if (node.value.type in unaryOps) return unaryOps[node.value.type](right)
      throw `Sayop nga operasyon.`
    } catch(e) {
      throw withLine(node.value.line, e)
    }
  },
  [CALL]: (node, state) => {
    try {
      const functionName = node.value.type == VARIABLE ? node.value.value.literal : ''
      const callee = evaluate(node.value, state)

      if (!isCallable(callee)) throw functionName ? `Diri hirimuon it "${functionName}"` : 'Diri hirimuon.'

      return callee.call(node.args.map(arg => evaluate(arg, state)))
    } catch(e) {
      throw withLine(node.line, e)
    }
  },
  [LIST]: (node, state) => createList(node.value.map(content => evaluate(content, state))),
  [VARIABLE]: (node, state) => {
    const name = node.value.literal
    // `in` walks the scope chain, so a name assigned waray (null) still counts as declared.
    if (!(name in state)) throw withLine(node.value.line, `Waray butang nga an ngaran "${name}"`)

    return state[name]
  },
  [LITERAL]: node => node.value,
  [GROUP]: (node, state) => evaluate(node.value, state)
}

// Runs statements in order and stops at the first `balik`, handing its marker up so enclosing blocks stop too.
const runBlock = (statements, state) => {
  for (const statement of statements) {
    const result = statementVisitors[statement.type](statement, state)
    if (isReturn(result)) return result
  }

  return null
}

const statementVisitors = {
  [PRINT_STMT]: (statement, state) => {
    console.log(display(evaluate(statement.value, state)))
  },
  [EXPR_STMT]: (statement, state) => evaluate(statement.value, state),
  [IF_STMT]: (statement, state) => {
    let condition
    try {
      condition = requireBoolean(evaluate(statement.value, state))
    } catch(e) {
      throw withLine(statement.line, e)
    }
    const branch = condition ? statement.left : statement.right

    return branch ? runBlock(branch, state) : null
  },
  [FN_STMT]: (statement, state) => {
    createCallable(statement, state)
  },
  [RETURN_STMT]: (statement, state) => ({type: RETURN_STMT, value: evaluate(statement.value, state)})
}

const createCallable = (statement, state) => {
  if (Object.hasOwn(state, statement.value.literal)) {
    throw withLine(statement.value.line, `Mayda na hirimuon nga "${statement.value.literal}"`)
  }

  // Lexical scope: each call gets a fresh scope chained to the one the function was defined in,
  // so locals can shadow outer names and a caller's variables never leak in. Missing args are waray.
  const fnCall = args => {
    const fnState = Object.create(state)
    statement.params.forEach((param, index) => {
      fnState[param.literal] = index < args.length ? args[index] : null
    })

    const result = runBlock(statement.body, fnState)

    return result ? result.value : null
  }

  state[statement.value.literal] = { call: fnCall }

  return state[statement.value.literal]
}

const interpret = statements => {
  const state = Object.create(globalScope)

  try {
    runBlock(statements, state)
    return 0
  } catch(e) {
    console.log(e)
    return -1
  }
}

module.exports = interpret
