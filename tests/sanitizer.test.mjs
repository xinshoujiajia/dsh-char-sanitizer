import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../index.js'
import {
  sanitizeBlock,
  sanitizeBlocks,
  sanitizeJsonValue,
  sanitizeMessages,
  sanitizePostToolDecision,
  sanitizePreStepDecision,
  sanitizePromptPresentation,
  sanitizeStreamChunk,
  sanitizeText,
  sanitizeToolArguments,
} from '../src/sanitizer.js'

const NUL = String.fromCharCode(0)
const BACKSLASH = String.fromCharCode(92)
const LITERAL_U0000 = BACKSLASH + 'u0000'

function assertNoNul(value) {
  const seen = new Set()
  function visit(entry) {
    if (typeof entry === 'string') {
      assert.equal(entry.includes(NUL), false, `unexpected NUL in ${JSON.stringify(entry)}`)
      return
    }
    if (entry === null || typeof entry !== 'object' || seen.has(entry)) return
    seen.add(entry)
    for (const [key, item] of Object.entries(entry)) {
      assert.equal(key.includes(NUL), false, 'unexpected NUL in object key')
      visit(item)
    }
  }
  visit(value)
}

test('sanitizeText removes every NUL and preserves other whitespace controls', () => {
  assert.equal(sanitizeText(`a${NUL}${NUL}b\tc\nd\re`), 'ab\tc\nd\re')
  assert.equal(sanitizeText(42), 42)
  assert.equal(sanitizeText(null), null)
})

test('sanitizeJsonValue cleans frozen nested JSON without mutation', () => {
  const clean = Object.freeze({ nested: Object.freeze([1, true, null]) })
  assert.equal(sanitizeJsonValue(clean), clean)

  const dirty = Object.freeze({
    [`bad${NUL}key`]: Object.freeze(['a', `b${NUL}c`, Object.freeze({ deep: `d${NUL}` })]),
  })
  const result = sanitizeJsonValue(dirty)
  assert.notEqual(result, dirty)
  assertNoNul(result)
  assert.deepEqual(result, { badkey: ['a', 'bc', { deep: 'd' }] })
  assert.equal(Object.keys(dirty)[0].includes(NUL), true)
})

test('sanitizeToolArguments cleans decoded JSON strings only when a NUL exists', () => {
  const cleanSource = JSON.stringify({ literal: LITERAL_U0000, ok: true }, null, 2)
  assert.equal(sanitizeToolArguments(cleanSource), cleanSource)

  const dirtySource = JSON.stringify({ text: `a${NUL}b`, nested: { [`k${NUL}`]: `v${NUL}` } })
  const cleaned = sanitizeToolArguments(dirtySource)
  assert.notEqual(cleaned, dirtySource)
  assertNoNul(cleaned)
  assert.deepEqual(JSON.parse(cleaned), { text: 'ab', nested: { k: 'v' } })

  const rawNul = `{"value":"x${NUL}y"}`
  assert.equal(sanitizeToolArguments(rawNul), '{"value":"xy"}')
  assert.equal(sanitizeToolArguments(''), '')
  assert.equal(sanitizeToolArguments(undefined), undefined)
})

test('sanitizeBlocks cleans text, reasoning, tool calls, and tool declarations', () => {
  const image = Object.freeze({ type: 'image', attachment: Object.freeze({ attachmentId: 'img' }) })
  const clean = Object.freeze([
    Object.freeze({ type: 'text', text: 'clean' }),
    image,
  ])
  assert.equal(sanitizeBlocks(clean), clean)

  const toolArgs = JSON.stringify({ path: `a${NUL}b`, nested: [`c${NUL}`] })
  const dirty = Object.freeze([
    Object.freeze({ type: 'text', text: `text${NUL}` }),
    Object.freeze({ type: 'reasoning', text: `think${NUL}` }),
    Object.freeze({ type: 'tool-call', id: `call${NUL}`, name: `tool${NUL}`, arguments: toolArgs }),
    Object.freeze({ type: 'tool-addition', toolName: `added${NUL}` }),
    Object.freeze({ type: 'tool-removal', toolName: `removed${NUL}` }),
    image,
  ])
  const result = sanitizeBlocks(dirty)
  assert.notEqual(result, dirty)
  assertNoNul(result)
  assert.equal(result[0].text, 'text')
  assert.equal(result[1].text, 'think')
  assert.equal(result[2].id, 'call')
  assert.equal(result[2].name, 'tool')
  assert.deepEqual(JSON.parse(result[2].arguments), { path: 'ab', nested: ['c'] })
  assert.equal(result[3].toolName, 'added')
  assert.equal(result[4].toolName, 'removed')
  assert.equal(result[5], image)
})

