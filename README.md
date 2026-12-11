# ChatSphere

An AI-powered text and voice conversation web application built with Next.js, React, TypeScript, Groq, LiveKit, and Supabase.

## Features

- **AI Text Chat (`qwen/qwen3.8-27b`)**: Multi-turn conversations powered by Groq's `qwen/qwen3.8-27b` model via `/api/chat` with `reasoning_format: "hidden"` and `<think>` tag stripping for clean chat rendering.
- **Voice Chat Pipeline (`/voice`)**:
  - Microphone capture (9-second recording window with cancel support)
  - Speech-to-Text via `/api/stt` using Groq `whisper-large-v3-turbo`
  - Fast short-form AI replies via `/api/groq` using `qwen/qwen3.8-27b` (`reasoning_effort: "none"`)
  - Text-to-Speech synthesis via `/api/tts` using Groq `canopylabs/orpheus-v1-english` (WAV output)
  - LiveKit room session token generation via `/api/token`
- **Inline Message Text-to-Speech**: Listen to assistant responses in the main chat via `/api/speak` (`canopylabs/orpheus-v1-english`).
- **Supabase Authentication**:
  - Email/password sign-up and sign-in (`/auth`)
  - Google and GitHub OAuth (`/auth/callback`)
  - Password reset flow (`/reset-password`)
  - Middleware session refresh and `/voice` route protection (`src/middleware.ts`, `src/utils/supabase/middleware.ts`)
- **Persistent Chat History**: Create, search, select, rename, and delete conversations stored in Supabase (`chats` and `messages` tables).
- **Rich Chat UI**: Syntax-highlighted code blocks with copy button, message copy/like/dislike actions, attachment filename context & local preview, and `sonner` toast notifications.
- **Authenticated & Rate-Limited APIs**: Every `/api/*` endpoint verifies the Supabase user session and enforces an in-memory sliding-window rate limit keyed by Supabase user ID (with IP fallback).

## Tech Stack

| Technology | Purpose |
| --- | --- |
| Next.js 16 (App Router) | Full-stack React framework & API routes |
| React 19 & TypeScript | UI components and static type safety |
| Tailwind CSS 4 | Styling |
| Supabase (`@supabase/ssr`, `@supabase/supabase-js`) | Authentication, session middleware, and Postgres storage |
| Groq SDK (`groq-sdk`) | LLM (`qwen/qwen3.8-27b`), STT (`whisper-large-v3-turbo`), TTS (`canopylabs/orpheus-v1-english`) |
| LiveKit (`livekit-server-sdk`, `@livekit/components-react`) | Real-time room tokens and voice room connection |
| Motion (`motion/react`) | UI animations |
| React Syntax Highlighter | Fenced code block rendering |
| Sonner | Toast alerts (auth, errors, and HTTP 429 rate-limit notices) |
| Lucide React & React Icons | Icons |

## Project Structure

```text
chatsphere/
├── public/
│   ├── favicon.ico
│   ├── signin.png
│   └── signup.png
├── src/
│   ├── middleware.ts                     # Invokes Supabase session middleware
│   ├── types/
│   │   └── chat.ts                       # Shared Message, Chat, and UserProfile types
│   ├── utils/
│   │   ├── apiAuth.ts                    # Shared Supabase auth check + rate-limit guard
│   │   ├── groq.ts                       # Groq client helper, model constants, <think> tag stripper
│   │   ├── http.ts                       # Frontend fetch error parser for toast alerts
│   │   ├── rateLimit.ts                  # In-memory sliding-window rate limiter & 429 helper
│   │   └── supabase/
│   │       ├── client.ts                 # Browser Supabase client
│   │       ├── middleware.ts             # Session refresh & /voice auth redirect
│   │       └── server.ts                 # Server Component / Route Handler Supabase client
│   └── app/
│       ├── globals.css
│       ├── layout.tsx                    # Root layout with Sonner <Toaster />
│       ├── page.tsx                      # Home page rendering <Chat />
│       ├── auth/
│       │   ├── page.tsx                  # Email/password + Google/GitHub auth UI
│       │   └── callback/route.ts         # OAuth / email confirmation code exchange
│       ├── reset-password/
│       │   └── page.tsx                  # Password update screen
│       ├── voice/
│       │   └── page.tsx                  # Protected voice chat page
│       ├── components/
│       │   ├── Chat.tsx                  # Main chat window, composer, DB persistence, TTS playback
│       │   ├── CodeBlock.tsx             # Syntax-highlighted code block with copy button
│       │   ├── Sidebar.tsx               # Conversation list, search, rename, delete
│       │   ├── SignOutButton.tsx         # Logout action
│       │   ├── UserMenu.tsx              # User dropdown menu
│       │   └── VoiceChat.tsx             # Mic recording, STT -> LLM -> TTS pipeline, LiveKitRoom
│       └── api/
│           ├── chat/route.ts             # POST: Multi-turn chat via qwen/qwen3.8-27b
│           ├── groq/route.ts             # POST: Short voice-chat reply via qwen/qwen3.8-27b
│           ├── speak/route.ts            # POST: Single-pass TTS (audio/mpeg)
│           ├── stt/route.ts              # POST: Audio transcription (whisper-large-v3-turbo)
│           ├── token/route.ts            # GET:  LiveKit JWT access token for authenticated user
│           └── tts/route.ts              # POST: Chunked TTS (audio/wav)
├── eslint.config.mjs
├── next.config.ts
├── package.json
├── tsconfig.json
└── README.md
```

## Environment Variables

Create a `.env.local` file in the project root. Every variable below is referenced in `src/`:

