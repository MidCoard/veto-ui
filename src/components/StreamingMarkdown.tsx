import { FButton } from '@focess/ui';
import { pluginChildren } from './plugins/PluginReferences';
import { QuoteChecks, ActiveCitation, type QuoteOrigin } from './QuoteChecks';
import { defineComponent, h, shallowRef, type VNodeChild } from 'vue';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import type { Element, RootContent as HtmlNode } from 'hast';
import remarkGfm from 'remark-gfm';
import CodeHighlight from './CodeHighlight';
import remarkCjkAutolinks from '../lib/remarkCjkAutolinks';
import MermaidDiagram from './MermaidDiagram';
import type { Root, RootContent } from 'mdast';
import { useI18n } from '../i18n/I18nContext';

function remarkDiagramBudget() {
  return (tree: Root) => {
    let count = 0;
    const walk = (node: Root | RootContent) => {
      if (node.type === 'code' && node.lang?.toLowerCase() === 'mermaid') {
        node.data = { ...node.data, hProperties: { 'data-diagram-auto': String(count++ < 3) } };
      }
      if ('children' in node) node.children.forEach(walk);
    };
    walk(tree);
  };
}

const MarkdownImage = defineComponent(
  (props: { src?: string; alt?: string }) => {
    const loaded = shallowRef(false);
    return () => {
      const { src, alt } = props;
      if (!src) return <span>{alt}</span>;
      const { t } = useI18n();
      if (!loaded.value)
        return (
          <FButton
            variant="ghost"
            size="sm"
            class="text-accent underline"
            onClick={() => {
              loaded.value = true;
            }}
          >
            {t('diagram.loadImage')}: {alt || src}
          </FButton>
        );
      return <img src={src} alt={alt ?? ''} loading="lazy" referrerpolicy="no-referrer" class="max-w-full" />;
    };
  },
  { props: ['src', 'alt'] },
);

const markdown = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkCjkAutolinks)
  .use(remarkDiagramBudget)
  .use(remarkRehype, {
    handlers: { html: (_state, node) => ({ type: 'text', value: node.value }) },
  });

function safeLink(value: unknown) {
  if (typeof value !== 'string') return;
  if (/^cite:[A-Za-z0-9_-]{1,64}$/.test(value)) return value;
  try {
    if (
      ['http:', 'https:', 'mailto:', 'irc:', 'ircs:', 'xmpp:'].includes(new URL(value, document.baseURI).protocol)
    )
      return value;
  } catch {
    return;
  }
}

function renderNode(node: HtmlNode, streaming: boolean): VNodeChild {
  if (node.type === 'text') return node.value;
  if (node.type !== 'element') return null;
  const { tagName, properties } = node;
  const block = tagName === 'pre' ? node.children[0] : undefined;
  if (block?.type === 'element' && block.tagName === 'code') {
    const language = /language-([\w+-]+)/.exec(String(block.properties.className ?? ''))?.[1] ?? 'text';
    const code = block.children
      .map((child) => (child.type === 'text' ? child.value : ''))
      .join('')
      .replace(/\n$/, '');
    if (language.toLowerCase() === 'mermaid') {
      return (
        <MermaidDiagram
          code={code}
          isStreaming={streaming}
          autoRender={block.properties['data-diagram-auto'] !== 'false'}
        />
      );
    }
    return <CodeHighlight code={code} language={language} className="my-3" />;
  }
  const children = node.children.map((child) => renderNode(child, streaming));
  const custom = markdownComponents[tagName];
  if (custom)
    return custom({
      node,
      children,
      href: safeLink(properties.href),
      src: safeLink(properties.src),
      alt: String(properties.alt ?? ''),
    });
  return h(tagName, { ...properties, class: properties.className }, children);
}

type MarkdownElement = {
  node: Element;
  children: VNodeChild[];
  href?: string;
  src?: string;
  alt?: string;
};

