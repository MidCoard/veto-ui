import { FButton } from '@focess/ui';
import { defineComponent, h, shallowRef, type VNodeChild } from 'vue';
import { refractor } from 'refractor';
import kotlin from 'refractor/kotlin';
import powershell from 'refractor/powershell';
import type { RootContent } from 'hast';
import { useI18n } from '../i18n/I18nContext';

refractor.register(kotlin);
refractor.register(powershell);

function token(node: RootContent): VNodeChild {
  if (node.type === 'text') return node.value;
  if (node.type === 'element') return h('span', { class: node.properties.className }, node.children.map(token));
  return null;
}

interface CodeHighlightProps {
  code: string;
  language?: string;
  className?: string;
  showLineNumbers?: boolean;
}

const CodeHighlight = defineComponent(
  (props: CodeHighlightProps) => {
    const copyResult = shallowRef<{ code: string; copied: boolean }>();
    return () => {
      const { code, language = 'text', className = '', showLineNumbers = true } = props;
      const { t } = useI18n();
      const result = copyResult.value?.code === code ? copyResult.value.copied : undefined;

      const handleCopy = async () => {
        copyResult.value = undefined;
        try {
          await navigator.clipboard.writeText(code);
          copyResult.value = { code, copied: true };
        } catch {
          const focused = document.activeElement;
          const textarea = document.createElement('textarea');
          textarea.value = code;
          textarea.readOnly = true;
          textarea.style.position = 'fixed';
          textarea.style.opacity = '0';
          document.body.appendChild(textarea);
          try {
            textarea.select();
            copyResult.value = { code, copied: document.execCommand('copy') };
          } catch {
            copyResult.value = { code, copied: false };
          } finally {
            textarea.remove();
            if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
          }
        }
      };

      return (
        // Code blocks keep a fixed dark surface in both themes — like a terminal
        // window embedded in the page. Toolbar colors are therefore fixed too.
        <div
          class={`relative group rounded overflow-hidden border border-rule code-surface bg-codebg ${className}`}
        >
          {/* Toolbar */}
          <div class="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-white/10">
            <span translate="no" class="break-all text-[11px] text-[#9AA7B6] font-mono uppercase tracking-wider">
              {language}
            </span>
            <FButton
              variant="ghost"
              size="sm"
              onClick={handleCopy}
              class="flex items-center gap-1.5 text-xs text-[#9AA7B6] hover:text-[#DDE3EA]
                     transition-colors px-2 py-0.5 rounded hover:bg-white/5"
            >
              {result ? (
                <>
                  <svg
                    aria-hidden="true"
                    class="w-3.5 h-3.5 text-pass"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width={2} d="M5 13l4 4L19 7" />
                  </svg>
                  <span class="text-pass">{t('code.copy')}</span>
                </>
              ) : (
                <>
                  <svg
                    aria-hidden="true"
                    class="w-3.5 h-3.5"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width={2}
                      d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"
                    />
                  </svg>
                  <span>{t('code.copy')}</span>
                </>
              )}
            </FButton>
            <span role="status" class={result === undefined ? 'sr-only' : 'basis-full text-xs'}>
              {result === undefined ? '' : t(result ? 'code.copied' : 'code.copyFailed')}
            </span>
          </div>

          {/* Code */}
          <pre tabindex={0} class="overflow-auto p-3 text-[13px] text-[#abb2bf]">
            <code translate="no" class="flex">
              <span aria-hidden="true" class="mr-4 select-none text-right text-[#9AA7B6]">
                {showLineNumbers
                  ? code
                      .split('\n')
                      .map((_, i) => i + 1)
                      .join('\n')
                  : ''}
              </span>
              <span>
                {refractor.registered(language) ? refractor.highlight(code, language).children.map(token) : code}
              </span>
            </code>
          </pre>
        </div>
      );
    };
  },
  { props: ['code', 'language', 'className', 'showLineNumbers'] },
);
export default CodeHighlight;
