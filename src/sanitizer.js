const NUL = String.fromCharCode(0)

/**
 * Remove NUL characters from a text value. Other whitespace and control
 * characters are preserved. Non-string values pass through unchanged.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function sanitizeText(value) {
  if (typeof value !== 'string' || !value.includes(NUL)) return value
  return value.replaceAll(NUL, '')
}

function hasNulInJson(value) {
  if (typeof value === 'string') return value.includes(NUL)
  if (Array.isArray(value)) return value.some(hasNulInJson)
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      if (key.includes(NUL) || hasNulInJson(entry)) return true
    }
  }
  return false
}

/**
 * Return a sanitized JSON value, preserving reference identity when clean.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
export function sanitizeJsonValue(value) {
  if (typeof value === 'string') return sanitizeText(value)
  if (Array.isArray(value)) {
    let changed = false
    const entries = value.map((entry) => {
      const next = sanitizeJsonValue(entry)
      if (next !== entry) changed = true
      return next
    })
    return changed ? entries : value
  }
  if (value !== null && typeof value === 'object') {
    let changed = false
    const entries = []
    for (const [key, entry] of Object.entries(value)) {
      const nextKey = sanitizeText(key)
      const nextEntry = sanitizeJsonValue(entry)
      if (nextKey !== key || nextEntry !== entry) changed = true
      entries.push([nextKey, nextEntry])
    }
    return changed ? Object.fromEntries(entries) : value
  }
  return value
}

/**
 * A tool-call argument string is JSON source. Remove NUL from decoded JSON
 * strings and keys, then re-serialize only when something actually changed.
 * Malformed JSON falls back to removing raw NUL bytes from its source.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function sanitizeToolArguments(value) {
  if (typeof value !== 'string' || !value.length) return value
  try {
    const parsed = JSON.parse(value)
    if (!hasNulInJson(parsed)) return value
    return JSON.stringify(sanitizeJsonValue(parsed))
  } catch {
    return sanitizeText(value)
  }
}

/**
 * @param {any} block
 * @returns {any}
 */
export function sanitizeBlock(block) {
  if (block === null || typeof block !== 'object') return block
  switch (block.type) {
    case 'text':
    case 'reasoning': {
      const text = sanitizeText(block.text)
      return text === block.text ? block : { ...block, text }
    }
    case 'tool-call': {
      const id = sanitizeText(block.id)
      const name = sanitizeText(block.name)
      const args = sanitizeToolArguments(block.arguments)
      return id === block.id && name === block.name && args === block.arguments
        ? block
        : { ...block, id, name, arguments: args }
    }
    case 'tool-addition':
    case 'tool-removal': {
      const toolName = sanitizeText(block.toolName)
      return toolName === block.toolName ? block : { ...block, toolName }
    }
    default:
      return block
  }
}

/**
 * Sanitize ContentBlock arrays without mutating frozen input arrays.
 * Returns the original array when no block changed.
 *
 * @param {unknown} blocks
 * @returns {unknown}
 */
export function sanitizeBlocks(blocks) {
  if (!Array.isArray(blocks)) return blocks
  let changed = false
  const entries = blocks.map((block) => {
    const next = sanitizeBlock(block)
    if (next !== block) changed = true
    return next
  })
  return changed ? entries : blocks
}

/**
 * Sanitize durable messages (user messages or additionalContexts).
 *
 * @param {unknown} messages
 * @returns {unknown}
 */
export function sanitizeMessages(messages) {
  if (!Array.isArray(messages)) return messages
  let changed = false
  const entries = messages.map((message) => {
    if (message === null || typeof message !== 'object' || !Array.isArray(message.content)) return message
    const content = sanitizeBlocks(message.content)
    if (content === message.content) return message
    changed = true
    return { ...message, content }
  })
  return changed ? entries : messages
}

/**
 * Sanitize a PromptPresentation from system-prompt/assemble. Text is
 * interpolated after this waterfall, so variables must be cleaned too.
 *
 * @param {any} presentation
 * @returns {any}
 */
