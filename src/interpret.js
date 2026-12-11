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

// How it runs, in two tiers:
//  1. Code that runs once (the top level, and every function's first call) is walked directly, node by node.
//  2. From a function's second call on, its body is compiled once into a tree of JS closures (one per node,
//     specialised for its operator) and runs by calling those. Compiling costs about as much as walking,
//     so it only pays off for code that runs again.
// Both tiers share the scope frames and the operator semantics below, and must behave identically: same
// evaluation order, same errors, and each error tagged once with the line of the innermost node that
// can fail (BINARY, UNARY, CALL, a kun condition, a variable, a himo).

const isObject   = value => value !== null && typeof value === 'object'
const isCallable = value => isObject(value) && 'call' in value
const isList     = value => isObject(value) && value.type == LIST
const isNumber   = value => typeof value === 'number'
const isString   = value => typeof value === 'string'
const isBoolean  = value => typeof value === 'boolean'
const isCount    = value => Number.isInteger(value) && value >= 0
// Every error reaches the user tagged once with a line: tagged() adds the tag, withLine() adds it unless
// the error already has one (from a node nested deeper).
const LINE_PREFIX = 'May sayop ka ha linya'
const tagged     = (line, message) => `${LINE_PREFIX} ${line}: ${message}`
// ponytail: stack overflow is the only host error expected here; anything else still shows its JS text.
const withLine   = (line, e) => String(e).startsWith(LINE_PREFIX) ? e
  : tagged(line, e instanceof RangeError ? 'Sobra kadamo nga tawag (stack overflow).' : e)
const display    = value =>
  value === null || value === undefined ? "waray" :
  value === true ? "tuod" :
  value === false ? "buwa" :
  isList(value) ? value.value.map(display) :
  isCallable(value) ? "<hirimuon>" :
  value

// A callable is { call(args) }, where args is a fresh array holding the arguments from index 1 on; index 0
// is left free so a Waray function can take the array over as its scope frame (see FunctionDefinition).

