'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export function ChatList({ chats }: { chats: { id: string; title: string }[] }) {
  const path = usePathname()
  if (chats.length === 0) return <p className="px-3 text-sm text-gray-500">No chats yet.</p>
  return (
    <ul className="space-y-0.5">
      {chats.map((c) => {
        const active = path === `/chat/${c.id}`
        return (
          <li key={c.id}>
            <Link
              href={`/chat/${c.id}`}
              className={`block truncate rounded px-3 py-2 text-sm ${
                active
                  ? 'bg-gray-200 font-medium dark:bg-gray-800'
                  : 'hover:bg-gray-100 dark:hover:bg-gray-900'
              }`}
            >
              {c.title}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
