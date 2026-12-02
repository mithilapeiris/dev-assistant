import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ChatList } from '@/components/chat/ChatList'

export default async function ChatLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const [{ data: chats }, { data: profile }] = await Promise.all([
    supabase
      .from('chats')
      .select('id, title')
      .eq('user_id', user.id) // admins can read everyone's chats via RLS; the sidebar shows only their own
      .order('updated_at', { ascending: false })
      .limit(100),
    supabase.from('profiles').select('email, role').eq('id', user.id).single(),
  ])

  return (
    <div className="flex h-screen">
      <aside className="flex w-64 shrink-0 flex-col border-r">
        <div className="p-3">
          <Link
            href="/chat"
            className="block rounded bg-black px-3 py-2 text-center text-sm font-medium text-white dark:bg-white dark:text-black"
          >
            + New chat
          </Link>
        </div>
        <nav className="flex-1 overflow-y-auto px-2">
          <ChatList chats={chats ?? []} />
        </nav>
        <div className="space-y-2 border-t p-3 text-sm">
          <div className="truncate text-gray-500">{profile?.email ?? user.email}</div>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            <Link href="/projects" className="underline">
              Projects
            </Link>
            {profile?.role === 'admin' && (
              <Link href="/admin" className="underline">
                Admin
              </Link>
            )}
            <form action="/auth/signout" method="post">
              <button className="underline">Sign out</button>
            </form>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">{children}</main>
    </div>
  )
}