// Globals are plain JS functions: hand them arrays instead of LIST nodes, and wrap arrays they return.
// undefined becomes waray (null), since an undefined slot means "unbound" here (see Scopes).
const toJs     = value => isList(value) ? value.value.map(toJs) : value
const toWaray  = value => value === undefined ? null : Array.isArray(value) ? createList(value.map(toWaray)) : value
const globalScope = Object.create(null)
for (const [name, fn] of Object.entries(globals)) {
  globalScope[name] = {
    call: args => {
      // Any error in a global is reported as misuse of it, as before. Should a global ever call back into
      // a Waray function that fails mid-walk, put the walker's scope back before carrying on.
      const outerFrame = walkFrame, outerLayout = walkLayout
      try {
        return toWaray(fn(...args.slice(1).map(toJs)))
      } catch {
        walkFrame = outerFrame
        walkLayout = outerLayout
        throw `Sayop nga pag-gamit han "${name}".`
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// Scopes
//
// Only function calls create scopes (kun blocks don't), and a function's scope chains to the scope it was
// defined in. Each scope is an array frame: frame[0] is the parent frame and every name the scope binds
// (params, assignments, himo) has a fixed slot after it, recorded in the scope's Layout.
// A slot reads undefined until its name is bound (Waray values are never undefined: waray is null), which
// keeps the dynamic rules exactly: a name is visible only once bound, a waray value still counts as
// declared, and lookups fall through to the enclosing frames and finally the globals. No plain-object
// lookups, so Object.prototype names like "constructor" can't leak in.
//
// The walker gives a name its slot when it first binds it, and looks names up by searching the layouts.
// The compiler resolves names once, at compile time, so it first completes the layouts in scope: every
// name the body could ever bind (params, plus whatever it assigns or declares with himo outside nested
// functions) gets its slot. Frames made before a slot existed are just shorter, and reading past the end
// of an array gives undefined too.

// One scope's names, in slot order (slot = index + 1), params first.
// Most scopes bind a handful of names, where scanning a small array beats allocating a Map; a scope that
// grows big (a long top-level program) gets a Map index as well.
class Layout {
  constructor(parent, params, body) {
    this.parent = parent
    this.names = params.slice()
    this.paramCount = params.length
    this.index = null
    this.body = body
    this.isComplete = false
  }

  // Declares every name this scope and the ones around it could bind (needed before compiling in it).
  complete() {
    for (let layout = this; layout !== null && !layout.isComplete; layout = layout.parent) {
      declareInBlock(layout.body, layout)
      layout.isComplete = true
    }
    return this
  }

  // The name's slot, or 0 when this scope doesn't bind it (slot 0 is the parent frame, never a name).
  slotOf(name) {
    if (this.index !== null) return this.index.get(name) || 0
    return this.names.indexOf(name) + 1
  }

  // The name's slot, added if this scope has none for it yet.
  declare(name) {
    const slot = this.slotOf(name)
    if (slot !== 0) return slot

    this.names.push(name)
    const added = this.names.length
    if (this.index !== null) this.index.set(name, added)
    else if (added > 16) this.index = new Map(this.names.map((n, i) => [n, i + 1]))
    return added
  }

  newFrame(parentFrame) {
    const frame = new Array(this.names.length + 1)
    frame[0] = parentFrame
    return frame
  }
}

const declareInExpr = (node, layout) => {
  switch (node.type) {
    case BINARY:
      if (node.value.type == EQUAL) layout.declare(node.left.value.literal)
      else declareInExpr(node.left, layout)
      declareInExpr(node.right, layout)
      break
    case UNARY: declareInExpr(node.right, layout); break
    case GROUP: declareInExpr(node.value, layout); break
    case CALL:
      declareInExpr(node.value, layout)
      for (const arg of node.args) declareInExpr(arg, layout)
      break
    case LIST:
      for (const item of node.value) declareInExpr(item, layout)
      break
  }
}

// Must declare every name the code can bind, mirroring each binding site: walkAssign and the walker's himo
// (FunctionDefinition), compileAssign and compileStatement's himo. The compiler resolves slots from this.
const declareInBlock = (statements, layout) => {
  for (const statement of statements) {
    switch (statement.type) {
      case FN_STMT: layout.declare(statement.value.literal); break // its body is a scope of its own
      case IF_STMT:
        declareInExpr(statement.value, layout)
        declareInBlock(statement.left, layout)
        if (statement.right) declareInBlock(statement.right, layout)
        break
      default: declareInExpr(statement.value, layout)
    }
  }
}

const undeclaredError = (name, line) => tagged(line, `Waray butang nga an ngaran "${name}"`)

// Stores into a frame slot. A frame made before its layout grew can be far shorter than the slot; pad it
// first, as writing far past the end of an array makes V8 switch it to slow dictionary storage.
const bind = (frame, slot, value) => {
  while (frame.length < slot) frame.push(undefined)
  frame[slot] = value
}

// Binding a name that is already bound in this very scope is an error (shadowing an outer one is fine).
const assign = (frame, slot, name, value) => {
  if (frame[slot] !== undefined) throw `Mayda na "${name}".`
  bind(frame, slot, value)
  return value
}

// ---------------------------------------------------------------------------------------------------
// Operators: the evaluated operands in, the result out, or a thrown message (the caller adds the line).

const requireBoolean = value => {
  if (!isBoolean(value)) throw "Sayop."
  return value
}

const pipe = (left, right) => {
  if (isCallable(right)) return right.call([undefined, left])
  throw "Sayop nga pag-gamit."
}
// map / reduce / filter call back with (item, index, list), like their JS namesakes. (Plain loops: lists
// never have holes, and they avoid allocating a JS callback per use.)
const map = (left, right) => {
  if (isList(left) && isCallable(right)) {
    const items = left.value, results = new Array(items.length)
    for (let i = 0; i < items.length; i++) results[i] = right.call([undefined, items[i], i, left])
    return createList(results)
  }
  throw "Sayop nga pag-gamit."
}
const reduce = (left, right) => {
  if (isList(left) && left.value.length > 0 && isCallable(right)) {
    const items = left.value
    let acc = items[0]
    for (let i = 1; i < items.length; i++) acc = right.call([undefined, acc, items[i], i, left])
    return acc
  }
  throw "Sayop nga pag-gamit."
}
const filter = (left, right) => {
  if (isList(left) && isCallable(right)) {
    const items = left.value, results = []
    for (let i = 0; i < items.length; i++) {
      if (right.call([undefined, items[i], i, left]) === true) results.push(items[i])
    }
    return createList(results)
  }
  throw "Sayop nga pag-gamit."
}
const add = (left, right) => {
  // TODO: [1, 2, 3] + 5 => [6, 7, 8]
  if ((isNumber(left) || isString(left)) && (isNumber(right) || isString(right))) return left + right
  throw "Sayop nga pag-dugang."
}
const concat = (left, right) => {
  if (isList(left) && isList(right)) return createList(left.value.concat(right.value))
  throw "Sayop nga pag-dugang."
}
const subtract = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left - right
  throw "Dire pwede mag-iban dire numero."
}
const multiply = (left, right) => {
  // TODO: [1, 2, 3] * 2 => [2, 4, 6]
  if (isNumber(left) && isNumber(right)) return left * right
  if (isCount(left) && isString(right)) return right.repeat(left)
  if (isString(left) && isCount(right)) return left.repeat(right)
  throw "Sayop nga pag multiply."
}
const divide = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left / right
  throw "Sayop nga pag divide."
}
const modulo = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left % right
  throw "Sayop nga pag modulo."
}
const power = (left, right) => {
  if (isNumber(left) && isNumber(right)) return Math.pow(left, right)
  throw "Sayop nga pag exponent."
}
const equal = (left, right) => left === right
const notEqual = (left, right) => left !== right
const less = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left < right
  throw "Sayop."
}
const greater = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left > right
  throw "Sayop."
}
const lessEqual = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left <= right
  throw "Sayop."
}
const greaterEqual = (left, right) => {
  if (isNumber(left) && isNumber(right)) return left >= right
  throw "Sayop."
}

