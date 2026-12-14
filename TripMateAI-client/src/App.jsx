import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Bot,
  Compass,
  Cpu,
  Database,
  FlaskConical,
  Globe,
  Layers,
  Plane,
  RotateCcw,
  Search,
  Sparkles,
  User,
} from 'lucide-react'
import { PromptInput } from '@/components/ui/ai-chat-input'
import { CabinToSkyFilmHero } from '@/components/ui/cabin-to-sky-film-hero'
import { Navbar } from '@/components/ui/navbar'
import { ChatTripSummaryCard, TripResultsBoard } from '@/components/ui/travel-plan-viewer'
import { smoothScrollTo } from '@/lib/smooth-scroll'
import './App.css'

const DESTINATIONS = [
  {
    city: 'Dubai',
    country: 'United Arab Emirates',
    iata: 'DXB',
    route: 'CMB → DXB',
    duration: '5 Days',
    category: 'Skyline & Desert',
    description: 'Futuristic architecture, old-town souks, and golden dune evenings.',
    prompt: 'Plan a 5-day trip to Dubai from Colombo with flights, stays, and desert highlights',
  },
  {
    city: 'Tokyo',
    country: 'Japan',
    iata: 'NRT',
    route: 'CMB → NRT',
    duration: '7 Days',
    category: 'Culture & Dining',
    description: 'Quiet shrine mornings, neon Shibuya nights, and Shinkansen day trips.',
    prompt: 'Plan a 7-day trip to Tokyo from Colombo covering Shibuya, Kyoto day trip, and stays',
  },
  {
    city: 'Sydney',
    country: 'Australia',
    iata: 'SYD',
    route: 'DXB → SYD',
    duration: '9 Days',
    category: 'Coast & Harbor',
    description: 'Harbour ferries, Bondi cliff walks, and sun-lit coastal neighborhoods.',
    prompt: 'I am planning a 9-day trip from Dubai to Sydney with harbour stays and coastal walks',
  },
  {
    city: 'Colombo',
    country: 'Sri Lanka',
    iata: 'CMB',
    route: 'HUB · LK',
    duration: '4 Days',
    category: 'Heritage & Coast',
    description: 'Oceanfront promenades, colonial heritage streets, and southern rail escapes.',
    prompt: 'Plan a 4-day cultural and coastal itinerary starting in Colombo',
  },
]

const STARTER_PROMPTS = [
  '5 days in Dubai from Colombo',
  '7 days Japan trip from Bangladesh',
  '9 days trip Dubai to Australia',
  'Weekend stay & food guide in Singapore',
]

const ARCHITECTURE_STEPS = [
  {
    icon: Plane,
    title: 'Flight & Route Tool',
    detail: 'Parses natural-language routes to IATA codes and queries live AviationStack schedules.',
  },
  {
    icon: Search,
    title: 'Web Search Agent',
    detail: 'Uses Tavily real-time search to gather current hotels, neighborhoods, and attractions.',
  },
  {
    icon: Cpu,
    title: 'LangGraph + Groq LLM',
    detail: 'Coordinates tool calls and stateful conversation memory backed by PostgreSQL checkpoints.',
  },
]


