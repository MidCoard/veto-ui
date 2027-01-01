import type { VNodeChild } from 'vue';
import { readScope } from '../../state/vue';
import { FrontendReference, FrontendScopeContext } from './FrontendPlugins';

/** The host recognizes the token syntax; each selected plugin chooses its renderer and reader. */
export function PluginText({ text }: { text: string }) {
  const scope = readScope(FrontendScopeContext);
  if (!scope) return <>{text}</>;
  const parts: VNodeChild[] = [];
  let at = 0;
  for (const match of text.matchAll(/\[([A-Z][A-Z0-9_]{0,47}):([^\]\s]{1,256})\]/g)) {
    parts.push(text.slice(at, match.index));
    parts.push(
      <FrontendReference
        key={`${scope.session}:${scope.agent}:${match[0]}:${match.index}`}
        tokenType={match[1]}
        reference={match[2]}
        fallback={match[0]}
      />,
    );
    at = match.index + match[0].length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}
export function pluginChildren(children?: VNodeChild): VNodeChild {
  return (Array.isArray(children) ? children : [children]).map((child) =>
    typeof child === 'string' ? <PluginText text={child} /> : child,
  );
}
