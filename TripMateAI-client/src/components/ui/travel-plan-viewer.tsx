import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  ArrowDownRight,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CloudSun,
  Copy,
  ExternalLink,
  Lightbulb,
  Loader2,
  MessageSquarePlus,
  Plane,
  ShieldAlert,
  Sparkles,
  Wallet,
} from "lucide-react";

export interface LivePlanData {
  thread_id?: string;
  mode?: "conversation" | "trip_plan" | "guardrail";
  answer: string;
  requires_approval?: boolean;
  approval_request?: string;
  approved?: boolean | null;
  human_feedback?: string;
  flight_results?: string;
  hotel_results?: string;
  weather_results?: string;
  budget_results?: string;
  itinerary?: string;
  selected_agents?: string[];
  trip_constraints?: Record<string, unknown>;
  supervisor_reasoning?: string;
  guardrail_allowed?: boolean;
  guardrail_reason?: string;
  llm_calls?: number;
}

interface ParsedWeather {
  city: string;
  temperature_c?: number;
  feels_like_c?: number;
  humidity?: number;
  condition?: string;
  wind_speed?: number;
  forecast: Array<{
    datetime: string;
    temperature: number;
    weather: string;
  }>;
}

interface ParsedFlight {
  airline: string;
  flight: string;
  status: string;
  depAirport: string;
  depIata: string;
  depTerminal: string;
  depGate: string;
  depScheduled: string;
  depDelay: string;
  arrAirport: string;
  arrIata: string;
  arrTerminal: string;
  arrGate: string;
  arrScheduled: string;
  arrDelay: string;
}

interface ParsedHotel {
  index: string;
  title: string;
  url: string;
  domain: string;
  snippet: string;
}

interface PlanSection {
  id: string;
  title: string;
  body: string;
}

// ----------------------------------------------------------------------
// Parsers
// ----------------------------------------------------------------------