// The operator semantics, one function per operator. The walker calls them through binaryOps/unaryOps;
// the compiler calls the same functions from closures specialised per operator and operand shape
// (binaryCompilers, literalRightCompilers, localLiteralCompilers, localLocalCompilers, compileUnary), so
// change an operator here, never in those copies. (AND and OR short-circuit, so they are not in here:
// see walkLogical and binaryCompilers.)
const binaryOps = {
  [PIPE]: pipe,
  [MAP]: map,
  [REDUCE]: reduce,
  [FILTER]: filter,
  [PLUS]: add,
  [PLUS_PLUS]: concat,
  [MINUS]: subtract,
  [STAR]: multiply,
  [SLASH]: divide,
  [MODULO]: modulo,
  [STAR_STAR]: power,
  [CARET]: power,
  [EQUAL_EQUAL]: equal,
  [BANG_EQUAL]: notEqual,
  [LESS]: less,
  [GREATER]: greater,
  [LESS_EQUAL]: lessEqual,
  [GREATER_EQUAL]: greaterEqual
}

const not = value => {
  if (isBoolean(value) || isNumber(value)) return !value
  throw "Sayop."
}
const negate = value => {
  if (isNumber(value)) return -value
  throw "Sayop."
}

const unaryOps = {
  [NOT]: not,
  [MINUS]: negate
}

// The parser only makes operators these tables have. (Kept out of walkUnary/walkBinary: fewer registers
// there means deeper nesting before a stack overflow.)
const applyUnary = (type, value) => unaryOps[type](value)
const applyBinary = (type, left, right) => binaryOps[type](left, right)

// A kun's condition, condition(frame) in the compiled tier (IF_STMT and compileGuard): it must be a
// boolean, and any error from it untagged so far gets the kun's line. walkStatement's IF_STMT does the same
// by hand: sharing this helper with the walker makes its condition call megamorphic once V8 inlines it into
// the compiled closures, which cost fib about 25%.
const testCondition = (condition, frame, line) => {
  try {
    return requireBoolean(condition(frame))
  } catch (e) {
    throw withLine(line, e)
  }
}

// A node kind one tier doesn't handle: fail loudly, not differently per tier.
const internalError = node => new Error('internal: unknown node ' + String(node.type))

const notCallableError = node => node.value.type == VARIABLE ? `Diri hirimuon it "${node.value.value.literal}"` : 'Diri hirimuon.'

// ---------------------------------------------------------------------------------------------------
// Functions
//
// Statements hand back NEXT to let the block carry on; anything else is the value of a balik, handed up
// so enclosing blocks stop too.
const NEXT = Symbol('next')

// One himo statement as seen by one tier (the walker, or the compiled body of the enclosing scope); shared
// by every function value that tier creates from it. It keeps one layout and (once called twice) one
// compiled body for all of them.
class FunctionDefinition {
  constructor(statement, layout) {
    this.name = statement.value.literal
    this.line = statement.value.line
    this.params = statement.params.map(param => param.literal)
    this.paramCount = this.params.length
    this.frameSize = this.paramCount + 1 // every slot the body can bind, once known (see run)
    this.body = statement.body
    this.layout = layout // of the scope the himo statement runs in
    this.slot = layout.declare(this.name)
    this.fnLayout = null
    this.compiled = null
  }

