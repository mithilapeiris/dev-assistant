import { notFound } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { ChatView, type Msg } from '@/components/chat/ChatView'

export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const supabase = await createClient()

  const { data: chat } = await supabase
    .from('chats')
    .select('id, title, custom_instructions')
    .eq('id', id)
    .maybeSingle()
  if (!chat) notFound()

  const { data: messages } = await supabase
    .from('messages')
    .select('id, role, content, sources, status')
    .eq('chat_id', id)
    .order('created_at', { ascending: true })

  return <ChatView key={chat.id} chat={chat} initialMessages={(messages ?? []) as Msg[]} />
}