```env
# Groq API (server-side only — used in src/utils/groq.ts)
GROQ_API_KEY=your_groq_api_key

# Supabase (used in src/utils/supabase/client.ts, server.ts, and middleware.ts)
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key

# LiveKit (server-side token signing in src/app/api/token/route.ts)
LIVEKIT_API_KEY=your_livekit_api_key
LIVEKIT_API_SECRET=your_livekit_api_secret

# LiveKit (client-side room connection in src/app/components/VoiceChat.tsx)
NEXT_PUBLIC_LIVEKIT_URL=wss://your-livekit-host.livekit.cloud
```

> **Note:** Never prefix `GROQ_API_KEY`, `LIVEKIT_API_KEY`, or `LIVEKIT_API_SECRET` with `NEXT_PUBLIC_`.

## Supabase Database Schema & RLS Policies

The frontend (`src/app/components/Chat.tsx` and `src/app/components/Sidebar.tsx`) queries two tables in the `public` schema: `chats` and `messages`.

### Tables & Columns Used

- **`public.chats`**
  - `id` (`uuid`, primary key, default `gen_random_uuid()`)
  - `user_id` (`uuid`, not null, references `auth.users(id)` on delete cascade)
  - `title` (`text`, not null, default `'New Chat'`)
  - `created_at` (`timestamptz`, not null, default `now()`)

- **`public.messages`**
  - `id` (`uuid`, primary key, default `gen_random_uuid()`)
  - `chat_id` (`uuid`, not null, references `public.chats(id)` on delete cascade)
  - `role` (`text`, not null, check `role in ('user', 'assistant')`)
  - `content` (`text`, not null)
  - `file_url` (`text`, nullable)
  - `file_name` (`text`, nullable)
  - `created_at` (`timestamptz`, not null, default `now()`)

### SQL Setup & Row Level Security (RLS)

Run the following SQL in the Supabase SQL Editor to create the tables, foreign keys, indexes, and RLS policies:

```sql
create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New Chat',
  created_at timestamptz not null default now()
);

create index if not exists chats_user_id_created_at_idx
  on public.chats (user_id, created_at desc);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  chat_id uuid not null references public.chats(id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  file_url text,
  file_name text,
  created_at timestamptz not null default now()
);

create index if not exists messages_chat_id_created_at_idx
  on public.messages (chat_id, created_at asc);

alter table public.chats enable row level security;
alter table public.messages enable row level security;

-- Chats policies: users can only read, create, rename, and delete their own chats
create policy "Users can view own chats"
  on public.chats for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can insert own chats"
  on public.chats for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

create policy "Users can update own chats"
  on public.chats for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users can delete own chats"
  on public.chats for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- Messages policies: users can only access/insert messages belonging to their own chats
create policy "Users can view messages in own chats"
  on public.messages for select
  to authenticated
  using (
    exists (
      select 1 from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = (select auth.uid())
    )
  );

create policy "Users can insert messages into own chats"
  on public.messages for insert
  to authenticated
  with check (
    exists (
      select 1 from public.chats
      where chats.id = messages.chat_id
        and chats.user_id = (select auth.uid())
    )
  );
```

### Authentication Providers

In your Supabase Dashboard under **Authentication → Providers / URL Configuration**:
- Enable **Email** (and optionally **Google** and **GitHub** OAuth).
- Add redirect URLs for local development and production:
  - `http://localhost:3000/auth/callback`
  - `http://localhost:3000/reset-password`

## API Rate Limiting

All API routes are guarded by `requireAuthAndRateLimit` (`src/utils/apiAuth.ts`), which checks the Supabase session and enforces an in-memory sliding-window rate limit implemented in `src/utils/rateLimit.ts`:

- **Keying strategy**: `route:user:<supabase_user_id>` for authenticated requests, with `route:ip:<client_ip>` fallback (reading `x-forwarded-for` / `x-real-ip`).
- **429 Response**: Returns HTTP `429 Too Many Requests` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers plus a JSON payload (`{ error, retryAfter }`) displayed by `sonner` toasts on the frontend.

### Default Limits (`RATE_LIMITS` in `src/utils/rateLimit.ts`)

| Endpoint | Route Key | Limit | Window |
| --- | --- | --- | --- |
| `POST /api/chat` | `chat` | 20 requests | 60 seconds |
| `POST /api/groq` | `groq` | 20 requests | 60 seconds |
| `POST /api/stt` | `stt` | 15 requests | 60 seconds |
| `POST /api/tts` | `tts` | 15 requests | 60 seconds |
| `POST /api/speak` | `speak` | 15 requests | 60 seconds |
| `GET /api/token` | `token` | 10 requests | 60 seconds |

To adjust limits or window durations, edit the `RATE_LIMITS` object in `src/utils/rateLimit.ts`.

> **Note:** Because the sliding-window store lives in memory (`globalThis`), limits apply per server process/instance. For multi-instance serverless deployments, replace the store in `src/utils/rateLimit.ts` with a shared backend such as Redis.

## Local Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/akashnegi62/chatsphere.git
   cd chatsphere
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Configure `.env.local`**
   Add the environment variables listed in [Environment Variables](#environment-variables).

4. **Set up Supabase**
   Run the SQL schema and RLS policies from [Supabase Database Schema & RLS Policies](#supabase-database-schema--rls-policies) and configure auth redirect URLs.

5. **Run the development server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) in your browser.

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js development server with Turbopack |
| `npm run build` | Create production build with Turbopack |
| `npm run start` | Start production server |
| `npm run lint` | Run ESLint |
