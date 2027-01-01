export interface PluginLabel { fallback: string; translations: Record<string, string> }
export interface PluginAction { target: 'SERVER' | 'RESET'; id: string }
export type PluginNode =
  | { type: 'text'; text: PluginLabel }
  | { type: 'button'; label: PluginLabel; action: PluginAction }
  | { type: 'group'; direction: 'ROW' | 'COLUMN'; children: PluginNode[] };
export interface PluginView { content: PluginNode[]; resetAfterMillis: number; resetOnHidden: boolean }
