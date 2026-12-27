import {
  sanitizePostToolDecision,
  sanitizePreStepDecision,
  sanitizePromptPresentation,
  sanitizeStreamChunk,
} from './src/sanitizer.js'

/**
 * Clean model-visible text before the agent loop commits it to the Session log.
 * The final loop-built request is frozen and cannot be rewritten by a plugin.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
    return sanitizePromptPresentation(await next())
  })

  ctx.on('agent/pre-step', async (_payload, next) => {
    return sanitizePreStepDecision(await next())
  })

  ctx.on('tools/post-execute', async (_exec, result, next) => {
    return sanitizePostToolDecision(await next(), result)
  })

  ctx.on('llm/stream', (_options, next) => {
    const stream = next()
    return (async function* sanitizedStream() {
      for await (const chunk of stream) {
        yield sanitizeStreamChunk(chunk)
      }
    })()
  })
}