function buildTravelPlanReply(query, meta) {
  const lower = query.toLowerCase().trim()
  if (/^(hi|hello|hey|good\s+(?:morning|afternoon|evening)|thanks|thank you|who are you|what can you do)\b/.test(lower)) {
    return {
      mode: 'conversation',
      answer:
        "Hello! I'm TripMate AI. I can chat through travel ideas, answer destination questions, or organize flights, stays, weather, and a day-by-day itinerary. Share where you'd like to travel and for how many days whenever you're ready.",
    }
  }
  const daysMatch = query.match(/(\d+)\s*-?\s*day/i)
  const days = daysMatch ? Number(daysMatch[1]) : 5

  const knownPlaces = [
    {
      match: 'dubai',
      label: 'Dubai (DXB)',
      stay: 'Downtown Dubai or Dubai Marina',
      highlights:
        'Burj Khalifa at sunset, Al Fahidi Heritage District, and an evening desert safari',
    },
    {
      match: 'australia',
      label: 'Sydney (SYD)',
      stay: 'Circular Quay or Surry Hills',
      highlights:
        'Sydney Harbour & Opera House, Bondi-to-Coogee coastal walk, and Blue Mountains day trip',
    },
    {
      match: 'sydney',
      label: 'Sydney (SYD)',
      stay: 'Circular Quay or Surry Hills',
      highlights:
        'Sydney Harbour & Opera House, Bondi-to-Coogee coastal walk, and Manly ferry cruise',
    },
    {
      match: 'japan',
      label: 'Tokyo (NRT)',
      stay: 'Shinjuku or Ginza',
      highlights:
        'Asakusa Senso-ji morning walk, Shibuya & Meiji Shrine, and a Shinkansen excursion to Hakone or Kyoto',
    },
    {
      match: 'tokyo',
      label: 'Tokyo (NRT)',
      stay: 'Shinjuku or Shibuya',
      highlights:
        'Tsukiji outer market, Meiji Jingu, teamLab Planets, and neighborhood izakaya dining',
    },
    {
      match: 'colombo',
      label: 'Colombo (CMB)',
      stay: 'Galle Face or Cinnamon Gardens',
      highlights:
        'Galle Face sunset promenade, Pettah market walk, and a coastal train ride south toward Galle',
    },
    {
      match: 'singapore',
      label: 'Singapore (SIN)',
      stay: 'Marina Bay or Bugis',
      highlights:
        'Gardens by the Bay, Tiong Bahru cafes, Jewel Changi, and Hawker Centre food trail',
    },
    {
      match: 'bangladesh',
      label: 'Dhaka (DAC)',
      stay: 'Gulshan or Banani',
      highlights: 'Lalbagh Fort, Old Dhaka riverfront, and artisan markets',
    },
  ]

  const matched = knownPlaces.filter((p) => lower.includes(p.match))
  const destination = matched.length > 0 ? matched[matched.length - 1] : null
  const origin = matched.length > 1 ? matched[0] : null

  const destLabel = destination ? destination.label : 'your destination'
  const routeLine = origin ? `${origin.label} → ${destLabel}` : `CMB (default origin) → ${destLabel}`

  const totalDays = Math.min(Math.max(days, 1), 7)
  const daySections = Array.from({ length: totalDays }, (_, idx) => {
    const dayNum = idx + 1
    if (dayNum === 1) {
      return `Day 1: Arrival & Orientation\n- Airport arrival transfer and hotel check-in around ${destination?.stay ?? 'the city center'}\n- Easy afternoon neighborhood walk and local coffee stop\n- Sunset viewpoint and dinner nearby`
    }
    if (dayNum === totalDays) {
      return `Day ${dayNum}: Markets & Departure\n- Morning local breakfast and souvenir browse\n- Airport check-out buffer 3 hours prior to departure\n- Return transfer to airport`
    }
    return `Day ${dayNum}: Highlights & Local Food\n- Morning visit to key sights (${destination?.highlights ?? 'historic landmarks and waterfront'})\n- Midday neighborhood lunch at a local spot\n- Evening cultural district stroll`
  }).join('\n\n')

  return {
    mode: 'trip_plan',
    answer: `1. Trip Summary\nPrepared a ${days}-day ${meta.effort.toLowerCase()} travel outline for ${destLabel} using ${meta.model}.\n\n2. Flight Information\nRoute resolved: ${routeLine}. Live departure and arrival schedules load directly when the backend API is connected.\n\n3. Hotel Suggestions\n- **${destination?.stay ?? 'Central Transit District'}** — Ideal base with quick airport and transit links.\n\n4. Day-by-Day Itinerary\n${daySections}\n\n5. Final Recommendations\n- Use local metro or transit cards for quick airport and city hops\n- Confirm live booking availability directly with airlines and stays before checkout`,
    flight_results: `Route guidance: ${routeLine}. Connect the FastAPI server to fetch live Airport Schedule feeds.`,
    hotel_results: `1. **${destination?.stay ?? 'Central Transit District'}**\nRecommended central stay near landmarks and metro/rail links.`,
  }
}

const API_BASE = import.meta.env.VITE_API_URL ?? ''

