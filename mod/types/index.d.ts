/** An island's name, as the town server knows it. */
export type IslandName = string

declare module 'claude-code' {
  interface PluginState {
    'agent-arcadia': {
      /** The island the person picked; null follows the most recent activity. */
      pick: IslandName | null
    }
  }
}