  // Running the himo statement binds a new function in the current frame.
  define(frame) {
    if (frame[this.slot] !== undefined) {
      throw tagged(this.line, `Mayda na hirimuon nga "${this.name}"`)
    }
    bind(frame, this.slot, new WarayFunction(this, frame))
    return NEXT
  }

  // Lexical scope: each call gets a fresh frame chained to the one the function was defined in, so locals
  // can shadow outer names and a caller's variables never leak in. The frame is the args array itself
  // (saves an allocation per call).
  // Arity rule, also in compileCall (its equal-count loop, and bindArgs): missing params are waray, extra
  // args are dropped. Clearing an extra arg's slot to undefined matters: that slot may belong to a local,
  // which must start out unbound.
  call(args, parentFrame) {
    const paramCount = this.paramCount
    args[0] = parentFrame
    for (let i = paramCount + 1; i < args.length; i++) args[i] = undefined
    for (let i = args.length; i <= paramCount; i++) args[i] = null
    // The first call is walked straight from here: one JS frame fewer per nested walked call.
    return this.fnLayout === null ? this.walk(args) : this.run(args)
  }

  // Runs the body in a ready frame: [parent frame, params..., then room for locals].
  run(frame) {
    let result
    if (this.compiled !== null) {
      result = this.compiled(frame)
    } else if (this.fnLayout === null) {
      return this.walk(frame)
    } else {
      this.compiled = compileBlock(this.body, this.fnLayout.complete())
      this.frameSize = this.fnLayout.names.length + 1
      result = this.compiled(frame)
    }
    return result === NEXT ? null : result
  }

  // The first call: walk the body. (walkBody and walkBlock by hand: two JS frames fewer per nested walked
  // call, which keeps a chain of first calls as deep as it used to be.)
  walk(frame) {
    const layout = this.fnLayout = new Layout(this.layout, this.params, this.body)
    const outerFrame = walkFrame, outerLayout = walkLayout
    walkFrame = frame
    walkLayout = layout
    const body = this.body
    let result = NEXT
    for (let i = 0; i < body.length && result === NEXT; i++) result = walkStatement(body[i])
    walkFrame = outerFrame
    walkLayout = outerLayout
    return result === NEXT ? null : result
  }
}

// A function value: a definition plus the frame it was defined in.
class WarayFunction {
  constructor(definition, frame) {
    this.definition = definition
    this.frame = frame
  }

  call(args) {
    return this.definition.call(args, this.frame)
  }
}

// ---------------------------------------------------------------------------------------------------
// Tier 1: the walker

// The walker's current scope (frame and layout) lives in these two variables instead of being passed to
// every call: nested expressions recurse through the walk functions, and each argument fewer makes every
// level of nesting cheaper in stack. walkBody (and FunctionDefinition.walk) switch them for a body and
// switch back after. An error skips that, so whoever catches one must put them back: interpret (which
// may run nested, from inside another run) and the global wrapper.
let walkFrame = null, walkLayout = null

const walkBody = (statements, frame, layout) => {
  const outerFrame = walkFrame, outerLayout = walkLayout
  walkFrame = frame
  walkLayout = layout
  const result = walkBlock(statements)
  walkFrame = outerFrame
  walkLayout = outerLayout
  return result
}

// walkExpr only dispatches (a small frame) to one small function per kind of node, so the deepest
// expression that still runs is not limited by the locals of the other kinds.
const walkExpr = node => {
  switch (node.type) {
    case BINARY: {
      // The parser guarantees the target of "=" is a VARIABLE node: assign to its name, don't evaluate it.
      const type = node.value.type
      return type === EQUAL ? walkAssign(node) : type === AND || type === OR ? walkLogical(node) : walkBinary(node)
    }
    case LITERAL: return node.value
    case VARIABLE: return walkVariable(node)
    case CALL: return walkCall(node)
    case UNARY: return walkUnary(node)
    case LIST: return walkList(node)
    case GROUP: return walkExpr(node.value)
    default: throw internalError(node)
  }
}

const walkList = node => createList(node.value.map(walkExpr))

const walkVariable = node => {
  const name = node.value.literal
  for (let l = walkLayout, f = walkFrame; l !== null; l = l.parent, f = f[0]) {
    const slot = l.slotOf(name)
    if (slot !== 0 && f[slot] !== undefined) return f[slot]
  }
  if (name in globalScope) return globalScope[name]
  throw undeclaredError(name, node.value.line)
}

