import { Link, useLocation } from "wouter";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import {
  Home, FolderOpen, Terminal, Code2, Globe2, Server, Monitor,
  Github, Send, Instagram, HeadphonesIcon, LogOut, Menu, X, Settings, CloudUpload, ShieldCheck, Activity, BookOpen,
} from "lucide-react";
import { useState } from "react";

const NAV_LINKS = [
  { href: "/", label: "Home", icon: Home },
  { href: "/files", label: "Files", icon: FolderOpen },
  { href: "/terminal", label: "Terminal", icon: Terminal },
  { href: "/dev", label: "Dev", icon: Code2 },
  { href: "/connections", label: "Connections", icon: Server },
  { href: "/windows-servers", label: "Windows Servers", icon: Monitor },
  { href: "/github-control", label: "GitHub Control", icon: Github },
  { href: "/deploy-script", label: "Deploy Script", icon: CloudUpload },
  { href: "/firewall", label: "Firewall", icon: ShieldCheck },
  { href: "/ports", label: "Ports", icon: Activity },
  { href: "/docs", label: "Docs", icon: BookOpen },
  { href: "/dns", label: "DNS", icon: Globe2 },
  { href: "/settings", label: "Settings", icon: Settings },
];

const SOCIAL_LINKS: { href: string; label: string; icon: typeof Github }[] = [
  { href: "https://github.com/lordeagle-tech", label: "GitHub", icon: Github },
  { href: "https://website.lordeagle.tech", label: "Website", icon: Globe2 },
  { href: "https://wa.me/254114879633", label: "WhatsApp", icon: Send },
  { href: "https://t.me/Eagle1591", label: "Telegram", icon: Send },
  { href: "https://instagram.com/eagle.254", label: "Instagram", icon: Instagram },
  { href: "mailto:company@lordeagle.co.ke", label: "Company Support", icon: HeadphonesIcon },
];

export function Navbar() {
  const { logout } = useAuth();
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  function isActive(href: string) {
    if (href === "/") return location === "/";
    return location.startsWith(href);
  }

  return (
    <>
      <nav
        className="fixed top-0 left-0 right-0 z-50 h-14 flex items-center px-4 gap-4"
        style={{
          background: "rgba(14,16,18,.9)",
          borderBottom: "1px solid rgba(231,187,125,.14)",
          backdropFilter: "blur(16px)",
        }}
      >
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2 flex-shrink-0 mr-2">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center font-black text-sm"
            style={{ background: "linear-gradient(135deg,#e6ad68,#f0c58f)", color: "#171512" }}
          >
            LE
          </div>
          <span className="font-black text-sm tracking-tight hidden sm:block">
            <span className="brand-gradient">CFDNS</span>{" "}
            <span className="text-foreground opacity-80">MANAGER</span>
          </span>
        </Link>

        {/* Desktop nav links */}
        <div
          className="hidden xl:flex items-center gap-1 flex-1 min-w-0 overflow-x-auto overflow-y-hidden"
          role="region"
          aria-label="Page navigation links; scroll horizontally if needed"
          tabIndex={0}
        >
          {NAV_LINKS.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              className={`dashboard-nav-link flex-shrink-0 whitespace-nowrap flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-all ${
                isActive(href)
                  ? "dashboard-nav-active"
                  : "text-muted-foreground"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </Link>
          ))}
        </div>

        {/* Spacer for mobile */}
        <div className="flex-1 xl:hidden" />

        {/* Social + Avatar + Logout */}
        <div className="hidden xl:flex items-center gap-1">
          {SOCIAL_LINKS.map(({ href, label, icon: Icon }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              title={label}
              className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/5 transition-all"
            >
              <Icon className="w-4 h-4" />
            </a>
          ))}
          <div className="w-px h-5 bg-border mx-1" />
          {/* User avatar */}
          <div
            className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-black select-none mr-1"
            style={{
              background: "linear-gradient(135deg,#e6ad68,#f0c58f)",
              color: "#171512",
            }}
            title="Built by Lord Eagle"
          >
            LE
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={logout}
            className="h-8 gap-1.5 text-muted-foreground hover:text-destructive text-xs"
          >
            <LogOut className="w-3.5 h-3.5" /> Logout
          </Button>
        </div>

        {/* Mobile menu toggle */}
        <button
          className="xl:hidden p-2 rounded-lg text-muted-foreground hover:text-foreground"
          onClick={() => setMobileOpen((o) => !o)}
          aria-label={mobileOpen ? "Close page navigation" : "Open page navigation"}
          aria-expanded={mobileOpen}
          aria-controls="page-navigation-drawer"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </nav>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          id="page-navigation-drawer"
          className="fixed inset-0 z-40 pt-14 flex flex-col"
          style={{ background: "rgba(14,16,18,.96)", backdropFilter: "blur(20px)" }}
          onClick={() => setMobileOpen(false)}
        >
          <div
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-1"
            onClick={(e) => e.stopPropagation()}
            style={{ WebkitOverflowScrolling: "touch" }}
          >
            {NAV_LINKS.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={() => setMobileOpen(false)}
                className={`dashboard-nav-link flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all ${
                  isActive(href)
                    ? "dashboard-nav-active"
                    : "text-muted-foreground"
                }`}
              >
                <Icon className="w-4 h-4" /> {label}
              </Link>
            ))}
            <div className="h-px bg-border my-3" />
            <div className="flex flex-wrap gap-2">
              {SOCIAL_LINKS.map(({ href, label, icon: Icon }) => (
                <a
                  key={href}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={label}
                  className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-muted-foreground border border-border hover:text-foreground transition-colors"
                >
                  <Icon className="w-4 h-4" /> {label}
                </a>
              ))}
            </div>
            <button
              onClick={logout}
              className="flex items-center gap-2 px-4 py-3 rounded-xl text-sm font-medium text-destructive hover:bg-destructive/10 transition-all w-full mt-2"
            >
              <LogOut className="w-4 h-4" /> Logout
            </button>
          </div>
        </div>
      )}

      {/* Spacer to offset fixed navbar */}
      <div className="h-14 flex-shrink-0" />
    </>
  );
}
