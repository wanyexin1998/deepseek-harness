/**
 * `layout` namespace dictionaries for session-pane chrome. The frame's other
 * copy still comes from `common` — a namespace's translate function carries
 * its own keys plus the shared common vocabulary — so this file owns only the
 * strings the split presentation introduced.
 */
export const NS = 'layout'

/** Simplified Chinese dictionary and locale-key authority. */
export const zh = {
  'pane.close': '关闭 Pane',
  'pane.focus': '聚焦 Pane',
  'pane.untitled': '会话',
} satisfies Record<string, string>

/** Layout locale key union. */
export type LayoutLocaleKey = keyof typeof zh

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Session presentation chrome copy. */
    layout: LayoutLocaleKey
  }
}

/** English dictionary, complete against the Chinese key set. */
export const en = {
  'pane.close': 'Close pane',
  'pane.focus': 'Focus pane',
  'pane.untitled': 'Session',
} satisfies Record<LayoutLocaleKey, string>
