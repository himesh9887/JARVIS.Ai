import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy, Download } from 'lucide-react';

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const extMap: Record<string, string> = {
    typescript: 'ts', ts: 'ts', tsx: 'tsx', javascript: 'js', js: 'js', jsx: 'jsx',
    python: 'py', py: 'py', html: 'html', css: 'css', sql: 'sql', json: 'json',
    java: 'java', cpp: 'cpp', c: 'c', php: 'php', bash: 'sh', sh: 'sh',
  };

  function copy() {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  function download() {
    const ext = extMap[language.toLowerCase()] || 'txt';
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aura-snippet.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between px-3 py-1.5 bg-zinc-900 border-b border-zinc-800 text-[11px] font-mono text-zinc-400">
        <span>{language || 'code'}</span>
        <div className="flex items-center gap-2">
          <button onClick={download} className="inline-flex items-center gap-1 hover:text-cyan-400" title="Download snippet">
            <Download className="w-3 h-3" />
          </button>
          <button onClick={copy} className="inline-flex items-center gap-1 hover:text-cyan-400">
            {copied ? <><Check className="w-3 h-3 text-emerald-400" /> Copied</> : <><Copy className="w-3 h-3" /> Copy</>}
          </button>
        </div>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed text-zinc-100 font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function MarkdownBlock({ content }: { content: string }) {
  return (
    <div className="aura-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code(props: any) {
            const { className, children, inline, ...rest } = props;
            const match = /language-(\w+)/.exec(className || '');
            const text = String(children).replace(/\n$/, '');
            if (!inline && (match || text.includes('\n'))) {
              return <CodeBlock language={match ? match[1] : 'code'} code={text} />;
            }
            return (
              <code className="px-1.5 py-0.5 rounded bg-zinc-800/80 text-cyan-300 font-mono text-[12px]" {...rest}>
                {children}
              </code>
            );
          },
          a(props: any) {
            return <a {...props} target="_blank" rel="noopener noreferrer" className="text-cyan-400 underline hover:text-cyan-300" />;
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