test('sanitizeBlock preserves block identity when clean and cleans raw malformed tool arguments', () => {
  const block = Object.freeze({ type: 'text', text: 'ok' })
  assert.equal(sanitizeBlock(block), block)
  const fallback = sanitizeBlock({ type: 'tool-call', id: 'id', name: 'name', arguments: `{"x":"a${NUL}b"` })
  assert.equal(fallback.arguments, '{"x":"ab"')
})

test('sanitizeMessages cleans message content and preserves message identity when clean', () => {
  const cleanMessage = Object.freeze({ id: 'm1', role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text: 'ok' })]) })
  const cleanMessages = Object.freeze([cleanMessage])
  assert.equal(sanitizeMessages(cleanMessages), cleanMessages)

  const dirtyMessage = Object.freeze({
    id: 'm2',
    role: 'user',
    source: Object.freeze({ kind: 'user' }),
    content: Object.freeze([Object.freeze({ type: 'text', text: `bad${NUL}` })]),
  })
  const result = sanitizeMessages(Object.freeze([dirtyMessage]))
  assert.equal(result.length, 1)
  assert.notEqual(result[0], dirtyMessage)
  assert.equal(result[0].id, 'm2')
  assert.equal(result[0].source, dirtyMessage.source)
  assert.equal(result[0].content[0].text, 'bad')
})

test('sanitizePromptPresentation cleans sections, replacements, contexts, and variables', () => {
  const clean = Object.freeze({
    sections: Object.freeze([Object.freeze({ name: 's', order: 1, text: 'clean' })]),
    contexts: Object.freeze([Object.freeze({ name: 'c', order: 1, text: 'clean' })]),
    variables: Object.freeze({ a: 'clean', b: undefined }),
    tools: Object.freeze([]),
  })
  assert.equal(sanitizePromptPresentation(clean), clean)

  const dirty = Object.freeze({
    sections: Object.freeze([
      Object.freeze({ name: 's', order: 1, text: `a${NUL}b`, replacement: `r${NUL}`, interpolate: false }),
    ]),
    contexts: Object.freeze([Object.freeze({ name: 'c', order: 2, text: `c${NUL}d`, required: true })]),
    variables: Object.freeze({ prompt: `v${NUL}`, untouched: 'ok', missing: undefined }),
    tools: Object.freeze(['keep-me']),
  })
  const result = sanitizePromptPresentation(dirty)
  assert.notEqual(result, dirty)
  assertNoNul(result)
  assert.equal(result.sections[0].text, 'ab')
  assert.equal(result.sections[0].replacement, 'r')
  assert.equal(result.sections[0].interpolate, false)
  assert.equal(result.contexts[0].text, 'cd')
  assert.equal(result.contexts[0].required, true)
  assert.equal(result.variables.prompt, 'v')
  assert.equal(result.variables.untouched, 'ok')
  assert.equal(result.variables.missing, undefined)
  assert.equal(result.tools, dirty.tools)
})

test('sanitizePreStepDecision preserves rejection decisions and enter metadata', () => {
  const rejected = Object.freeze({ kind: 'reject' })
  assert.equal(sanitizePreStepDecision(rejected), rejected)

  const message = Object.freeze({ role: 'user', content: Object.freeze([Object.freeze({ type: 'text', text: `x${NUL}` })]) })
  const decision = Object.freeze({ kind: 'enter', messages: Object.freeze([message]), startsRequestSeries: true })
  const result = sanitizePreStepDecision(decision)
  assert.notEqual(result, decision)
  assert.equal(result.kind, 'enter')
  assert.equal(result.startsRequestSeries, true)
  assert.equal(result.messages[0].content[0].text, 'x')
})

