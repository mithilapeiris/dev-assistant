import Link from 'next/link'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

export default async function Home() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('email, role')
    .eq('id', user.id)
    .single()

  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1 className="text-2xl font-bold">Dev Assistant</h1>
      <p>
        Signed in as <b>{profile?.email ?? user.email}</b> ({profile?.role ?? 'user'})
      </p>
      <div className="flex gap-4">
        {profile?.role === 'admin' && (
          <Link href="/admin" className="underline">
            Admin
          </Link>
        )}
        <form action="/auth/signout" method="post">
          <button className="underline">Sign out</button>
        </form>
      </div>
    </main>
  )
}
