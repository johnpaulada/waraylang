// Global functions, callable from Waray by name. Each is a plain JS function: it gets JS values (lists as
// arrays) and its result is converted back (arrays to lists; undefined, as anywhere in it, to waray).
// Any error it throws is reported as misuse of the global. A global must not call back into Waray
// functions: a Waray error inside it would be swallowed into that misuse message.
const globals = {
  split: (str, splitter) => str.split(splitter)
}

module.exports = globals
