# Dev Assistant

A private RAG assistant for developers. A team uploads its docs (API references, runbooks, guides), asks questions, and gets answers that cite their sources. If the docs don't cover a question, the assistant says so instead of guessing.

> **Status: work in progress.** Phases 1–3 are built (accounts, chat UI, RAG core).

## Stack

| Layer | Choice |
|---|---|
| App | Next.js (App Router) + TypeScript + Tailwind |
| Auth, database, vectors | Supabase (Auth, Postgres, Row Level Security, pgvector) |
| Chat model | Gemini Flash-Lite (free tier), configurable via `GEMINI_CHAT_MODEL` |
| Embeddings | Gemini embeddings, 768 dimensions |
| Fallback provider | Groq (planned, see below) |
| Alerts | Slack incoming webhook (planned, see below) |

## What's built

### Phase 1: Accounts and roles
- Sign in with **email + password** or **GitHub OAuth** (Supabase Auth).
- Two roles, `user` and `admin`, stored in `profiles.role`. A profile row is created automatically on signup by a database trigger.
- **Row Level Security on every table.** Users only see their own rows. Admins can read all, and only admins can change a role (a trigger blocks self-promotion).
- Middleware refreshes the session and redirects signed-out visitors to `/login`.
- `/admin` is gated on the admin role and lists users.

### Phase 2: Chat
- Streaming answers rendered as Markdown with code blocks and a copy button.
- Chat history sidebar. Titles are generated automatically from the first question (trimmed text, no extra model call, so it costs no quota).
- **Stop** (aborts the request; the partial answer is saved and marked "stopped"), **Regenerate**, and **Edit a message and rerun**.
- **Custom instructions per chat**, added to the system prompt without overriding the grounding rules.
- Messages are saved server-side, so history survives reloads.
- If the model is rate-limited, the user's question is still saved and a Retry button appears.

### Phase 3: RAG core
- **Projects:** a user creates a project and uploads documents (`.pdf`, `.md`, `.txt`, max 5 MB each).
- **Ingestion:** text is extracted (PDFs per page, Markdown by heading), split into overlapping chunks (about 450 tokens), embedded with Gemini, and stored in pgvector.
- **Retrieval:** the question is embedded and the closest chunks are fetched with a cosine-similarity search (`match_chunks`), scoped to the project and the signed-in user by RLS.
- **Cited answers:** the model is told to answer only from the numbered context. Citations like `[1]` in the answer are clickable and show the source file, page or section, and the matched text.
- **Honest "I don't know":** if no chunk passes the similarity threshold, the app replies "I couldn't find that in this project's docs, so I won't guess." without calling the model at all.

## How a question flows

```
Browser ── POST /api/chats/:id/messages ──▶ Next.js route
                                             │ 1. check auth + chat ownership (RLS)
                                             │ 2. save the user message
                                             │ 3. embed the question (Gemini embeddings)
                                             │ 4. match_chunks() in Postgres/pgvector
                                             │      └─ no chunk above threshold ─▶ fixed "I don't know"
                                             │ 5. build prompt: rules + numbered context + custom instructions
                                             │ 6. stream the answer from Gemini
                                             ▼
                          text streamed to the browser; sources sent in a response header;
                          the full answer is saved to `messages` when the stream ends or is stopped
```

## Setup

### 1. Accounts and keys
- **Supabase:** create a project. Note the project URL, the `anon` key and the `service_role` key.
- **Google AI Studio:** create a Gemini API key.
- **Groq:** create an API key (used in a later phase).
- **Slack:** create an incoming webhook (used in a later phase).
- **GitHub OAuth app:** callback URL is `https://<project-ref>.supabase.co/auth/v1/callback`. Enable the GitHub provider in Supabase and paste in the client ID and secret.
- In Supabase → Authentication → URL Configuration, set the Site URL to `http://localhost:3000` and add `http://localhost:3000/auth/callback` to the redirect URLs.

### 2. Environment
```bash
cp .env.example .env.local
```
Fill in the values:

```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
GEMINI_API_KEY=
GROQ_API_KEY=
SLACK_WEBHOOK_URL=
# Optional overrides
GEMINI_CHAT_MODEL=
GEMINI_EMBED_MODEL=
MIN_SIMILARITY=0.55
```

Never commit `.env.local`. Only `.env.example` (names, no values) is in the repo.

### 3. Database
Run the files in `supabase/migrations/` **in order** in the Supabase SQL Editor:

1. `001_auth_roles.sql`: profiles, roles, RLS, signup trigger
2. `002_projects_docs_chunks.sql`: projects, documents, chunks (pgvector), similarity search
3. `003_chats_messages.sql`: chats and messages

Then sign up once in the app and make yourself an admin:
```sql
update public.profiles set role = 'admin' where email = 'you@example.com';
```

### 4. Run
```bash
npm install
npm run dev
```
Open http://localhost:3000, create a project at `/projects`, upload some docs, then start a chat at `/chat`.

## Key decisions and trade-offs

- **Retrieval threshold instead of asking the model to refuse.** A similarity cutoff (`MIN_SIMILARITY`, default 0.55) makes "I don't know" deterministic and saves a model call on every unanswerable question. The trade-off is that the value needs tuning against real questions.
- **Plain `fetch` to Gemini, no SDK.** Fewer dependencies and full control over streaming and 429 handling. The cost is writing the small SSE parser ourselves, which is covered by tests.
- **Sources travel in a response header, the body stays a plain text stream.** This keeps streaming simple and lets the UI show citations as soon as the answer starts. Sources are also saved on each message, so history shows them later.
- **768-dimension embeddings.** Smaller vectors keep storage and search cheap and fit pgvector's HNSW index limits. The column size and the embedding request must match.
- **RLS as the main security boundary.** Routes use the signed-in user's Supabase client, so the database enforces ownership even if application code has a bug. The service-role key is not used by the browser.
- **Server-side persistence of answers.** The server reads history from the database rather than trusting the client, and saves the assistant message when the stream finishes or is stopped.
- **Heuristic chat titles.** Free and instant. An AI-written title would read better but costs a request against a small free quota.
- **Chunk limits.** Uploads are capped at 5 MB and 300 chunks so one file cannot use up the free embedding quota.

