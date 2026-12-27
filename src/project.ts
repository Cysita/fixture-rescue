import type { Example, Scenario } from './contract'
import { prepareDecisions, questions } from './decisions'
import { validate } from './verify'

/** Match the entire fragment against bundled examples. No decoding, query
 * parsing, file paths or user-supplied project data are supported here. */
export function openingExample(examples: Example[], hash: string) {
  const target = hash === '#demo=identity' ? '#demo=doubles-identity' : hash
  return examples.find(item => target === '#demo=' + item.id)
    ?? examples.find(item => item.id === 'aberdeen-delay')
    ?? examples.at(0)
}

// Imported workbooks use this inside their cancellable worker. Interactive
// edits and the built-in examples use the same rules on the main thread.
export function prepare(source: Scenario) {
  const scenario = prepareDecisions(source)
  return { scenario, issues: validate(scenario), questions: questions(scenario) }
}

export type Project = ReturnType<typeof prepare>