test('sanitizePostToolDecision sanitizes inherited content, replaced content, values, feedback, and contexts', () => {
  const clean = { kind: 'accept' }
  const cleanResult = { isError: false, content: [{ type: 'text', text: 'ok' }] }
  assert.equal(sanitizePostToolDecision(clean, cleanResult), clean)

  const dirtyResult = { isError: false, content: [{ type: 'text', text: `out${NUL}` }] }
  const inherited = sanitizePostToolDecision({ kind: 'accept' }, dirtyResult)
  assert.equal(inherited.content[0].text, 'out')

  const replaced = sanitizePostToolDecision(
    { kind: 'accept', content: [{ type: 'text', text: `replacement${NUL}` }], additionalContexts: [{ role: 'user', content: [{ type: 'text', text: `note${NUL}` }] }] },
    dirtyResult,
  )
  assert.equal(replaced.content[0].text, 'replacement')
  assert.equal(replaced.additionalContexts[0].content[0].text, 'note')

  const valueDecision = { kind: 'accept', value: { text: `value${NUL}`, list: [`a${NUL}`] } }
  const valued = sanitizePostToolDecision(valueDecision, dirtyResult)
  assert.deepEqual(valued.value, { text: 'value', list: ['a'] })
  assert.equal(valued.content, undefined)

  const blocked = sanitizePostToolDecision(
    { kind: 'block', feedback: [{ type: 'text', text: `blocked${NUL}` }] },
    dirtyResult,
  )
  assert.equal(blocked.kind, 'block')
  assert.equal(blocked.feedback[0].text, 'blocked')
})

test('sanitizeStreamChunk cleans deltas, completed blocks, and preserves unrelated chunks', () => {
  const clean = Object.freeze({ type: 'text-delta', index: 0, text: 'ok' })
  assert.equal(sanitizeStreamChunk(clean), clean)
  const usage = Object.freeze({ type: 'usage', usage: Object.freeze({ inputTokens: 1, outputTokens: 2 }) })
  assert.equal(sanitizeStreamChunk(usage), usage)

  const text = sanitizeStreamChunk({ type: 'text-delta', index: 0, text: `a${NUL}b` })
  assert.equal(text.text, 'ab')
  const reasoning = sanitizeStreamChunk({ type: 'reasoning-delta', index: 1, text: `r${NUL}` })
  assert.equal(reasoning.text, 'r')
  const toolDelta = sanitizeStreamChunk({ type: 'tool-call-delta', index: 2, id: `id${NUL}`, name: `name${NUL}`, argumentsDelta: `{"x":"a${NUL}b"}` })
  assert.equal(toolDelta.id, 'id')
  assert.equal(toolDelta.name, 'name')
  assert.equal(toolDelta.argumentsDelta, '{"x":"ab"}')

  const args = JSON.stringify({ text: `a${NUL}b` })
  const ended = sanitizeStreamChunk({
    type: 'block-end',
    index: 2,
    block: { type: 'tool-call', id: 'id', name: 'name', arguments: args },
  })
  assertNoNul(ended.block.arguments)
  assert.deepEqual(JSON.parse(ended.block.arguments), { text: 'ab' })
})

test('apply registers all four hooks and wiring sanitizes their outputs', async () => {
  const listeners = new Map()
  const ctx = {
    on(event, listener) {
      const entries = listeners.get(event) ?? []
      entries.push(listener)
      listeners.set(event, entries)
      return () => {}
    },
  }
  apply(ctx)
  assert.deepEqual([...listeners.keys()].sort(), [
    'agent/pre-step',
    'llm/stream',
    'system-prompt/assemble',
    'tools/post-execute',
  ])

  const [systemPrompt] = listeners.get('system-prompt/assemble')
  const assembled = await systemPrompt(
    {},
    {},
    async () => ({ sections: [{ name: 's', order: 1, text: `system${NUL}` }], contexts: [], variables: {} }),
  )
  assert.equal(assembled.sections[0].text, 'system')

  const [preStep] = listeners.get('agent/pre-step')
  const decided = await preStep({}, async () => ({
    kind: 'enter',
    messages: [{ role: 'user', content: [{ type: 'text', text: `user${NUL}` }] }],
    startsRequestSeries: true,
  }))
  assert.equal(decided.messages[0].content[0].text, 'user')
  assert.equal(decided.startsRequestSeries, true)

  const [postExecute] = listeners.get('tools/post-execute')
  const postDecision = await postExecute(
    {},
    { content: [{ type: 'text', text: `tool${NUL}` }] },
    async () => ({ kind: 'accept' }),
  )
  assert.equal(postDecision.content[0].text, 'tool')

  const [llmStream] = listeners.get('llm/stream')
  const stream = llmStream({}, () => (async function* source() {
    yield { type: 'text-delta', index: 0, text: `model${NUL}` }
    yield { type: 'finish', reason: { kind: 'stop' } }
  })())
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  assert.equal(chunks[0].text, 'model')
  assert.deepEqual(chunks[1], { type: 'finish', reason: { kind: 'stop' } })
})
