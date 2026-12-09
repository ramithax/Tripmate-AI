import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Lightbulb,
  Plane,
  Sparkles,
  Wallet,
} from "lucide-react";

export interface LivePlanData {
  thread_id?: string;
  answer: string;
  flight_results?: string;
  hotel_results?: string;
  itinerary?: string;
  llm_calls?: number;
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

    // Only treat top-level headings (# / ##) or numbered main sections (1. .. 9.) as section cards
    const isTopHeading =
      Boolean(headingText) &&
      (/^#{1,2}\s+/.test(trimmed) || /^(?:\*\*)?\d+\.\s+/.test(trimmed)) &&
      headingText.length <= 70;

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

function splitDayBlocks(body: string): { label: string; content: string }[] {
  const lines = body.split("\n");
  const days: { label: string; lines: string[] }[] = [];
  const dayRegex = /^(?:#{2,4}\s*|\*\*)?(Day\s+\d+(?:\s*[:\-–—].*)?)(?:\*\*)?\s*$/i;

  for (const line of lines) {
    const match = line.trim().match(dayRegex);
    if (match) {
      const cleanLabel = match[1].replace(/\*\*/g, "").trim();
      days.push({ label: cleanLabel, lines: [] });
    } else if (days.length > 0) {
      days[days.length - 1].lines.push(line);
    }
  }

  if (days.length < 2) return [];
  return days.map((d) => ({
    label: d.label,
    content: d.lines.join("\n").trim(),
  }));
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
        <div key={key++} className="my-2 overflow-x-auto rounded-xl border border-slate-200/80">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-semibold text-slate-700">
              <tr>
                {headerCells.map((h, idx) => (
                  <th key={idx} className="border-b border-slate-200 px-3 py-2">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="align-top px-3 py-2 text-slate-600">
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
        <h5 key={key++} className="pt-2 text-xs font-semibold tracking-tight text-slate-900">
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
        <ul key={key++} className="space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500/70" />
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
        <ol key={key++} className="space-y-1.5 pl-1">
          {items.map((item, idx) => (
            <li key={idx} className="flex items-start gap-2 text-xs leading-relaxed text-slate-600">
              <span
                className="mt-0.5 shrink-0 text-[11px] font-semibold text-sky-700"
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
      <p key={key++} className="text-xs leading-relaxed text-slate-600 md:text-[13px]">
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
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-600">
        {raw}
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
      <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-relaxed whitespace-pre-wrap text-slate-600">
        {raw}
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      {hotels.map((item) => (
        <div
          key={`${item.index}-${item.title}`}
          className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs transition-colors hover:border-sky-200"
        >
          <div className="mb-1.5 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <span
                className="mt-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600"
                style={{ fontFamily: '"JetBrains Mono", monospace' }}
              >
                {item.index}
              </span>
              <h4 className="text-xs font-semibold text-slate-900 md:text-sm">{item.title}</h4>
            </div>
            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-medium text-sky-700 hover:border-sky-200 hover:bg-sky-50"
              >
                {item.domain || "Visit"}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
          </div>
          {item.snippet ? (
            <p className="pl-7 text-xs leading-relaxed text-slate-600">{item.snippet}</p>
          ) : null}
        </div>
      ))}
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