function AssistantCard({ msg, isSelected, onSelectTrip }) {
  if (msg.error) {
    return (
      <div className="flex justify-start">
        <div className="max-w-[92%] space-y-2 rounded-2xl rounded-bl-sm border border-rose-200 bg-rose-50/70 p-4 text-xs text-rose-800">
          <p className="font-semibold tracking-[0.08em] uppercase">Backend Error</p>
          <p className="leading-relaxed">{msg.error}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="flex justify-start">
      <ChatTripSummaryCard
        data={msg.live}
        isOfflinePreview={Boolean(msg.isOfflinePreview)}
        isSelected={isSelected}
        onSelect={onSelectTrip}
      />
    </div>
  )
}

function App() {
  const [messages, setMessages] = useState([])
  const [selectedTripId, setSelectedTripId] = useState(null)
  const [draftPrompt, setDraftPrompt] = useState('')
  const [isThinking, setIsThinking] = useState(false)
  const [isResuming, setIsResuming] = useState(false)
  const [threadId, setThreadId] = useState(null)
  const [backendStatus, setBackendStatus] = useState('checking')
  const feedRef = useRef(null)
  const boardRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    fetch(`${API_BASE}/api/health`, { signal: controller.signal })
      .then((res) => {
        setBackendStatus(res.ok ? 'online' : 'offline')
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setBackendStatus('offline')
        }
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight
    }
  }, [messages, isThinking])

  const submitQuery = async (
    text,
    meta = { model: 'TripMate Pro', effort: 'Balanced', attachments: [] },
  ) => {
    const trimmed = text.trim()
    if (!trimmed && meta.attachments.length === 0) return

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed || 'Shared trip inspiration images',
      meta: {
        model: meta.model,
        effort: meta.effort,
        attachmentCount: meta.attachments.length,
      },
    }

    setMessages((prev) => [...prev, userMsg])
    setIsThinking(true)

    try {
      const response = await fetch(`${API_BASE}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed || 'Suggest a trip itinerary',
          thread_id: threadId,
        }),
      })

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        const detail = errData?.detail || `Backend returned HTTP ${response.status}`
        setBackendStatus('online')
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', error: detail },
        ])
        return
      }

      const data = await response.json()
      setBackendStatus('online')
      if (data.thread_id) {
        setThreadId(data.thread_id)
      }
      const msgId = `a-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          role: 'assistant',
          query: trimmed || 'Suggested itinerary',
          live: data,
          isOfflinePreview: false,
        },
      ])
      if (data.guardrail_allowed !== false && data.mode !== 'conversation') {
        setSelectedTripId(msgId)
      }
    } catch {
      setBackendStatus('offline')
      const plan = buildTravelPlanReply(trimmed, meta)
      const msgId = `a-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        {
          id: msgId,
          role: 'assistant',
          query: trimmed || 'Trip outline',
          live: plan,
          isOfflinePreview: true,
        },
      ])
      if (plan.mode !== 'conversation') {
        setSelectedTripId(msgId)
      }
    } finally {
      setIsThinking(false)
    }
  }

  const handleReviewDecision = async (msgId, targetThreadId, approved, feedback = '') => {
    if (!targetThreadId || isResuming) return
    setIsResuming(true)
    try {
      const response = await fetch(`${API_BASE}/api/chat/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          thread_id: targetThreadId,
          approved,
          feedback,
        }),
      })
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}))
        const detail = errData?.detail || `Approval failed with HTTP ${response.status}`
        setMessages((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', error: detail },
        ])
        return
      }
      const finalized = await response.json()
      setMessages((prev) =>
        prev.map((item) => (item.id === msgId ? { ...item, live: finalized } : item)),
      )
      setSelectedTripId(msgId)
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          error: 'Could not reach the backend to submit your approval.',
        },
      ])
    } finally {
      setIsResuming(false)
    }
  }

  const tripMessages = messages.filter(
    (m) =>
      m.role === 'assistant' &&
      m.live &&
      m.live.guardrail_allowed !== false &&
      m.live.mode !== 'conversation',
  )
  const activeTrip =
    tripMessages.find((m) => m.id === selectedTripId) ??
    tripMessages[tripMessages.length - 1] ??
    null

  const focusTripBoard = (msgId) => {
    setSelectedTripId(msgId)
    if (boardRef.current) {
      const targetY = boardRef.current.getBoundingClientRect().top + window.scrollY - 84
      smoothScrollTo(targetY)
    }
  }

  const handleSelectDestination = (prompt) => {
    const plannerEl = document.getElementById('planner')
    if (plannerEl) {
      const targetY = plannerEl.getBoundingClientRect().top + window.scrollY - 64
      smoothScrollTo(targetY)
    }
    setDraftPrompt(prompt)
    submitQuery(prompt)
    setDraftPrompt('')
  }

  return (
    <div
      id="home"
      className="min-h-screen w-full bg-white text-[#1c2228]"
      style={{ fontFamily: '"Hanken Grotesk", ui-sans-serif, system-ui, sans-serif' }}
    >
      <Navbar />

      <main>
        <CabinToSkyFilmHero />

        {/* 1. AI Travel Planner Chatbot */}
        <section
          id="planner"
          className="relative scroll-mt-16 overflow-hidden bg-gradient-to-b from-[#eef0f2]/50 via-white to-white py-24 md:py-28"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 left-1/3 h-72 w-72 rounded-full bg-sky-100/50 blur-3xl"
          />

          <div className="relative mx-auto max-w-6xl px-6">
            <div className="mb-10 flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
              <div>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-900 md:text-5xl">
                  Travel{' '}
                  <span
                    className="font-normal italic text-sky-700"
                    style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: '1.08em' }}
                  >
                    planner
                  </span>
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">

                {messages.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMessages([])
                      setSelectedTripId(null)
                      setThreadId(null)
                      setIsThinking(false)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 shadow-2xs transition-colors hover:border-slate-300 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.6} />
                    New trip
                  </button>
                ) : null}
              </div>
            </div>

            {/* Interactive Travel Chatbot Workspace */}
            <div className="mb-10 overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-[0_20px_60px_-28px_rgba(15,23,42,0.12)]">
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-6 py-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
                    <Bot className="h-4 w-4" strokeWidth={1.75} />
                  </div>
                  <div>

                  </div>
                </div>
                <span
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[10px] font-medium text-slate-600"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${backendStatus === 'online'
                      ? 'bg-sky-500'
                      : backendStatus === 'offline'
                        ? 'bg-slate-400'
                        : 'bg-sky-300 animate-pulse'
                      }`}
                  />
                  {backendStatus === 'online'
                    ? 'API CONNECTED'
                    : backendStatus === 'offline'
                      ? 'PREVIEW MODE'
                      : 'CONNECTING'}
                </span>
              </div>

              <div
                ref={feedRef}
                className="flex min-h-[380px] max-h-[540px] flex-col gap-4 overflow-y-auto px-6 py-6 md:px-8"
              >
                {messages.length === 0 ? (
                  <div className="my-auto flex flex-col items-center py-6 text-center">
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-sky-100 bg-sky-50/70 text-sky-700">
                      <Compass className="h-6 w-6" strokeWidth={1.6} />
                    </div>
                    <h3 className="mb-2 text-2xl font-semibold tracking-tight text-slate-900">
                      Where are you flying next?
                    </h3>
                    <p className="mb-6 max-w-lg text-sm leading-relaxed text-slate-600 md:text-base">
                      Enter a route, number of days, or travel vibe below — or launch with one of
                      these sample itineraries.
                    </p>
                    <div className="flex flex-wrap justify-center gap-2.5">
                      {STARTER_PROMPTS.map((sample) => (
                        <button
                          key={sample}
                          type="button"
                          onClick={() => submitQuery(sample)}
                          className="rounded-full border border-slate-200 bg-slate-50/80 px-4 py-2 text-xs font-medium text-slate-700 transition-all hover:-translate-y-0.5 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900 md:text-sm"
                        >
                          {sample}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg) =>
                    msg.role === 'user' ? (
                      <div key={msg.id} className="flex justify-end">
                        <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-slate-900 px-4.5 py-3.5 text-sm text-white shadow-xs md:text-[15px]">
                          <p className="leading-relaxed">{msg.text}</p>
                          <p
                            className="mt-1.5 text-[11px] tracking-[0.06em] text-slate-300 uppercase"
                            style={{ fontFamily: '"JetBrains Mono", monospace' }}
                          >
                            {msg.meta.model} · {msg.meta.effort}
                            {msg.meta.attachmentCount > 0
                              ? ` · ${msg.meta.attachmentCount} image${msg.meta.attachmentCount > 1 ? 's' : ''}`
                              : ''}
                          </p>
                        </div>
                      </div>
                    ) : (
                      <AssistantCard
                        key={msg.id}
                        msg={msg}
                        isSelected={activeTrip?.id === msg.id}
                        onSelectTrip={() => focusTripBoard(msg.id)}
                      />
                    ),
                  )
                )}

                {isThinking ? (
                  <div className="flex justify-start">
                    <div className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs font-medium text-slate-700">
                      <Sparkles className="h-3.5 w-3.5 animate-pulse text-sky-600" strokeWidth={1.75} />
                      Coordinating flights, stays, and itinerary…
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="flex justify-center border-t border-slate-100 bg-slate-50/60 px-4 py-5 md:px-8">
                <PromptInput
                  value={draftPrompt}
                  onChange={setDraftPrompt}
                  onSubmit={(val, meta) => {
                    submitQuery(val, meta)
                    setDraftPrompt('')
                  }}
                  models={['TripMate Pro', 'TripMate Fast', 'Flight Specialist', 'Itinerary Deep']}
                  efforts={['Quick', 'Balanced', 'Detailed']}
                  placeholder="Ask for a trip, e.g. 5 days in Dubai from Colombo..."
                />
              </div>
            </div>

            {activeTrip ? (
              <div ref={boardRef} className="mb-4">
                <TripResultsBoard
                  key={`${activeTrip.id}-${activeTrip.live?.requires_approval ? 'draft' : 'final'}`}
                  data={activeTrip.live}
                  queryTitle={activeTrip.query}
                  isOfflinePreview={activeTrip.isOfflinePreview}
                  isSubmittingDecision={isResuming}
                  onReviewDecision={(approved, feedback) =>
                    handleReviewDecision(
                      activeTrip.id,
                      activeTrip.live?.thread_id || threadId,
                      approved,
                      feedback,
                    )
                  }
                />
              </div>
            ) : null}

          </div>
        </section>

        {/* 2. Curated Destinations */}
        <section
          id="destinations"
          className="scroll-mt-16 border-t border-slate-200/80 bg-slate-50/55 py-24 md:py-28"
        >
          <div className="mx-auto max-w-5xl px-6">
            <div className="mb-12 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
              <div>
                <span className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-slate-600 uppercase shadow-2xs">
                  <Globe className="h-3.5 w-3.5 text-sky-600" strokeWidth={1.75} />
                  Popular Routes
                </span>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-900 md:text-5xl">
                  Curated{' '}
                  <span
                    className="font-normal italic text-sky-700"
                    style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: '1.08em' }}
                  >
                    destinations
                  </span>
                </h2>
              </div>
              <p className="max-w-sm text-sm leading-relaxed text-slate-500">
                Click any route card to load a tailored itinerary straight into the TripMate AI
                planner.
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {DESTINATIONS.map(
                ({ city, country, iata, route, duration, category, description, prompt }) => (
                  <button
                    key={city}
                    type="button"
                    onClick={() => handleSelectDestination(prompt)}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-left shadow-2xs transition-all duration-300 hover:-translate-y-1 hover:border-sky-200 hover:shadow-lg"
                  >
                    <div className="w-full border-b border-slate-100 bg-gradient-to-br from-slate-50 via-white to-sky-50/70 p-5">
                      <div className="flex items-center justify-between">
                        <span
                          className="rounded-md border border-slate-200/80 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600"
                          style={{ fontFamily: '"JetBrains Mono", monospace' }}
                        >
                          {route}
                        </span>
                        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-slate-200/80 bg-white text-slate-500 transition-all duration-300 group-hover:border-sky-200 group-hover:text-sky-700">
                          <ArrowUpRight className="h-4 w-4" strokeWidth={1.6} />
                        </span>
                      </div>
                      <div className="mt-5 flex items-baseline justify-between">
                        <span className="text-2xl font-semibold tracking-tight text-slate-900">
                          {city}
                        </span>
                        <span
                          className="text-xs font-medium text-sky-700"
                          style={{ fontFamily: '"JetBrains Mono", monospace' }}
                        >
                          {iata}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-1 flex-col justify-between p-5">
                      <div>
                        <div className="mb-3 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-500">{country}</span>
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10px] font-semibold text-slate-700">
                            {duration}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-slate-600">{description}</p>
                      </div>

                      <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-[11px] font-semibold text-slate-700">
                        <span>{category}</span>
                        <span className="text-sky-700 transition-transform group-hover:translate-x-0.5">
                          Plan route →
                        </span>
                      </div>
                    </div>
                  </button>
                ),
              )}
            </div>
          </div>
        </section>

        {/* 3. Expanded About Section */}
        <section
          id="about"
          className="scroll-mt-16 border-t border-slate-200/80 bg-white py-24 md:py-32"
        >
          <div className="mx-auto max-w-5xl px-6">
            <div className="mb-14 grid gap-8 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-7">
                <span className="mb-3 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-slate-600 uppercase">
                  <FlaskConical className="h-3.5 w-3.5 text-sky-600" strokeWidth={1.75} />
                  About This Test Project
                </span>
                <h2 className="text-3xl font-semibold tracking-tight text-slate-900 md:text-5xl">
                  Built to explore{' '}
                  <span
                    className="font-normal italic text-sky-700"
                    style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: '1.08em' }}
                  >
                    agentic
                  </span>{' '}
                  travel planning
                </h2>
              </div>

              <div className="lg:col-span-5">
                <p className="text-sm leading-relaxed text-slate-600 md:text-base">
                  TripMate AI is an experimental full-stack test project designed to combine
                  cinematic scroll-driven web experiences with multi-agent AI travel orchestration.
                </p>
              </div>
            </div>

            <div className="mb-10 grid gap-6 md:grid-cols-12">
              <div className="rounded-3xl border border-slate-200 bg-gradient-to-br from-slate-50/90 via-white to-sky-50/40 p-7 shadow-2xs md:col-span-7 md:p-8">
                <div className="mb-5 flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-slate-900 text-white">
                    <User className="h-5 w-5" strokeWidth={1.6} />
                  </div>
                  <div>
                    <p className="text-xs font-semibold tracking-[0.12em] text-slate-500 uppercase">
                      Creator & Purpose
                    </p>
                    <h3 className="text-lg font-semibold text-slate-900">Ramitha Manilka</h3>
                  </div>
                </div>
                <p className="mb-4 text-sm leading-relaxed text-slate-600">
                  Hi! I built <span className="font-semibold text-slate-900">TripMate AI</span> as a
                  personal test project to experiment with real-world AI agent workflows, natural
                  language flight-route resolution, and motion-focused React interfaces.
                </p>
                <p className="text-sm leading-relaxed text-slate-600">
                  Instead of a static form, the goal was to test how specialized tools—like live
                  aviation schedule lookup, real-time web search, and stateful LLM memory—can come
                  together inside a clean, fast, interactive travel planner.
                </p>
              </div>

              <div className="flex flex-col justify-between rounded-3xl border border-slate-200 bg-white p-7 shadow-2xs md:col-span-5 md:p-8">
                <div>
                  <div className="mb-4 inline-flex items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
                    <FlaskConical className="h-4 w-4 text-sky-700" strokeWidth={1.6} />
                    Project Scope & Status
                  </div>
                  <h3 className="mb-2 text-lg font-semibold text-slate-900">
                    Prototype Sandbox
                  </h3>
                  <p className="text-sm leading-relaxed text-slate-600">
                    This frontend showcases the interactive hero, navigation glide, and conversational
                    planner UI. Flight & search tools live in the Python backend and continue to
                    evolve as new agent capabilities are tested.
                  </p>
                </div>

                <div className="mt-6 flex items-center gap-3 border-t border-slate-100 pt-4 text-xs text-slate-500">
                  <Database className="h-4 w-4 text-slate-400" strokeWidth={1.6} />
                  <span>Interactive UI preview · Multi-agent Python core</span>
                </div>
              </div>
            </div>

            <div className="mb-12 grid gap-5 md:grid-cols-3">
              {ARCHITECTURE_STEPS.map(({ icon: StepIcon, title, detail }, index) => (
                <div
                  key={title}
                  className="rounded-2xl border border-slate-200/90 bg-white p-6 shadow-2xs"
                >
                  <div className="mb-4 flex items-center justify-between">
                    <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/80 bg-slate-50 text-sky-700">
                      <StepIcon className="h-5 w-5" strokeWidth={1.6} />
                    </div>
                    <span
                      className="text-xs font-medium text-slate-400"
                      style={{ fontFamily: '"JetBrains Mono", monospace' }}
                    >
                      0{index + 1}
                    </span>
                  </div>
                  <h3 className="mb-2 text-base font-semibold text-slate-900">{title}</h3>
                  <p className="text-sm leading-relaxed text-slate-600">{detail}</p>
                </div>
              ))}
            </div>

          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200/80 bg-slate-50/70 py-10">
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-4 px-6 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
            <Layers className="h-4 w-4 text-sky-700" strokeWidth={1.75} />
            <span>
              TripMate
              <span
                className="ml-0.5 italic"
                style={{ fontFamily: '"Instrument Serif", Georgia, serif', fontSize: '1.15em' }}
              >
                AI
              </span>
            </span>
            <span className="text-slate-300">·</span>
            <span className="text-xs text-slate-500">Test Project by Ramitha Manilka</span>
          </div>

          <div className="flex items-center gap-6 text-xs font-medium text-slate-600">
            {['Home', 'Planner', 'Destinations', 'About'].map((label) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (label === 'Home') {
                    smoothScrollTo(0)
                    return
                  }
                  const el = document.getElementById(label.toLowerCase())
                  if (el) {
                    smoothScrollTo(el.getBoundingClientRect().top + window.scrollY - 64)
                  }
                }}
                className="transition-colors hover:text-slate-900"
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </footer>
    </div>
  )
}

export default App
