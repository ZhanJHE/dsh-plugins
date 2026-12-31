/**
 * Browser half of `btw`.
 *
 * When the local browser tab completes an admitted `/btw` command, it reads
 * the child Session id from the Host result and opens that root Session as an
 * embedded chat in the right Sidebar. No inference, clipboard access, storage
 * or polling lives here; DSH owns the layout, history and follow stream.
 */
window.__ModuleLoader__.load({
  id: '@local/btw',
  factory(_require) {
    const NS = 'btw'
    const DICT = {
      zh: {
        title: '旁支对话',
      },
      en: {
        title: 'Side conversation',
      },
    }
    const RESULT = /^Side conversation (\S+) opened(?:[.,]|$)/u
    const ADDRESS_PREFIX = 'dsh-resource://subagentchat/session/'

    function sideConversationIdFromResult(result) {
      if (result === null || typeof result !== 'object') return undefined
      if (typeof result.text !== 'string') return undefined
      const matched = RESULT.exec(result.text)
      return matched?.[1]
    }

    function sideChatAddress(sessionId) {
      return `${ADDRESS_PREFIX}${encodeURIComponent(sessionId)}`
    }

    return {
      inject: ['locale', 'sidebarRight'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'btw: dictionaries')

        ctx.effect(() => ctx.on('command/executed', (_sessionId, name, result) => {
          if (name !== 'btw') return
          const sideId = sideConversationIdFromResult(result)
          if (sideId === undefined) return
          try {
            ctx.sidebarRight.openResource(sideChatAddress(sideId), {
              kind: 'subagentchat',
              preferNewPane: true,
            })
          } catch (error) {
            console.warn('[btw] could not open the side conversation in the right Sidebar:', error)
          }
        }), 'btw: open side conversation in right Sidebar')
      },
    }
  },
})
