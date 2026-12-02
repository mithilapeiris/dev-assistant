'use client'

import { useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

function CodeBlock({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(ref.current?.innerText ?? '')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* clipboard blocked: ignore */
    }
  }

  return (
    <div className="group relative my-2">
      <button
        type="button"
        onClick={copy}
        className="absolute right-2 top-2 rounded bg-gray-700 px-2 py-0.5 text-xs text-white opacity-0 group-hover:opacity-100"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      <pre
        ref={ref}
        className="overflow-x-auto rounded bg-gray-900 p-3 text-sm text-gray-100 [&_code]:bg-transparent [&_code]:p-0"
      >
        {children}
      </pre>
    </div>
  )
}

/** Turn "[1]" into a link to #cite-1 (only for numbers that exist as sources, and not existing links). */
function linkCitations(text: string, count: number) {
  if (count === 0) return text
  return text.replace(/\[(\d{1,2})\](?!\()/g, (m, n: string) =>
    Number(n) >= 1 && Number(n) <= count ? `[${n}](#cite-${n})` : m
  )
}

export function Markdown({
  text,
  sourceCount,
  onCite,
}: {
  text: string
  sourceCount: number
  onCite: (n: number) => void
}) {
  return (
    <div className="space-y-2 text-sm leading-relaxed [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-bold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_td]:border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:px-2 [&_th]:py-1 [&_ul]:list-disc [&_ul]:pl-5">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          code: ({ className, children }) => (
            <code
              className={`rounded bg-gray-200 px-1 py-0.5 text-[0.9em] dark:bg-gray-800 ${className ?? ''}`}
            >
              {children}
            </code>
          ),
          a: ({ href, children }) => {
            const m = /^#cite-(\d+)$/.exec(href ?? '')
            if (m) {
              return (
                <button
                  type="button"
                  onClick={() => onCite(Number(m[1]))}
                  className="mx-0.5 rounded bg-blue-100 px-1 text-xs font-semibold text-blue-800 hover:bg-blue-200 dark:bg-blue-900 dark:text-blue-100"
                >
                  [{m[1]}]
                </button>
              )
            }
            return (
              <a href={href} target="_blank" rel="noreferrer" className="underline">
                {children}
              </a>
            )
          },
        }}
      >
        {linkCitations(text, sourceCount)}
      </ReactMarkdown>
    </div>
  )
}