export function sanitizePromptPresentation(presentation) {
  if (presentation === null || typeof presentation !== 'object') return presentation
  let changed = false

  let sections = presentation.sections
  if (Array.isArray(sections)) {
    let sectionChanged = false
    const entries = sections.map((section) => {
      if (section === null || typeof section !== 'object') return section
      const text = sanitizeText(section.text)
      const replacement = sanitizeText(section.replacement)
      if (text === section.text && replacement === section.replacement) return section
      sectionChanged = true
      return { ...section, text, ...(replacement !== section.replacement ? { replacement } : {}) }
    })
    if (sectionChanged) {
      changed = true
      sections = entries
    }
  }

  let contexts = presentation.contexts
  if (Array.isArray(contexts)) {
    let contextChanged = false
    const entries = contexts.map((context) => {
      if (context === null || typeof context !== 'object') return context
      const text = sanitizeText(context.text)
      if (text === context.text) return context
      contextChanged = true
      return { ...context, text }
    })
    if (contextChanged) {
      changed = true
      contexts = entries
    }
  }

  let variables = presentation.variables
  if (variables !== null && typeof variables === 'object' && !Array.isArray(variables)) {
    let variablesChanged = false
    const entries = []
    for (const [name, value] of Object.entries(variables)) {
      const next = sanitizeText(value)
      if (next !== value) variablesChanged = true
      entries.push([name, next])
    }
    if (variablesChanged) {
      changed = true
      variables = Object.fromEntries(entries)
    }
  }

  return changed ? { ...presentation, sections, contexts, variables } : presentation
}

/**
 * Sanitize a pre-step decision while preserving startsRequestSeries and all
 * other fields.
 *
 * @param {any} decision
 * @returns {any}
 */
export function sanitizePreStepDecision(decision) {
  if (decision === null || typeof decision !== 'object' || decision.kind !== 'enter') return decision
  const messages = sanitizeMessages(decision.messages)
  return messages === decision.messages ? decision : { ...decision, messages }
}

/**
 * Sanitize the final tools/post-execute decision. An accept without its own
 * content inherits the tool result content, so that content is cleaned too.
 *
 * @param {any} decision
 * @param {any} result
 * @returns {any}
 */
export function sanitizePostToolDecision(decision, result) {
  if (decision === null || typeof decision !== 'object') return decision
  let next = decision

  if (next.kind === 'accept') {
    const hasValue = Object.hasOwn(next, 'value')
    const hasContent = Object.hasOwn(next, 'content')
    if (hasValue && !hasContent) {
      const value = sanitizeJsonValue(next.value)
      if (value !== next.value) next = { ...next, value }
    } else if (!hasValue) {
      const source = hasContent ? next.content : result?.content
      const content = sanitizeBlocks(source)
      if (hasContent) {
        if (content !== next.content) next = { ...next, content }
      } else if (content !== source) {
        next = { ...next, content }
      }
    }
  } else if (next.kind === 'block') {
    const feedback = sanitizeBlocks(next.feedback)
    if (feedback !== next.feedback) next = { ...next, feedback }
  }

  if (Array.isArray(next.additionalContexts)) {
    const additionalContexts = sanitizeMessages(next.additionalContexts)
    if (additionalContexts !== next.additionalContexts) {
      next = { ...next, additionalContexts }
    }
  }

  return next
}

/**
 * Sanitize one streamed model chunk. Completed tool-call blocks receive full
 * JSON-aware cleanup; text and reasoning deltas are cleaned incrementally.
 *
 * @param {any} chunk
 * @returns {any}
 */
export function sanitizeStreamChunk(chunk) {
  if (chunk === null || typeof chunk !== 'object') return chunk
  switch (chunk.type) {
    case 'text-delta':
    case 'reasoning-delta': {
      const text = sanitizeText(chunk.text)
      return text === chunk.text ? chunk : { ...chunk, text }
    }
    case 'tool-call-delta': {
      const id = sanitizeText(chunk.id)
      const name = sanitizeText(chunk.name)
      const argumentsDelta = sanitizeText(chunk.argumentsDelta)
      if (id === chunk.id && name === chunk.name && argumentsDelta === chunk.argumentsDelta) return chunk
      const next = { ...chunk, id, argumentsDelta }
      if (name !== chunk.name) next.name = name
      return next
    }
    case 'block-end': {
      const block = sanitizeBlock(chunk.block)
      return block === chunk.block ? chunk : { ...chunk, block }
    }
    default:
      return chunk
  }
}
