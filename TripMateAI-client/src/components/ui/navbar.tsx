import { useEffect, useState } from "react";
import { ArrowUpRight, Compass, Menu, X } from "lucide-react";
import { smoothScrollTo } from "@/lib/smooth-scroll";

const NAV_LINKS = [
  { label: "Home", href: "#home" },
  { label: "Planner", href: "#planner" },
  { label: "Destinations", href: "#destinations" },
  { label: "About", href: "#about" },
] as const;

export function Navbar() {
  const [heroBright, setHeroBright] = useState(false);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const lightSurface = heroBright || scrolledPastHero;

  useEffect(() => {
    const update = () => {
      const threshold = window.innerHeight * 0.72;
      setScrolledPastHero(window.scrollY >= threshold);
    };

    const onHeroSurface = (e: Event) => {
      const bright = Boolean((e as CustomEvent<{ bright?: boolean }>).detail?.bright);
      setHeroBright(bright);
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    window.addEventListener("tripmate:hero-surface", onHeroSurface);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("tripmate:hero-surface", onHeroSurface);
    };
  }, []);

  const scrollToSection = (href: string) => {
    setMenuOpen(false);
    const id = href.replace("#", "");
    if (id === "home") {
      smoothScrollTo(0);
      return;
    }
    const target = document.getElementById(id);
    if (target) {
      const targetY = target.getBoundingClientRect().top + window.scrollY - 64;
      smoothScrollTo(targetY);
    }
  };

  return (
    <header
      className={`fixed inset-x-0 top-0 z-40 bg-transparent transition-colors duration-500 ${lightSurface
          ? "text-[#1c2228]"
          : "text-white [text-shadow:0_1px_12px_rgb(16_24_34/0.35)]"
        }`}
      style={{ fontFamily: '"Hanken Grotesk", ui-sans-serif, system-ui, sans-serif' }}
    >
      <nav
        aria-label="Primary navigation"
        className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6 md:px-10"
      >
        <a
          href="#home"
          onClick={(e) => {
            e.preventDefault();
            scrollToSection("#home");
          }}
          className="inline-flex items-center gap-2.5 text-base font-medium tracking-tight"
        >
          <Compass className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          <span>
            TripMateAI
          </span>
        </a>

        <ul className="hidden items-center gap-8 md:flex">
          {NAV_LINKS.map((item) => (
            <li key={item.href}>
              <a
                href={item.href}
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection(item.href);
                }}
                className={`text-[11px] font-medium tracking-[0.17em] uppercase transition-opacity hover:opacity-100 ${lightSurface ? "text-[#1c2228]/75" : "text-white/80"
                  }`}
              >
                {item.label}
              </a>
            </li>
          ))}
        </ul>

        <div className="flex items-center gap-3">
          <a
            href="#planner"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection("#planner");
            }}
            className={`hidden items-center gap-1.5 rounded-full px-4 py-2 text-[11px] font-medium tracking-[0.14em] uppercase transition-colors md:inline-flex ${lightSurface
                ? "bg-[#1c2228] text-[#f5f6f5] hover:bg-[#1c2228]/85"
                : "bg-white/90 text-[#1c2228] hover:bg-white"
              }`}
          >
            Plan a Trip
            <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
          </a>

          <button
            type="button"
            className="inline-flex items-center justify-center rounded-md p-2 md:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            {menuOpen ? (
              <X className="h-5 w-5" strokeWidth={1.5} />
            ) : (
              <Menu className="h-5 w-5" strokeWidth={1.5} />
            )}
          </button>
        </div>
      </nav>

      {menuOpen ? (
        <div
          className={`border-t px-6 py-4 md:hidden ${lightSurface
              ? "border-[#1c2228]/10 bg-[#eef0f2]/95 text-[#1c2228]"
              : "border-white/15 bg-[#101822]/90 text-white backdrop-blur-md"
            }`}
        >
          <ul className="flex flex-col gap-3">
            {NAV_LINKS.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToSection(item.href);
                  }}
                  className="block py-1 text-xs font-medium tracking-[0.16em] uppercase"
                >
                  {item.label}
                </a>
              </li>
            ))}
            <li className="pt-2">
              <a
                href="#planner"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToSection("#planner");
                }}
                className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-[11px] font-medium tracking-[0.14em] uppercase ${lightSurface ? "bg-[#1c2228] text-[#f5f6f5]" : "bg-white text-[#1c2228]"
                  }`}
              >
                Plan a Trip
                <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              </a>
            </li>
          </ul>
        </div>
      ) : null}
    </header>
  );
}

export default Navbar;