const walkUnary = node => {
  try {
    return applyUnary(node.value.type, walkExpr(node.right))
  } catch(e) {
    throw withLine(node.value.line, e)
  }
}

const walkCall = node => {
  try {
    const callee = walkExpr(node.value)
    if (!isCallable(callee)) throw notCallableError(node)

    const argNodes = node.args, args = [undefined]
    for (let i = 0; i < argNodes.length; i++) args.push(walkExpr(argNodes[i]))
    // A Waray function directly, skipping WarayFunction.call: one JS frame fewer per walked call.
    return callee instanceof WarayFunction ? callee.definition.call(args, callee.frame) : callee.call(args)
  } catch(e) {
    throw withLine(node.line, e)
  }
}

const walkBinary = node => {
  try {
    return applyBinary(node.value.type, walkExpr(node.left), walkExpr(node.right))
  } catch(e) {
    throw withLine(node.value.line, e)
  }
}

const walkAssign = node => {
  try {
    const name = node.left.value.literal
    const slot = walkLayout.declare(name)
    return assign(walkFrame, slot, name, walkExpr(node.right))
  } catch(e) {
    throw withLine(node.value.line, e)
  }
}

// ngan / o short-circuit: the right side only runs when the left side doesn't decide the result.
const walkLogical = node => {
  try {
    const left = requireBoolean(walkExpr(node.left))
    if (left === (node.value.type == OR)) return left
    return requireBoolean(walkExpr(node.right))
  } catch(e) {
    throw withLine(node.value.line, e)
  }
}

const walkStatement = statement => {
  switch (statement.type) {
    case PRINT_STMT:
      console.log(display(walkExpr(statement.value)))
      return NEXT
    case EXPR_STMT:
      walkExpr(statement.value)
      return NEXT
    case IF_STMT: {
      let condition
      try {
        condition = requireBoolean(walkExpr(statement.value))
      } catch (e) {
        throw withLine(statement.line, e)
      }
      const branch = condition ? statement.left : statement.right
      return branch ? walkBlock(branch) : NEXT
    }
    case FN_STMT: return new FunctionDefinition(statement, walkLayout).define(walkFrame)
    case RETURN_STMT: return walkExpr(statement.value)
    default: throw internalError(statement)
  }
}

const walkBlock = statements => {
  for (let i = 0; i < statements.length; i++) {
    const result = walkStatement(statements[i])
    if (result !== NEXT) return result
  }
  return NEXT
}

// ---------------------------------------------------------------------------------------------------
// Tier 2: the closure compiler. Each compileX(node, layout) returns frame => value.

// Past every scope that may bind the name: a global (fixed for the whole run) or an error.
const compileGlobalLookup = (name, line) => {
  if (name in globalScope) {
    const value = globalScope[name]
    return () => value
  }
  return () => {
    throw undeclaredError(name, line)
  }
}

// The lookup for `name` from the scope `hops` frames up from the current one: each scope that may bind
// the name checks its slot and falls through to the next one out.
const compileLookup = (name, line, layout, hops) => {
  let slot = 0
  while (layout !== null && (slot = layout.slotOf(name)) === 0) {
    layout = layout.parent
    hops++
  }
  if (layout === null) return compileGlobalLookup(name, line)

  // A param is bound for the whole call, so nothing further out can be seen.
  if (slot <= layout.paramCount) {
    if (hops == 0) return frame => frame[slot]
    if (hops == 1) return frame => frame[0][slot]
    return frame => {
      let f = frame
      for (let h = 0; h < hops; h++) f = f[0]
      return f[slot]
    }
  }

  const next = compileLookup(name, line, layout.parent, hops + 1)
  if (hops == 0) {
    return frame => {
      const value = frame[slot]
      return value !== undefined ? value : next(frame)
    }
  }
  if (hops == 1) {
    return frame => {
      const value = frame[0][slot]
      return value !== undefined ? value : next(frame)
    }
  }
  return frame => {
    let f = frame
    for (let h = 0; h < hops; h++) f = f[0]
    const value = f[slot]
    return value !== undefined ? value : next(frame)
  }
}

const compileAssign = (node, layout) => {
  const name = node.left.value.literal
  const slot = layout.slotOf(name)
  if (slot === 0) throw new Error('internal: layout incomplete for ' + name) // see declareInBlock
  const right = compileExpr(node.right, layout)
  const line = node.value.line
  return frame => {
    try {
      return assign(frame, slot, name, right(frame))
    } catch (e) {
      throw withLine(line, e)
    }
  }
}

