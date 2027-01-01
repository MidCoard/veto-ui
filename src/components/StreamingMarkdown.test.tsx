import { act, fireEvent, render } from '../test/render';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nContext';
import StreamingMarkdown from './StreamingMarkdown';

describe('StreamingMarkdown lists', () => {
  it('keeps loose-list markers beside the first paragraph', () => {
    const { container } = render(<StreamingMarkdown content={'- First item\n\n- Second item'} />);

    const list = container.querySelector('ul');
    const items = container.querySelectorAll('li');

    expect(list).not.toBeNull();
    expect(list?.className).toContain('list-outside');
    expect(list?.className).toContain('pl-5');
    expect(items).toHaveLength(2);
    expect(items[0].querySelector('p')).not.toBeNull();
    expect(items[0].className).toContain('[&>p:first-child]:inline');
    expect(items[0].className).toContain('[&>p:first-child]:my-0');
  });

  it('uses the same aligned layout for compact ordered lists', () => {
    const { container } = render(<StreamingMarkdown content={'7. First item\n8. Second item'} />);

    const list = container.querySelector('ol');

    expect(list?.className).toContain('list-outside');
    expect(list).toHaveAttribute('start', '7');
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });

  it('leaves untrusted schemes inert in links and images', () => {
    const { container } = render(
      <StreamingMarkdown content={'[open](javascript:alert%281%29) ![example](data:text/html,unsafe)'} />,
    );
    expect(container.querySelector('a[href],img,button')).toBeNull();
    expect(container.textContent).toContain('example');
  });

  it('does not render raw HTML from agent or tool content', () => {
    const { container } = render(<StreamingMarkdown content={'<img src="x" onerror="window.__xss = true">'} />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('<img src="x" onerror="window.__xss = true">');
  });
});

describe('StreamingMarkdown code blocks', () => {
  const fence = String.fromCharCode(96).repeat(3);
  const renderCode = (code: string) =>
    render(
      <I18nProvider>
        <StreamingMarkdown content={`${fence}\n${code}\n${fence}`} />
      </I18nProvider>,
    );

  it.each(['echo ready', ''])('renders an unlabeled fenced block (%j) as preformatted code', (code) => {
    const { container, getByRole } = renderCode(code);
    expect(container.querySelector('pre code')).not.toBeNull();
    expect(getByRole('button', { name: 'Copy' })).toBeEnabled();
  });

  it('reports a failed clipboard fallback and keeps focus on the Copy button', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const execCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const fallback = vi.fn(() => false);
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard unavailable'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: fallback });
    try {
      const view = renderCode('echo ready');
      const button = view.getByRole('button', { name: 'Copy' });
      button.focus();
      await act(() => fireEvent.click(button));
      expect(writeText).toHaveBeenCalledWith('echo ready');
      expect(fallback).toHaveBeenCalledWith('copy');
      expect(view.getByRole('status')).toHaveTextContent('Could not copy');
      expect(button).toHaveFocus();
      expect(document.querySelector('textarea')).toBeNull();
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
      if (execCommand) Object.defineProperty(document, 'execCommand', execCommand);
      else Reflect.deleteProperty(document, 'execCommand');
    }
  });
});

describe('StreamingMarkdown links', () => {
  it.each([
    '：这个域名被保留用于文档示例场合（使用它无需许可）。',
    '（仅这一次，未使用此前网页的内容）。',
    '，后续说明',
    '。下一句话',
  ])('keeps Chinese prose outside a bare URL: %s', (suffix) => {
    const content = `https://example.com${suffix}`;
    const { container } = render(<StreamingMarkdown content={content} />);
    const link = container.querySelector('a');
    expect(link).toHaveAttribute('href', 'https://example.com');
    expect(link?.textContent).toBe('https://example.com');
    expect(container.textContent).toBe(content);
  });

  it('preserves explicit links, Chinese URL paths, query strings and code', () => {
    const { container } = render(
      <StreamingMarkdown
        content={
          '[中文：说明](https://example.com/中文：路径)\n\nhttps://example.com/中文?q=one&n=2\n\n`https://example.com：代码`'
        }
      />,
    );
    const links = container.querySelectorAll('a');
    expect(links).toHaveLength(2);
    expect(links[0].textContent).toBe('中文：说明');
    expect(decodeURI(links[0].getAttribute('href') ?? '')).toBe('https://example.com/中文：路径');
    expect(decodeURI(links[1].getAttribute('href') ?? '')).toBe('https://example.com/中文?q=one&n=2');
    expect(container.querySelector('code')?.textContent).toBe('https://example.com：代码');
  });

  it('handles streamed suffixes and www autolinks', () => {
    const { container, rerender } = render(<StreamingMarkdown content="www.example.com" isStreaming />);
    rerender(<StreamingMarkdown content="www.example.com：说明" isStreaming />);
    expect(container.querySelector('a')).toHaveAttribute('href', 'http://www.example.com');
    expect(container.querySelector('a')?.textContent).toBe('www.example.com');
    expect(container.textContent).toBe('www.example.com：说明');
  });
});