/**
 * Streaming Markdown Renderer — Audit Ledger styling.
 * Paper text, panel code blocks with rule borders, accent links/accents.
 * Renders incremental content during streaming; a accent cursor marks
 * content still arriving.
 */
interface StreamingMarkdownProps {
  content: string;
  className?: string;
  isStreaming?: boolean;
  quoteOrigin?: QuoteOrigin;
}

const markdownComponents: Record<string, (props: MarkdownElement) => VNodeChild> = {
  img({ src, alt }) {
    return <MarkdownImage key={src} src={src} alt={alt} />;
  },
  code({ children }) {
    return (
      <code
        translate="no"
        class="bg-raised border border-rule text-accent px-1.5 py-0.5 rounded text-sm font-mono"
      >
        {pluginChildren(children)}
      </code>
    );
  },
  a({ href, children }) {
    if (href && /^cite:[A-Za-z0-9_-]{1,64}$/.test(href))
      return <ActiveCitation id={href.slice(5)}>{children}</ActiveCitation>;
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        class="text-accent hover:text-accent/80 underline underline-offset-2"
      >
        {children}
      </a>
    );
  },
  table({ children }) {
    return (
      <div class="overflow-x-auto my-3">
        <table class="min-w-full border-collapse border border-rule text-sm">{pluginChildren(children)}</table>
      </div>
    );
  },
  th({ children }) {
    return (
      <th class="border border-rule bg-panel px-3 py-2 text-left font-medium text-paper">
        {pluginChildren(children)}
      </th>
    );
  },
  td({ children }) {
    return <td class="border border-rule px-3 py-2 text-paper/80">{pluginChildren(children)}</td>;
  },
  blockquote({ children }) {
    return (
      <blockquote class="border-l-2 border-accent/50 pl-4 text-dim my-3">{pluginChildren(children)}</blockquote>
    );
  },
  h1({ children }) {
    return <h1 class="text-2xl font-semibold text-paper mt-6 mb-3">{pluginChildren(children)}</h1>;
  },
  h2({ children }) {
    return <h2 class="text-xl font-semibold text-paper mt-5 mb-2">{pluginChildren(children)}</h2>;
  },
  h3({ children }) {
    return <h3 class="text-lg font-medium text-paper mt-4 mb-2">{pluginChildren(children)}</h3>;
  },
  p({ children }) {
    return <p class="leading-relaxed my-2 text-paper/85">{pluginChildren(children)}</p>;
  },
  ul({ children }) {
    return <ul class="list-disc list-outside pl-5 space-y-1 my-2 text-paper/85">{pluginChildren(children)}</ul>;
  },
  ol({ node, children }) {
    return (
      <ol
        start={typeof node.properties.start === 'number' ? node.properties.start : undefined}
        class="list-decimal list-outside pl-5 space-y-1 my-2 text-paper/85"
      >
        {pluginChildren(children)}
      </ol>
    );
  },
  li({ children }) {
    return <li class="pl-1 [&>p:first-child]:inline [&>p:first-child]:my-0">{pluginChildren(children)}</li>;
  },
  hr() {
    return <hr class="border-rule my-6" />;
  },
};

const StreamingMarkdown = ({
  content,
  className = '',
  isStreaming = false,
  quoteOrigin,
}: StreamingMarkdownProps) => {
  const tree = markdown.runSync(markdown.parse(content), { value: content });
  return (
    <div class={`max-w-none ${className}`}>
      <QuoteChecks origin={quoteOrigin} body={content} streaming={isStreaming}>
        {tree.children.map((child) => renderNode(child, isStreaming))}
      </QuoteChecks>
      {isStreaming && content.length > 0 && !content.endsWith('\n') && (
        <span aria-hidden="true" class="inline-block w-2 h-4 bg-accent motion-safe:animate-pulse ml-0.5" />
      )}
    </div>
  );
};

export default StreamingMarkdown;