// One closure per operator (rather than one closure calling binaryOps[type]) so each operator's call
// site sees a single target and V8 inlines its type checks.
const binaryCompilers = {
  [AND]: (line, left, right) => frame => {
    try {
      if (!requireBoolean(left(frame))) return false
      return requireBoolean(right(frame))
    } catch (e) { throw withLine(line, e) }
  },
  [OR]: (line, left, right) => frame => {
    try {
      if (requireBoolean(left(frame))) return true
      return requireBoolean(right(frame))
    } catch (e) { throw withLine(line, e) }
  },
  [PIPE]: (line, left, right) => frame => {
    try { return pipe(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [MAP]: (line, left, right) => frame => {
    try { return map(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [REDUCE]: (line, left, right) => frame => {
    try { return reduce(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [FILTER]: (line, left, right) => frame => {
    try { return filter(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [PLUS]: (line, left, right) => frame => {
    try { return add(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [PLUS_PLUS]: (line, left, right) => frame => {
    try { return concat(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [MINUS]: (line, left, right) => frame => {
    try { return subtract(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [STAR]: (line, left, right) => frame => {
    try { return multiply(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [SLASH]: (line, left, right) => frame => {
    try { return divide(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [MODULO]: (line, left, right) => frame => {
    try { return modulo(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [STAR_STAR]: (line, left, right) => frame => {
    try { return power(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [EQUAL_EQUAL]: (line, left, right) => frame => {
    try { return equal(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [BANG_EQUAL]: (line, left, right) => frame => {
    try { return notEqual(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [LESS]: (line, left, right) => frame => {
    try { return less(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [GREATER]: (line, left, right) => frame => {
    try { return greater(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [LESS_EQUAL]: (line, left, right) => frame => {
    try { return lessEqual(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  },
  [GREATER_EQUAL]: (line, left, right) => frame => {
    try { return greaterEqual(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  }
}
binaryCompilers[CARET] = binaryCompilers[STAR_STAR]

// The same for the common "x - 1" shape, where the right operand is a literal: one closure call fewer.
const literalRightCompilers = {
  [PLUS]: (line, left, right) => frame => {
    try { return add(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [MINUS]: (line, left, right) => frame => {
    try { return subtract(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [STAR]: (line, left, right) => frame => {
    try { return multiply(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [MODULO]: (line, left, right) => frame => {
    try { return modulo(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [EQUAL_EQUAL]: (line, left, right) => frame => {
    try { return equal(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [LESS]: (line, left, right) => frame => {
    try { return less(left(frame), right) } catch (e) { throw withLine(line, e) }
  },
  [GREATER]: (line, left, right) => frame => {
    try { return greater(left(frame), right) } catch (e) { throw withLine(line, e) }
  }
}

// And for "n - 1" where n is a param of the current function (always bound, so read straight from the frame).
const localLiteralCompilers = {
  [PLUS]: (line, slot, right) => frame => {
    try { return add(frame[slot], right) } catch (e) { throw withLine(line, e) }
  },
  [MINUS]: (line, slot, right) => frame => {
    try { return subtract(frame[slot], right) } catch (e) { throw withLine(line, e) }
  },
  [STAR]: (line, slot, right) => frame => {
    try { return multiply(frame[slot], right) } catch (e) { throw withLine(line, e) }
  },
  [EQUAL_EQUAL]: (line, slot, right) => frame => {
    try { return equal(frame[slot], right) } catch (e) { throw withLine(line, e) }
  },
  [LESS]: (line, slot, right) => frame => {
    try { return less(frame[slot], right) } catch (e) { throw withLine(line, e) }
  },
  [GREATER]: (line, slot, right) => frame => {
    try { return greater(frame[slot], right) } catch (e) { throw withLine(line, e) }
  }
}

// And for "a + b" where both are params of the current function.
const localLocalCompilers = {
  [PLUS]: (line, left, right) => frame => {
    try { return add(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  },
  [MINUS]: (line, left, right) => frame => {
    try { return subtract(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  },
  [STAR]: (line, left, right) => frame => {
    try { return multiply(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  },
  [EQUAL_EQUAL]: (line, left, right) => frame => {
    try { return equal(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  },
  [LESS]: (line, left, right) => frame => {
    try { return less(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  },
  [GREATER]: (line, left, right) => frame => {
    try { return greater(frame[left], frame[right]) } catch (e) { throw withLine(line, e) }
  }
}

// The fused tables only specialise operators binaryOps defines.
for (const table of [binaryCompilers, literalRightCompilers, localLiteralCompilers, localLocalCompilers]) {
  for (const type of Reflect.ownKeys(table)) { // the keys are symbols
    if (!(type in binaryOps) && type != AND && type != OR) throw new Error('internal: no binaryOps entry for ' + String(type))
  }
}

// The slot of a param of the current function named by this node, or 0.
const paramSlot = (node, layout) => {
  if (node.type != VARIABLE) return 0
  const slot = layout.slotOf(node.value.literal)
  return slot <= layout.paramCount ? slot : 0
}

// Nested expressions recurse through compileExpr and compileBinary while compiling, so both keep their
// stack frames small: the fused shapes that need no recursion are picked out in a helper of their own.
const compileBinary = (node, layout) => {
  if (node.value.type == EQUAL) return compileAssign(node, layout)
  const fused = compileLocalBinary(node, layout)
  if (fused !== null) return fused

  const left = compileExpr(node.left, layout)
  const type = node.value.type, line = node.value.line
  if (node.right.type == LITERAL && type in literalRightCompilers) {
    return literalRightCompilers[type](line, left, node.right.value)
  }
  const right = compileExpr(node.right, layout)
  if (type in binaryCompilers) return binaryCompilers[type](line, left, right)

  // An operator with no specialised closure yet: the shared table (slower, same semantics).
  const op = binaryOps[type]
  return frame => {
    try { return op(left(frame), right(frame)) } catch (e) { throw withLine(line, e) }
  }
}

// "a + b" and "n - 1" where a, b and n are params of the current function, or null for any other shape.
const compileLocalBinary = (node, layout) => {
  const type = node.value.type, line = node.value.line
  const leftSlot = paramSlot(node.left, layout)
  if (leftSlot === 0) return null
  if (type in localLocalCompilers) {
    const rightSlot = paramSlot(node.right, layout)
    if (rightSlot !== 0) return localLocalCompilers[type](line, leftSlot, rightSlot)
  }
  if (node.right.type == LITERAL && type in localLiteralCompilers) {
    return localLiteralCompilers[type](line, leftSlot, node.right.value)
  }
  return null
}

const compileUnary = (node, layout) => {
  const line = node.value.line
  const right = compileExpr(node.right, layout)
  switch (node.value.type) {
    case NOT: return frame => {
      try { return not(right(frame)) } catch (e) { throw withLine(line, e) }
    }
    case MINUS: return frame => {
      try { return negate(right(frame)) } catch (e) { throw withLine(line, e) }
    }
    default: {
      const op = unaryOps[node.value.type]
      return frame => {
        try { return op(right(frame)) } catch (e) { throw withLine(line, e) }
      }
    }
  }
}

// Evaluates every arg in order: extra ones are dropped (left unbound), missing params are waray.
const bindArgs = (values, args, frame, paramCount) => {
  for (let i = 0; i < args.length; i++) {
    const value = args[i](frame)
    if (i < paramCount) values[i + 1] = value
  }
  for (let i = args.length; i < paramCount; i++) values[i + 1] = null
}

const compileCall = (node, layout) => {
  const line = node.line
  const notCallable = notCallableError(node)
  const callee = compileExpr(node.value, layout)
  const args = node.args.map(arg => compileExpr(arg, layout))
  // A callee bound in this scope or the next one out is read straight from its slot (one closure call
  // fewer per call); the full lookup only runs when that slot is unbound.
  let calleeHops = -1, calleeSlot = 0
  if (node.value.type == VARIABLE) {
    const name = node.value.value.literal
    for (let l = layout, hops = 0; l !== null && hops <= 1; l = l.parent, hops++) {
      const slot = l.slotOf(name)
      if (slot !== 0) {
        calleeHops = hops
        calleeSlot = slot
        break
      }
    }
  }
  return frame => {
    try {
      let fn = calleeHops === 0 ? frame[calleeSlot] : calleeHops === 1 ? frame[0][calleeSlot] : undefined
      if (fn === undefined) fn = callee(frame)
      if (fn instanceof WarayFunction) {
        // Build the callee's frame here, sized for all its slots so binding a local never grows it.
        const definition = fn.definition
        const values = new Array(definition.frameSize)
        values[0] = fn.frame
        if (args.length === definition.paramCount) {
          for (let i = 0; i < args.length; i++) values[i + 1] = args[i](frame)
        } else {
          bindArgs(values, args, frame, definition.paramCount)
        }
        return definition.run(values)
      }
      if (!isCallable(fn)) throw notCallable
      const values = new Array(args.length + 1)
      for (let i = 0; i < args.length; i++) values[i + 1] = args[i](frame)
      return fn.call(values)
    } catch (e) {
      throw withLine(line, e)
    }
  }
}

const compileList = (node, layout) => {
  const items = node.value.map(item => compileExpr(item, layout))
  return frame => {
    const values = new Array(items.length)
    for (let i = 0; i < items.length; i++) values[i] = items[i](frame)
    return createList(values)
  }
}

const compileVariable = (node, layout) => compileLookup(node.value.literal, node.value.line, layout, 0)
const compileLiteral = value => () => value

const compileExpr = (node, layout) => {
  switch (node.type) {
    case BINARY: return compileBinary(node, layout)
    case UNARY: return compileUnary(node, layout)
    case CALL: return compileCall(node, layout)
    case LIST: return compileList(node, layout)
    case VARIABLE: return compileVariable(node, layout)
    case LITERAL: return compileLiteral(node.value)
    case GROUP: return compileExpr(node.value, layout)
    default: throw internalError(node)
  }
}

const compileStatement = (statement, layout) => {
  switch (statement.type) {
    case PRINT_STMT: {
      const value = compileExpr(statement.value, layout)
      return frame => {
        console.log(display(value(frame)))
        return NEXT
      }
    }
    case EXPR_STMT: {
      const value = compileExpr(statement.value, layout)
      return frame => {
        value(frame)
        return NEXT
      }
    }
    case IF_STMT: {
      const condition = compileExpr(statement.value, layout)
      const line = statement.line
      // Each branch is compiled the first time it is taken; one that never runs is never compiled.
      let thenBlock = null, elseBlock = null
      return frame => {
        if (testCondition(condition, frame, line)) {
          if (thenBlock === null) thenBlock = compileBlock(statement.left, layout)
          return thenBlock(frame)
        }
        if (!statement.right) return NEXT
        if (elseBlock === null) elseBlock = compileBlock(statement.right, layout)
        return elseBlock(frame)
      }
    }
    case FN_STMT: {
      const definition = new FunctionDefinition(statement, layout)
      return frame => definition.define(frame)
    }
    case RETURN_STMT: return compileExpr(statement.value, layout)
    default: throw internalError(statement)
  }
}

// A kun without kundire followed by one more statement (the usual "kun n < 2: balik n tapos tapos balik ...")
// as one closure: just IF_STMT's closure and the two-statement block fused, one call fewer.
const compileGuard = (statement, layout, next) => {
  const condition = compileExpr(statement.value, layout)
  const line = statement.line
  let thenBlock = null
  return frame => {
    if (testCondition(condition, frame, line)) {
      if (thenBlock === null) thenBlock = compileBlock(statement.left, layout)
      const result = thenBlock(frame)
      if (result !== NEXT) return result
    }
    return next(frame)
  }
}

const compileBlock = (statements, layout) => {
  if (statements.length == 2 && statements[0].type == IF_STMT && !statements[0].right) {
    return compileGuard(statements[0], layout, compileStatement(statements[1], layout))
  }
  const compiled = statements.map(statement => compileStatement(statement, layout))
  // Short blocks (the usual function body is "kun ...: balik ... tapos balik ...") skip the loop.
  if (compiled.length == 1) return compiled[0]
  if (compiled.length == 2) {
    const [first, second] = compiled
    return frame => {
      const result = first(frame)
      return result !== NEXT ? result : second(frame)
    }
  }
  return frame => {
    for (let i = 0; i < compiled.length; i++) {
      const result = compiled[i](frame)
      if (result !== NEXT) return result
    }
    return NEXT
  }
}

const interpret = statements => {
  // A run can start inside another one (from a console.log hook, say): put the outer run's walker scope
  // back afterwards, however this one ends (an error skips walkBody's restore).
  const outerFrame = walkFrame, outerLayout = walkLayout
  try {
    const layout = new Layout(null, [], statements)
    walkBody(statements, layout.newFrame(null), layout)
    return 0
  } catch(e) {
    console.log(e)
    return -1
  } finally {
    walkFrame = outerFrame
    walkLayout = outerLayout
  }
}

module.exports = interpret