function parseFlightResults(raw?: string): { header: string; flights: ParsedFlight[] } {
  if (!raw) return { header: "", flights: [] };
  const blocks = raw
    .split(/\n\s*---\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (blocks.length === 0) return { header: "", flights: [] };

  let header = "";
  const firstLines = blocks[0].split("\n");
  if (firstLines[0] && !firstLines[0].startsWith("Airline:")) {
    header = firstLines[0].trim();
    blocks[0] = firstLines.slice(1).join("\n").trim();
  }

  const flights: ParsedFlight[] = [];
  for (const block of blocks) {
    if (!block.includes("Airline:")) continue;

    const getVal = (pattern: RegExp) => block.match(pattern)?.[1]?.trim() ?? "N/A";
    const depSection = block.split("Arrival:")[0] ?? "";
    const arrSection = block.split("Arrival:")[1] ?? "";

    flights.push({
      airline: getVal(/^Airline:\s*(.+)$/m),
      flight: getVal(/^Flight:\s*(.+)$/m),
      status: getVal(/^Status:\s*(.+)$/m),
      depAirport: depSection.match(/-\s*Airport:\s*(.+)/)?.[1]?.trim() ?? "Unknown",
      depIata: depSection.match(/-\s*IATA:\s*(.+)/)?.[1]?.trim() ?? "—",
      depTerminal: depSection.match(/-\s*Terminal:\s*(.+)/)?.[1]?.trim() ?? "N/A",
      depGate: depSection.match(/-\s*Gate:\s*(.+)/)?.[1]?.trim() ?? "N/A",
      depScheduled: depSection.match(/-\s*Scheduled:\s*(.+)/)?.[1]?.trim() ?? "Unknown",
      depDelay: depSection.match(/-\s*Delay:\s*(.+)/)?.[1]?.trim() ?? "N/A",
      arrAirport: arrSection.match(/-\s*Airport:\s*(.+)/)?.[1]?.trim() ?? "Unknown",
      arrIata: arrSection.match(/-\s*IATA:\s*(.+)/)?.[1]?.trim() ?? "—",
      arrTerminal: arrSection.match(/-\s*Terminal:\s*(.+)/)?.[1]?.trim() ?? "N/A",
      arrGate: arrSection.match(/-\s*Gate:\s*(.+)/)?.[1]?.trim() ?? "N/A",
      arrScheduled: arrSection.match(/-\s*Scheduled:\s*(.+)/)?.[1]?.trim() ?? "Unknown",
      arrDelay: arrSection.match(/-\s*Delay:\s*(.+)/)?.[1]?.trim() ?? "N/A",
    });
  }

  return { header, flights };
}

function parseHotelResults(raw?: string): ParsedHotel[] {
  if (!raw) return [];

  // 1. Handle Tavily MCP response payload: "[{'type': 'text', 'text': '{\"results\": [...]}'}]"
  const trimmed = raw.trim();
  if (trimmed.includes("'results'") || trimmed.includes('"results"')) {
    let payloadText = trimmed;
    const textFieldMatch = trimmed.match(/['"]text['"]:\s*(['"])([\s\S]*)$/);
    if (textFieldMatch) {
      payloadText = textFieldMatch[2]
        .replace(/\\n/g, "\n")
        .replace(/\\"/g, '"')
        .replace(/\\'/g, "'");
    }

    try {
      const jsonMatch = payloadText.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          results?: Array<{ title?: string; url?: string; content?: string }>;
        };
        if (Array.isArray(parsed.results) && parsed.results.length > 0) {
          return parsed.results.map((r, idx) => {
            const url = r.url || "";
            let domain = "";
            if (url) {
              try {
                domain = new URL(url).hostname.replace(/^www\./, "");
              } catch {
                domain = url;
              }
            }
            return {
              index: String(idx + 1).padStart(2, "0"),
              title: (r.title || domain || `Stay Option ${idx + 1}`).trim(),
              url,
              domain,
              snippet: (r.content || "").replace(/\s+/g, " ").trim().slice(0, 240),
            };
          });
        }
      }
    } catch {
      // Payload was truncated at backend limit — extract complete result entries via regex
      const items: ParsedHotel[] = [];
      const itemRegex =
        /"url":\s*"([^"]+)"[\s\S]*?"title":\s*"([^"]+)"[\s\S]*?"content":\s*"([^"]*)/g;
      let m: RegExpExecArray | null;
      while ((m = itemRegex.exec(payloadText)) !== null) {
        const url = m[1];
        let domain = "";
        try {
          domain = new URL(url).hostname.replace(/^www\./, "");
        } catch {
          domain = url;
        }
        items.push({
          index: String(items.length + 1).padStart(2, "0"),
          title: m[2].replace(/\\"/g, '"').trim(),
          url,
          domain,
          snippet: m[3].replace(/\\"/g, '"').replace(/\s+/g, " ").trim().slice(0, 240),
        });
      }
      if (items.length > 0) return items;
    }
  }

  // 2. Plain markdown numbered hotel blocks
  const entries = raw.split(/\n\n+/).filter(Boolean);
  const items: ParsedHotel[] = [];

  for (const entry of entries) {
    const lines = entry
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const titleMatch = lines[0].match(/^(\d+)\.\s*\*\*(.+?)\*\*$/) || lines[0].match(/^(\d+)\.\s*(.+)$/);
    const index = titleMatch?.[1] ?? String(items.length + 1);
    const title = (titleMatch?.[2] ?? lines[0]).replace(/\*\*/g, "").trim();

    const urlLine = lines.find((l) => /^https?:\/\//i.test(l)) ?? "";
    const snippetLines = lines.slice(1).filter((l) => l !== urlLine);

    let domain = "";
    if (urlLine) {
      try {
        domain = new URL(urlLine).hostname.replace(/^www\./, "");
      } catch {
        domain = urlLine;
      }
    }

    items.push({
      index: index.padStart(2, "0"),
      title,
      url: urlLine,
      domain,
      snippet: snippetLines.join(" "),
    });
  }

  return items;
}

function parseWeatherResults(raw?: string): ParsedWeather | null {
  if (!raw) return null;

  const extractJsonBlock = (sectionText: string): Record<string, unknown> | null => {
    const textFieldMatch = sectionText.match(/'text':\s*'([\s\S]*?)'\s*(?:,|})/);
    const candidate = textFieldMatch
      ? textFieldMatch[1].replace(/\\n/g, "\n").replace(/\\'/g, "'")
      : sectionText;
    const jsonMatch = candidate.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    try {
      return JSON.parse(jsonMatch[0]) as Record<string, unknown>;
    } catch {
      return null;
    }
  };

  const parts = raw.split(/Forecast:/i);
  const currentObj = extractJsonBlock(parts[0] ?? raw);
  const forecastObj = parts[1] ? extractJsonBlock(parts[1]) : null;

  const destMatch = raw.match(/Destination:\s*(.+)/i);
  const city =
    (typeof currentObj?.city === "string" && currentObj.city) ||
    (typeof forecastObj?.city === "string" && forecastObj.city) ||
    destMatch?.[1]?.trim() ||
    "";

  if (!city && !currentObj && !forecastObj) return null;

  const forecastList = Array.isArray(forecastObj?.forecast)
    ? (forecastObj.forecast as Array<{ datetime: string; temperature: number; weather: string }>)
    : [];

  return {
    city,
    temperature_c: typeof currentObj?.temperature_c === "number" ? currentObj.temperature_c : undefined,
    feels_like_c: typeof currentObj?.feels_like_c === "number" ? currentObj.feels_like_c : undefined,
    humidity: typeof currentObj?.humidity === "number" ? currentObj.humidity : undefined,
    condition: typeof currentObj?.condition === "string" ? currentObj.condition : undefined,
    wind_speed: typeof currentObj?.wind_speed === "number" ? currentObj.wind_speed : undefined,
    forecast: forecastList,
  };
}

function splitMarkdownSections(markdown: string): { intro: string; sections: PlanSection[] } {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const sections: PlanSection[] = [];
  const introLines: string[] = [];
  let current: { title: string; lines: string[] } | null = null;

  const headingRegex = /^(?:#{1,3}\s+(.+)|(?:\*\*)?(\d+\.\s+[^*\n]+?)(?:\*\*)?)\s*$/;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(headingRegex);
    const headingText = match ? (match[1] || match[2] || "").replace(/\*\*/g, "").trim() : "";

    const isTopHeading =
      Boolean(headingText) &&
      (/^#{1,3}\s+/.test(trimmed) || /^(?:\*\*)?\d+\.\s+/.test(trimmed)) &&
      headingText.length <= 75;

    if (isTopHeading) {
      if (current) {
        sections.push({
          id: `sec-${sections.length}`,
          title: current.title,
          body: current.lines.join("\n").trim(),
        });
      }
      current = { title: headingText, lines: [] };
    } else if (current) {
      current.lines.push(line);
    } else {
      introLines.push(line);
    }
  }

  if (current) {
    sections.push({
      id: `sec-${sections.length}`,
      title: current.title,
      body: current.lines.join("\n").trim(),
    });
  }

  return {
    intro: introLines.join("\n").trim(),
    sections: sections.filter((s) => s.body.length > 0),
  };
}

function splitDayBlocksWithRemainder(body: string): {
  days: { label: string; content: string }[];
  remainder: string;
} {
  const lines = body.split("\n");
  const days: { label: string; lines: string[] }[] = [];
  const remainderLines: string[] = [];
  let inRemainder = false;

  const dayRegex = /^(?:#{1,4}\s*|[-*•]\s*)?(?:\*\*)?(Day\s+\d+(?:\s*[:\-–—].*)?)(?:\*\*)?\s*$/i;
  const nonDayHeadingRegex =
    /^(?:#{1,4}\s*|\*\*)?(?:Estimated\s+(?:Budget|Total|Daily\s+(?:Expense|Budget))|Total\s+(?:Estimated\s+)?(?:Budget|Cost|Trip\s+Cost|Expense)|Budget\s+(?:Breakdown|Summary)|Value\s+&?\s*Travel|Final\s+Recommendations?|Practical\s+(?:Recommendations?|Tips)|Key\s+Local\s+Transport|Top\s+Recommended\s+Hotels?)\b/i;

  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(dayRegex);
    if (match) {
      inRemainder = false;
      const cleanLabel = match[1].replace(/\*\*/g, "").trim();
      days.push({ label: cleanLabel, lines: [] });
    } else if (days.length > 0 && nonDayHeadingRegex.test(trimmed)) {
      inRemainder = true;
      remainderLines.push(line);
    } else if (inRemainder) {
      remainderLines.push(line);
    } else if (days.length > 0) {
      days[days.length - 1].lines.push(line);
    }
  }

  if (days.length === 0) {
    return { days: [], remainder: "" };
  }

  return {
    days: days.map((d) => ({
      label: d.label,
      content: d.lines.join("\n").trim(),
    })),
    remainder: remainderLines.join("\n").trim(),
  };
}

function splitDayBlocks(body: string): { label: string; content: string }[] {
  return splitDayBlocksWithRemainder(body).days;
}

function extractTripBoardModel(data: LivePlanData) {
  const parsedAnswer = splitMarkdownSections(data.answer || "");
  const findSection = (keywords: string[]) =>
    parsedAnswer.sections.find((s) =>
      keywords.some((kw) => s.title.toLowerCase().includes(kw)),
    );

  const summarySec = findSection(["summary", "overview"]);
  const flightSec = findSection(["flight"]);
  const hotelSec = findSection(["hotel", "stay", "accommodat"]);
  const itinerarySec = findSection(["itinerary", "day-by-day", "schedule"]);
  const budgetSec = findSection(["value", "logistics", "budget", "cost", "expense", "total"]);
  const tipsSec = findSection(["recommend", "tip", "advice"]);

  let parsedDays = itinerarySec
    ? splitDayBlocksWithRemainder(itinerarySec.body)
    : { days: [], remainder: "" };
  if (parsedDays.days.length === 0 && data.itinerary) {
    parsedDays = splitDayBlocksWithRemainder(data.itinerary);
  }
  if (parsedDays.days.length === 0) {
    parsedDays = splitDayBlocksWithRemainder(data.answer || "");
  }

  const combinedBudget = [budgetSec?.body, parsedDays.remainder]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join("\n\n");

  const rawSummary =
    summarySec?.body ||
    parsedAnswer.intro ||
    (data.answer || "")
      .replace(/^#+\s+.*$/gm, "")
      .trim();
  const cleanSummary = rawSummary
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const shortSummary =
    cleanSummary.length > 220 ? `${cleanSummary.slice(0, 217).trim()}…` : cleanSummary;

  const weather = parseWeatherResults(data.weather_results);

  return {
    parsedAnswer,
    summaryText: shortSummary,
    days: parsedDays.days,
    flightSectionBody: flightSec?.body ?? "",
    hotelSectionBody: hotelSec?.body ?? "",
    itineraryFallbackBody: itinerarySec?.body ?? data.itinerary ?? "",
    budgetSectionBody: combinedBudget,
    tipsSectionBody: tipsSec?.body ?? "",
    weather,
  };
}

function formatIsoTime(raw: string): string {
  if (!raw || raw === "Unknown" || raw === "N/A") return raw || "—";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ----------------------------------------------------------------------
// Clean Inline & Block Markdown Renderer
// ----------------------------------------------------------------------

function renderInline(text: string): ReactNode[] {
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s)]+)/g;
  const parts: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={key++}
          className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-800"
          style={{ fontFamily: '"JetBrains Mono", monospace' }}
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch) {
        parts.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noreferrer noopener"
            className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        parts.push(token);
      }
    } else {
      parts.push(
        <a
          key={key++}
          href={token}
          target="_blank"
          rel="noreferrer noopener"
          className="font-medium text-sky-700 underline decoration-sky-300 underline-offset-2 hover:text-sky-900"
        >
          {token}
        </a>,
      );
    }
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

function renderCellLines(cell: string): ReactNode[] {
  const lines = cell
    .split(/<br\s*\/?>/gi)
    .map((part) => part.trim())
    .filter(Boolean);
  if (lines.length <= 1) {
    return renderInline(lines[0] ?? cell);
  }
  return lines.map((part, idx) => (
    <span key={idx} className="block py-0.5 leading-relaxed">
      {renderInline(part)}
    </span>
  ));
}

function RichText({ text }: { text: string }) {
  const lines = text.replace(/<br\s*\/?>/gi, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i].trim();

    if (!line || line === "---") {
      i++;
      continue;
    }

    // Markdown table
    if (line.startsWith("|") && i + 1 < lines.length && /^\|[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const headerCells = line
        .split("|")
        .slice(1, -1)
        .map((c) => c.trim());
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          lines[i]
            .trim()
            .split("|")
            .slice(1, -1)
            .map((c) => c.trim()),
        );
        i++;
      }
      blocks.push(
        <div key={key++} className="my-2 overflow-x-auto rounded-xl border border-slate-200/90">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-700">
              <tr>
                {headerCells.map((h, idx) => (
                  <th key={idx} className="border-b border-slate-200 px-3.5 py-2.5">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-slate-50/50">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="align-top px-3.5 py-2.5 text-slate-700">
                      {renderCellLines(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Subheadings
    const subMatch = line.match(/^#{2,4}\s+(.+)$/);
    if (subMatch) {
      blocks.push(
        <h5 key={key++} className="pt-2 text-sm font-semibold tracking-tight text-slate-900">
          {renderInline(subMatch[1])}
        </h5>,
      );
      i++;
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, "").trim());
        i++;
      }
      blocks.push(
        <ul key={key++} className="space-y-2 pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500/80" />
              <span>{renderInline(item)}</span>
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, "").trim());
        i++;
      }
      blocks.push(
        <ol key={key++} className="space-y-2 pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700">
              <span
                className="mt-0.5 shrink-0 text-xs font-semibold text-sky-700"
                style={{ fontFamily: '"JetBrains Mono", monospace' }}
              >
                {idx + 1}.
              </span>
              <span>{renderInline(item)}</span>
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(?:#{2,4}\s+|[-*•]\s+|\d+\.\s+|\|)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push(
      <p key={key++} className="text-sm leading-relaxed text-slate-700 md:text-[15px]">
        {renderInline(paraLines.join(" "))}
      </p>,
    );
  }

  return <div className="space-y-2.5">{blocks}</div>;
}

// ----------------------------------------------------------------------
// Interactive Sub-Views
// ----------------------------------------------------------------------

function SectionIcon({ title }: { title: string }) {
  const lower = title.toLowerCase();
  if (lower.includes("flight")) return <Plane className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
  if (lower.includes("hotel") || lower.includes("stay")) {
    return <Building2 className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
  }
  if (lower.includes("itinerary") || lower.includes("day")) {
    return <CalendarDays className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
  }
  if (lower.includes("budget") || lower.includes("cost") || lower.includes("expense")) {
    return <Wallet className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
  }
  if (lower.includes("recommend") || lower.includes("tip")) {
    return <Lightbulb className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
  }
  return <Sparkles className="h-4 w-4 text-sky-700" strokeWidth={1.6} />;
}

function InteractiveSectionCard({
  section,
  defaultOpen = false,
}: {
  section: PlanSection;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [selectedDay, setSelectedDay] = useState<number | "all">("all");
  const dayBlocks = useMemo(() => splitDayBlocks(section.body), [section.body]);

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-slate-50/80"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-slate-50">
            <SectionIcon title={section.title} />
          </span>
          <span className="text-xs font-semibold tracking-tight text-slate-900 md:text-sm">
            {section.title}
          </span>
        </div>
        {open ? (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {open ? (
        <div className="border-t border-slate-100 px-4 py-3.5">
          {dayBlocks.length > 0 ? (
            <div className="space-y-3.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedDay("all")}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    selectedDay === "all"
                      ? "bg-slate-900 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900"
                  }`}
                >
                  All Days
                </button>
                {dayBlocks.map((day, idx) => {
                  const shortLabel = day.label.match(/^Day\s+\d+/i)?.[0] ?? `Day ${idx + 1}`;
                  return (
                    <button
                      key={day.label}
                      type="button"
                      onClick={() => setSelectedDay(idx)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        selectedDay === idx
                          ? "bg-sky-700 text-white"
                          : "border border-slate-200 bg-white text-slate-600 hover:border-sky-200 hover:text-slate-900"
                      }`}
                    >
                      {shortLabel}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3">
                {(selectedDay === "all" ? dayBlocks : [dayBlocks[selectedDay]]).map((day) => (
                  <div
                    key={day.label}
                    className="rounded-xl border border-slate-200/70 bg-slate-50/50 p-3.5"
                  >
                    <h4 className="mb-2 text-xs font-semibold text-slate-900">{day.label}</h4>
                    <RichText text={day.content} />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <RichText text={section.body} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function FlightsView({ raw }: { raw: string }) {
  const { header, flights } = useMemo(() => parseFlightResults(raw), [raw]);
  const [statusFilter, setStatusFilter] = useState<string>("all");

  if (flights.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <RichText text={raw} />
      </div>
    );
  }

  const statuses = Array.from(new Set(flights.map((f) => f.status.toLowerCase())));
  const visible =
    statusFilter === "all"
      ? flights
      : flights.filter((f) => f.status.toLowerCase() === statusFilter);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-slate-700">
          {header || "Live Flights"}{" "}
          <span className="text-slate-400">({visible.length})</span>
        </p>
        {statuses.length > 1 ? (
          <div className="flex flex-wrap gap-1">
            {["all", ...statuses].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium uppercase transition-colors ${
                  statusFilter === st
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {visible.map((f, idx) => (
          <div
            key={`${f.flight}-${idx}`}
            className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-slate-900">{f.airline}</p>
                <p
                  className="text-[11px] font-medium text-sky-700"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  {f.flight}
                </p>
              </div>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[10px] font-semibold uppercase text-slate-600">
                {f.status}
              </span>
            </div>

            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-xl bg-slate-50/80 p-3">
              <div>
                <p
                  className="text-base font-semibold text-slate-900"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  {f.depIata}
                </p>
                <p className="line-clamp-1 text-[11px] text-slate-500" title={f.depAirport}>
                  {f.depAirport}
                </p>
                <p className="mt-1 inline-flex items-center gap-1 text-[10px] text-slate-600">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {formatIsoTime(f.depScheduled)}
                </p>
              </div>

              <div className="flex flex-col items-center px-1 text-sky-600">
                <Plane className="h-4 w-4" strokeWidth={1.6} />
              </div>

              <div className="text-right">
                <p
                  className="text-base font-semibold text-slate-900"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  {f.arrIata}
                </p>
                <p className="line-clamp-1 text-[11px] text-slate-500" title={f.arrAirport}>
                  {f.arrAirport}
                </p>
                <p className="mt-1 inline-flex items-center justify-end gap-1 text-[10px] text-slate-600">
                  <Clock className="h-3 w-3 text-slate-400" />
                  {formatIsoTime(f.arrScheduled)}
                </p>
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
              <span>
                Dep T{f.depTerminal} · Gate {f.depGate}
              </span>
              <span>
                Arr T{f.arrTerminal} · Gate {f.arrGate}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function HotelsView({ raw }: { raw: string }) {
  const hotels = useMemo(() => parseHotelResults(raw), [raw]);

  if (hotels.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <RichText text={raw} />
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-3">
        <h4 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Building2 className="h-4 w-4 text-sky-700" />
          Stay Search Results
        </h4>
        <span
          className="text-xs font-medium text-slate-500"
          style={{ fontFamily: '"JetBrains Mono", monospace' }}
        >
          {hotels.length} sources
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/40 text-xs font-semibold tracking-[0.08em] text-slate-500 uppercase">
              <th className="w-14 px-5 py-2.5">#</th>
              <th className="px-5 py-2.5">Hotel / Guide</th>
              <th className="w-36 px-5 py-2.5 text-right">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {hotels.map((item) => (
              <tr key={`${item.index}-${item.title}`} className="transition-colors hover:bg-slate-50/60">
                <td
                  className="align-top px-5 py-3.5 text-xs font-semibold text-sky-700"
                  style={{ fontFamily: '"JetBrains Mono", monospace' }}
                >
                  {item.index}
                </td>
                <td className="align-top px-5 py-3.5">
                  <p className="font-semibold text-slate-900">{item.title}</p>
                  {item.snippet ? (
                    <p className="mt-1 text-sm leading-relaxed text-slate-600">{item.snippet}</p>
                  ) : null}
                </td>
                <td className="align-top px-5 py-3.5 text-right">
                  {item.url ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-sky-700 hover:border-sky-200 hover:bg-sky-50"
                    >
                      {item.domain || "Visit"}
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : (
                    <span className="text-xs text-slate-400">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function DayScheduleTable({ day }: { day: { label: string; content: string } }) {
  const rows = useMemo(() => {
    return day.content
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && l !== "---")
      .map((line) => line.replace(/^[-*•]\s+/, "").trim());
  }, [day.content]);

  const hasBulletOnlyRows = rows.length > 0 && rows.every((r) => !r.startsWith("|") && !r.startsWith("#"));

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-sky-700" strokeWidth={1.7} />
          <h4 className="text-base font-semibold text-slate-900">{day.label}</h4>
        </div>
        <span
          className="text-xs font-medium text-slate-500"
          style={{ fontFamily: '"JetBrains Mono", monospace' }}
        >
          {rows.length} {rows.length === 1 ? "item" : "items"}
        </span>
      </div>

      {hasBulletOnlyRows ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm md:text-[15px]">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/40 text-xs font-semibold tracking-[0.08em] text-slate-500 uppercase">
                <th className="w-16 px-5 py-2.5">Step</th>
                <th className="px-5 py-2.5">Plan &amp; Highlights</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((item, idx) => {
                const splitMatch = item.match(/^\*\*([^*]+?)\*\*\s*[:\-–—]?\s*(.+)$/) ||
                  item.match(/^([A-Za-z0-9 &/]{2,22}):\s+(.+)$/);
                return (
                  <tr key={idx} className="transition-colors hover:bg-slate-50/60">
                    <td
                      className="align-top px-5 py-3.5 text-xs font-semibold text-sky-700"
                      style={{ fontFamily: '"JetBrains Mono", monospace' }}
                    >
                      {String(idx + 1).padStart(2, "0")}
                    </td>
                    <td className="px-5 py-3.5 leading-relaxed text-slate-700">
                      {splitMatch ? (
                        <span>
                          <span className="font-semibold text-slate-900">{splitMatch[1]}: </span>
                          {renderInline(splitMatch[2])}
                        </span>
                      ) : (
                        renderInline(item)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="p-5">
          <RichText text={day.content} />
        </div>
      )}
    </div>
  );
}

function WeatherPanel({ weather }: { weather: ParsedWeather }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-sky-200 bg-sky-50 text-sky-700">
            <CloudSun className="h-5 w-5" strokeWidth={1.7} />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">{weather.city} Live Weather</p>
            {weather.condition ? (
              <p className="text-xs capitalize text-slate-600">{weather.condition}</p>
            ) : null}
          </div>
        </div>

        <div
          className="flex flex-wrap items-center gap-3 text-sm text-slate-700"
          style={{ fontFamily: '"JetBrains Mono", monospace' }}
        >
          {weather.temperature_c !== undefined ? (
            <span className="rounded-lg bg-sky-50 px-3 py-1 font-semibold text-sky-800 ring-1 ring-sky-200/70">
              {weather.temperature_c.toFixed(1)}°C
            </span>
          ) : null}
          {weather.humidity !== undefined ? (
            <span className="text-slate-600">Humidity {weather.humidity}%</span>
          ) : null}
          {weather.wind_speed !== undefined ? (
            <span className="text-slate-600">Wind {weather.wind_speed} m/s</span>
          ) : null}
        </div>
      </div>

      {weather.forecast.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/40 text-xs font-semibold tracking-[0.08em] text-slate-500 uppercase">
                <th className="px-5 py-2.5">Time</th>
                <th className="px-5 py-2.5">Temp</th>
                <th className="px-5 py-2.5">Conditions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {weather.forecast.map((slot) => (
                <tr key={slot.datetime} className="hover:bg-slate-50/50">
                  <td
                    className="px-5 py-3 text-xs text-slate-700"
                    style={{ fontFamily: '"JetBrains Mono", monospace' }}
                  >
                    {formatIsoTime(slot.datetime)}
                  </td>
                  <td
                    className="px-5 py-3 font-semibold text-slate-900"
                    style={{ fontFamily: '"JetBrains Mono", monospace' }}
                  >
                    {slot.temperature}°C
                  </td>
                  <td className="px-5 py-3 capitalize text-slate-700">{slot.weather}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function formatAgentBadge(agentName: string): string {
  return agentName
    .replace(/_agent$/i, "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function ChatTripSummaryCard({
  data,
  isOfflinePreview = false,
  isSelected = false,
  onSelect,
}: {
  data: LivePlanData;
  isOfflinePreview?: boolean;
  isSelected?: boolean;
  onSelect?: () => void;
}) {
  const model = useMemo(() => extractTripBoardModel(data), [data]);

  if (data.guardrail_allowed === false || data.mode === "guardrail") {
    return (
      <div className="w-full max-w-[92%] space-y-2.5 rounded-2xl rounded-bl-sm border border-amber-200 bg-amber-50/70 p-5 text-sm text-amber-950">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.12em] text-amber-800 uppercase">
          <ShieldAlert className="h-4 w-4" strokeWidth={1.75} />
          Travel Request Guardrail
        </div>
        <p className="text-sm leading-relaxed text-amber-900">
          {data.guardrail_reason || data.answer}
        </p>
      </div>
    );
  }

  if (data.mode === "conversation") {
    return (
      <div className="w-full max-w-[90%] space-y-2 rounded-2xl rounded-bl-sm border border-slate-200 bg-white p-5 text-sm shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.12em] text-sky-700 uppercase">
            <Sparkles className="h-4 w-4" strokeWidth={1.75} />
            TripMate Assistant
          </div>
          {isOfflinePreview ? (
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-500">
              Offline preview
            </span>
          ) : null}
        </div>
        <RichText text={data.answer} />
      </div>
    );
  }

  const awaitingApproval = Boolean(data.requires_approval);
  const statusLabel = awaitingApproval
    ? "Draft Ready · Needs Approval"
    : data.approved === true
      ? "Approved & Finalized"
      : data.human_feedback
        ? "Revised & Finalized"
        : "TripMate AI Plan Ready";

  return (
    <div
      className={`w-full max-w-[92%] space-y-3 rounded-2xl rounded-bl-sm border p-5 text-sm transition-colors ${
        awaitingApproval
          ? "border-amber-200 bg-amber-50/35 shadow-2xs"
          : isSelected
            ? "border-sky-200 bg-sky-50/40 shadow-2xs"
            : "border-slate-200 bg-slate-50/70"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className={`flex items-center gap-2 text-xs font-semibold tracking-[0.12em] uppercase ${
            awaitingApproval ? "text-amber-800" : "text-sky-700"
          }`}
        >
          {awaitingApproval ? (
            <Clock className="h-4 w-4" strokeWidth={1.75} />
          ) : (
            <Sparkles className="h-4 w-4" strokeWidth={1.75} />
          )}
          {statusLabel}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {Array.isArray(data.selected_agents) && data.selected_agents.length > 0 ? (
            <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
              {data.selected_agents.length} specialists
            </span>
          ) : null}
          {isOfflinePreview ? (
            <span className="rounded-full border border-slate-200 bg-white px-3 py-0.5 text-xs font-medium text-slate-500">
              Offline preview
            </span>
          ) : null}
        </div>
      </div>

      <p className="text-sm leading-relaxed text-slate-800 md:text-[15px]">
        {model.summaryText || "Your structured itinerary, flight route, and stay picks are ready below."}
      </p>

      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-slate-200/70 pt-3">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
          {model.days.length > 0 ? (
            <span className="rounded-md bg-white px-2.5 py-1 ring-1 ring-slate-200/80">
              {model.days.length} Days
            </span>
          ) : null}
          {data.flight_results ? (
            <span className="rounded-md bg-white px-2.5 py-1 ring-1 ring-slate-200/80">
              Flights
            </span>
          ) : null}
          {data.hotel_results ? (
            <span className="rounded-md bg-white px-2.5 py-1 ring-1 ring-slate-200/80">
              Stays
            </span>
          ) : null}
          {data.budget_results ? (
            <span className="rounded-md bg-white px-2.5 py-1 ring-1 ring-slate-200/80">
              Tips
            </span>
          ) : null}
          {model.weather?.temperature_c !== undefined ? (
            <span className="rounded-md bg-white px-2.5 py-1 ring-1 ring-slate-200/80">
              {model.weather.city} {model.weather.temperature_c.toFixed(0)}°C
            </span>
          ) : null}
        </div>

        <button
          type="button"
          onClick={onSelect}
          className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-white transition-colors ${
            awaitingApproval
              ? "bg-amber-700 hover:bg-amber-800"
              : "bg-slate-900 hover:bg-slate-800"
          }`}
        >
          <span>
            {awaitingApproval
              ? "Review & approve below"
              : isSelected
                ? "View table below"
                : "Open in table"}
          </span>
          <ArrowDownRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function TripResultsBoard({
  data,
  queryTitle,
  isOfflinePreview = false,
  onReviewDecision,
  isSubmittingDecision = false,
}: {
  data: LivePlanData;
  queryTitle?: string;
  isOfflinePreview?: boolean;
  onReviewDecision?: (approved: boolean, feedback: string) => void | Promise<void>;
  isSubmittingDecision?: boolean;
}) {
  const model = useMemo(() => extractTripBoardModel(data), [data]);
  const defaultTab = model.days.length > 0 ? "day-0" : "flights";
  const [activeTab, setActiveTab] = useState<string>(defaultTab);
  const [copied, setCopied] = useState(false);
  const [showRevisionForm, setShowRevisionForm] = useState(false);
  const [revisionFeedback, setRevisionFeedback] = useState("");

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(data.answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  };

  const selectedDayIndex = activeTab.startsWith("day-")
    ? Number(activeTab.replace("day-", ""))
    : -1;

  const awaitingApproval = Boolean(data.requires_approval);

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-300 overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-[0_20px_60px_-28px_rgba(15,23,42,0.12)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-6 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tracking-[0.12em] text-sky-700 uppercase">
            <CalendarDays className="h-4 w-4" strokeWidth={1.75} />
            <span>
              {awaitingApproval ? "Draft Plan Review" : "Interactive Trip Breakdown"}
            </span>
            {data.approved === true && !awaitingApproval ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Approved
              </span>
            ) : null}
            {isOfflinePreview ? (
              <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-xs font-medium normal-case tracking-normal text-slate-500">
                Preview
              </span>
            ) : null}
          </div>
          {queryTitle ? (
            <p className="mt-1 truncate text-base font-semibold text-slate-900">{queryTitle}</p>
          ) : null}
          {Array.isArray(data.selected_agents) && data.selected_agents.length > 0 ? (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-slate-500">Supervisor routed:</span>
              {data.selected_agents.map((agent) => (
                <span
                  key={agent}
                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                >
                  {formatAgentBadge(agent)}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-900 md:text-sm"
        >
          {copied ? (
            <Fragment>
              <Check className="h-4 w-4 text-sky-700" />
              Copied
            </Fragment>
          ) : (
            <Fragment>
              <Copy className="h-4 w-4" />
              Copy Full Plan
            </Fragment>
          )}
        </button>
      </div>

      {/* Human-in-the-Loop Approval Bar */}
      {awaitingApproval && onReviewDecision ? (
        <div className="border-b border-amber-200/80 bg-amber-50/60 px-6 py-4">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div className="space-y-1">
              <p className="text-xs font-semibold tracking-[0.1em] text-amber-900 uppercase">
                Human-in-the-Loop Approval Required
              </p>
              <p className="text-sm leading-relaxed text-amber-950">
                {data.approval_request ||
                  "Review the draft itinerary tabs below. Approve to finalize your plan or send feedback for changes."}
              </p>
              {data.supervisor_reasoning ? (
                <p className="text-xs text-amber-800/90">{data.supervisor_reasoning}</p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isSubmittingDecision}
                onClick={() => void onReviewDecision(true, "")}
                className="inline-flex items-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm"
              >
                {isSubmittingDecision ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                {isSubmittingDecision ? "Finalizing…" : "Approve & Finalize"}
              </button>

              <button
                type="button"
                disabled={isSubmittingDecision}
                onClick={() => setShowRevisionForm((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-white px-4 py-2.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100/70 disabled:opacity-50 md:text-sm"
              >
                <MessageSquarePlus className="h-4 w-4" />
                Request Changes
              </button>
            </div>
          </div>

          {showRevisionForm ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (isSubmittingDecision) return;
                void onReviewDecision(false, revisionFeedback.trim());
              }}
              className="mt-3.5 flex flex-col gap-2.5 border-t border-amber-200/70 pt-3.5 sm:flex-row"
            >
              <input
                type="text"
                value={revisionFeedback}
                onChange={(e) => setRevisionFeedback(e.target.value)}
                placeholder="Tell TripMate what to adjust (e.g. stay closer to Marina, add a desert safari on Day 2)..."
                className="flex-1 rounded-full border border-amber-300 bg-white px-4 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSubmittingDecision || !revisionFeedback.trim()}
                className="inline-flex items-center justify-center gap-1.5 rounded-full bg-amber-800 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-900 disabled:cursor-not-allowed disabled:opacity-45 md:text-sm"
              >
                {isSubmittingDecision ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : null}
                Revise Draft
              </button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* Selector Tabs: Day 1, Day 2, ..., Flights, Stays, Weather, Tips & Notes */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 bg-white px-6 py-3.5">
        {model.days.map((day, idx) => {
          const shortLabel = day.label.match(/^Day\s+\d+/i)?.[0] ?? `Day ${idx + 1}`;
          const tabKey = `day-${idx}`;
          const active = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
                active
                  ? "bg-slate-900 text-white shadow-2xs"
                  : "border border-slate-200 bg-slate-50/70 text-slate-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900"
              }`}
            >
              {shortLabel}
            </button>
          );
        })}

        {model.days.length === 0 && model.itineraryFallbackBody ? (
          <button
            type="button"
            onClick={() => setActiveTab("itinerary")}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
              activeTab === "itinerary"
                ? "bg-slate-900 text-white shadow-2xs"
                : "border border-slate-200 bg-slate-50/70 text-slate-700 hover:border-sky-200 hover:text-slate-900"
            }`}
          >
            <CalendarDays className="h-4 w-4" />
            Itinerary
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setActiveTab("flights")}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
            activeTab === "flights"
              ? "bg-slate-900 text-white shadow-2xs"
              : "border border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900"
          }`}
        >
          <Plane className="h-4 w-4" />
          Flights
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("stays")}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
            activeTab === "stays"
              ? "bg-slate-900 text-white shadow-2xs"
              : "border border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900"
          }`}
        >
          <Building2 className="h-4 w-4" />
          Stays
        </button>

        {model.weather ? (
          <button
            type="button"
            onClick={() => setActiveTab("weather")}
            className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
              activeTab === "weather"
                ? "bg-slate-900 text-white shadow-2xs"
                : "border border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900"
            }`}
          >
            <CloudSun className="h-4 w-4" />
            Weather
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setActiveTab("total")}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors md:text-sm ${
            activeTab === "total"
              ? "bg-slate-900 text-white shadow-2xs"
              : "border border-slate-200 bg-white text-slate-700 hover:border-sky-200 hover:bg-sky-50/50 hover:text-slate-900"
          }`}
        >
          <Lightbulb className="h-4 w-4" />
          Tips &amp; Logistics
        </button>
      </div>

      {/* Selected Panel Content */}
      <div className="bg-slate-50/40 p-5 md:p-6">
        {selectedDayIndex >= 0 && model.days[selectedDayIndex] ? (
          <DayScheduleTable day={model.days[selectedDayIndex]} />
        ) : activeTab === "itinerary" ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <RichText text={model.itineraryFallbackBody || data.answer} />
          </div>
        ) : activeTab === "flights" ? (
          <div className="space-y-4">
            {model.flightSectionBody ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <h4 className="mb-3.5 flex items-center gap-2 text-sm font-semibold tracking-[0.06em] text-slate-900 uppercase">
                  <Plane className="h-4 w-4 text-sky-700" />
                  Route &amp; Flight Guidance
                </h4>
                <RichText text={model.flightSectionBody} />
              </div>
            ) : null}
            {data.flight_results ? <FlightsView raw={data.flight_results} /> : null}
          </div>
        ) : activeTab === "stays" ? (
          <div className="space-y-4">
            {model.hotelSectionBody ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <h4 className="mb-3.5 flex items-center gap-2 text-sm font-semibold tracking-[0.06em] text-slate-900 uppercase">
                  <Building2 className="h-4 w-4 text-sky-700" />
                  Recommended Areas &amp; Stays
                </h4>
                <RichText text={model.hotelSectionBody} />
              </div>
            ) : null}
            {data.hotel_results ? <HotelsView raw={data.hotel_results} /> : null}
          </div>
        ) : activeTab === "weather" && model.weather ? (
          <WeatherPanel weather={model.weather} />
        ) : (
          <div className="space-y-4">
            {model.budgetSectionBody ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <h4 className="mb-3.5 flex items-center gap-2 text-sm font-semibold tracking-[0.06em] text-slate-900 uppercase">
                  <Lightbulb className="h-4 w-4 text-sky-700" />
                  Value &amp; Travel Logistics
                </h4>
                <RichText text={model.budgetSectionBody} />
              </div>
            ) : null}
            {data.budget_results ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <h4 className="mb-3.5 flex items-center gap-2 text-sm font-semibold tracking-[0.06em] text-slate-900 uppercase">
                  <Lightbulb className="h-4 w-4 text-sky-700" />
                  Transit &amp; Planning Notes
                </h4>
                <RichText text={data.budget_results} />
              </div>
            ) : null}
            {model.tipsSectionBody ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <h4 className="mb-3.5 flex items-center gap-2 text-sm font-semibold tracking-[0.06em] text-slate-900 uppercase">
                  <Lightbulb className="h-4 w-4 text-sky-700" />
                  Practical Recommendations
                </h4>
                <RichText text={model.tipsSectionBody} />
              </div>
            ) : null}
            {!model.budgetSectionBody && !data.budget_results && !model.tipsSectionBody ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 md:p-6">
                <RichText text={data.answer} />
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------
// Main Viewer
// ----------------------------------------------------------------------

export function TravelPlanViewer({ data }: { data: LivePlanData }) {
  const [activeTab, setActiveTab] = useState<"answer" | "flights" | "hotels">("answer");
  const [copied, setCopied] = useState(false);

  const parsedAnswer = useMemo(() => splitMarkdownSections(data.answer), [data.answer]);
  const parsedFlights = useMemo(
    () => parseFlightResults(data.flight_results),
    [data.flight_results],
  );
  const parsedHotels = useMemo(
    () => parseHotelResults(data.hotel_results),
    [data.hotel_results],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(data.answer);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in restricted contexts
    }
  };

  return (
    <div className="w-full max-w-[96%] space-y-3.5 rounded-2xl rounded-bl-sm border border-slate-200 bg-slate-50/70 p-4 text-sm text-slate-800 md:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.12em] text-sky-700 uppercase">
          <Sparkles className="h-3.5 w-3.5" strokeWidth={1.75} />
          TripMate AI Plan
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab("answer")}
            className={`rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
              activeTab === "answer"
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
            }`}
          >
            Itinerary
          </button>

          {data.flight_results ? (
            <button
              type="button"
              onClick={() => setActiveTab("flights")}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                activeTab === "flights"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              }`}
            >
              Flights
              {parsedFlights.flights.length > 0 ? (
                <span className="opacity-75">({parsedFlights.flights.length})</span>
              ) : null}
            </button>
          ) : null}

          {data.hotel_results ? (
            <button
              type="button"
              onClick={() => setActiveTab("hotels")}
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${
                activeTab === "hotels"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
              }`}
            >
              Stays
              {parsedHotels.length > 0 ? (
                <span className="opacity-75">({parsedHotels.length})</span>
              ) : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900"
            aria-label="Copy itinerary to clipboard"
          >
            {copied ? (
              <Fragment>
                <Check className="h-3 w-3 text-sky-700" />
                Copied
              </Fragment>
            ) : (
              <Fragment>
                <Copy className="h-3 w-3" />
                Copy
              </Fragment>
            )}
          </button>
        </div>
      </div>

      {activeTab === "answer" ? (
        <div className="space-y-2.5">
          {parsedAnswer.intro ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
              <RichText text={parsedAnswer.intro} />
            </div>
          ) : null}

          {parsedAnswer.sections.length > 0 ? (
            <div className="space-y-2.5">
              {parsedAnswer.sections.map((section) => (
                <InteractiveSectionCard
                  key={section.id}
                  section={section}
                  defaultOpen={false}
                />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
              <RichText text={data.answer} />
            </div>
          )}
        </div>
      ) : activeTab === "flights" && data.flight_results ? (
        <FlightsView raw={data.flight_results} />
      ) : activeTab === "hotels" && data.hotel_results ? (
        <HotelsView raw={data.hotel_results} />
      ) : null}
    </div>
  );
}
