import type { PluginComponent } from './api';
import type { VNodeChild } from 'vue';
import { defineComponent } from 'vue';

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll } from 'vitest';
import { I18nProvider, useI18n } from '../i18n/I18nContext';
import { FrontendScopeContext } from '../components/plugins/FrontendPlugins';
import { activateFrontend, type Registration } from './runtime';
import type { FrontendPlugin } from './api';
const source = readFileSync(
  resolve(
    process.env.VETO_SOURCE_ROOT ?? '../../IdeaProjects/veto',
    'veto-builtin/src/main/resources/frontend/tools.js',
  ),
  'utf8',
);
let registration: Registration;
let Fields: PluginComponent<{ values: Record<string, unknown>; literal?: boolean }>;
let Locale: PluginComponent<{ locale: string; children?: VNodeChild }>;
beforeAll(async () => {
  const plugin = (await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
  )) as FrontendPlugin & { tools: string[]; Fields: typeof Fields; LocaleScope: typeof Locale };
  Fields = plugin.Fields;
  Locale = plugin.LocaleScope;
  registration = activateFrontend(
    plugin,
    {
      id: 'top.focess.builtin:tools',
      pluginId: 'top.focess.builtin',
      apiVersion: 2,
      source,
      tools: Object.fromEntries(plugin.tools.map((id) => [id, id])),
    },
    'sample',
    'agent',
    new AbortController().signal,
  );
});
export const BuiltinToolTestScope = defineComponent(
  (_: { children?: VNodeChild }, { slots }) => {
    return () => {
      const children = slots.default?.();
      return (
        <I18nProvider>
          <FrontendScopeContext.Provider
            value={{ session: 'sample', agent: 'agent', registrations: [registration] }}
          >
            {children}
          </FrontendScopeContext.Provider>
        </I18nProvider>
      );
    };
  },
  { name: 'BuiltinToolTestScope', inheritAttrs: false },
);

export function BuiltinFields(props: { values: Record<string, unknown>; literal?: boolean }) {
  const { lang } = useI18n();
  return (
    <Locale locale={lang}>
      <Fields {...props} />
    </Locale>
  );
}
