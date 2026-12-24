// The form of a link from a unit to something else on the Signal K server (D110).
// The server checks the same. Here it is found before anything is sent.
const FORMS = {
  signalkPath: [/^(?!vessels\.)[^\s/.]+(\.[^\s/.]+)*$/, 'Write a Signal K path with dots and without the vessel, such as electrical.batteries.house.voltage'],
  signalkResource: [/^[^\s/]+\/\S(.*\S)?$/, 'Write a Signal K resource as its type and its ID with a slash between, such as waypoints/3f2a']
}
export const LINK_KINDS = Object.keys(FORMS)

/** What is wrong with each link that has a known kind and a text for a target, by its place in the list. */
export function linkProblems(links) {
  const seen = new Set()
  return links.flatMap(({ kind, target } = {}, i) => {
    if (!FORMS[kind] || typeof target !== 'string') return []
    const [form, help] = FORMS[kind]
    const plain = target.trim()
    const twice = seen.has(`${kind} ${plain}`)
    seen.add(`${kind} ${plain}`)
    return !form.test(plain) ? [{ at: i, message: help }] : twice ? [{ at: i, message: 'This is in the list already' }] : []
  })
}
