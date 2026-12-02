import { useEffect, useMemo, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Bell,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ScrollText,
  FolderOpen,
  Heart,
  Home,
  Mail,
  Megaphone,
  Menu,
  MessageCircle,
  Presentation,
  Search,
  Shield,
  Users,
  X,
} from "lucide-react";
import { deliverInvite, isGmailAddress } from "../inviteMail";
import { enablePush, pushInstallNeeded } from "../push";
import { nav } from "../data";
import { pages } from "../site";
import { useApp } from "../compositor/AppCompositor";
import CookieConsent from "./CookieConsent";
import { api } from "../api";
import Landing from "../pages/Landing";
import ClubSocials from "./ClubSocials";
import { Button, UploadToast } from "./ui";
import { dismissTrainingJob, watchTrainingJobs } from "../trainingJobs";
import MotionRoot from "../motion/MotionRoot";

function TrainingJobBar() {
  const [jobs, setJobs] = useState([]);
  useEffect(() => watchTrainingJobs(setJobs), []);
  if (!jobs.length) return null;
  return (
    <div className="training-job" role="status">
      {jobs.map((job) => (
        <article key={job.id} className={job.error ? "is-error" : ""}>
          <b>{job.title}</b>
          <span>{job.error || job.note}</span>
          {job.done && <button type="button" onClick={() => dismissTrainingJob(job.id)}>Затвори</button>}
        </article>
      ))}
    </div>
  );
}

const icons = {
  "/": Home,
  "/obuki": Presentation,
  "/resursi": FolderOpen,
  "/nastani": CalendarRange,
  "/forum": MessageCircle,
  "/clenovi": Users,
  "/oglasi": Megaphone,
  "/poraki": Mail,
  "/kalendar": CalendarDays,
  "/admin": Shield,
};

export default function Layout({ children }) {
  const { pathname } = useLocation();
  const { profile, signedIn, isAdmin, authReady, menuOpen, setMenuOpen, startEdit, unreadCount, documents, topics, catalog, setCookiesOpen, consent } = useApp();
  const [open, setOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [invited, setInvited] = useState(null);
  const [inviteError, setInviteError] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [contactSent, setContactSent] = useState(false);
  const initials = profile.name.split(" ").map((part) => part[0]).join("").slice(0, 2);
  const [query, setQuery] = useState("");
  const [pushState, setPushState] = useState(() => {
    if (pushInstallNeeded()) return "install";
    if (typeof Notification === "undefined") return "unsupported";
    return Notification.permission;
  });
  const [pushNote, setPushNote] = useState("");
  const navigate = useNavigate();
  const shareLink = typeof window === "undefined" ? "https://clubforteachers.vercel.app" : window.location.origin;

  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("mk");
    if (q.length < 2) return [];
    const hits = [
      ...(catalog.resources || []).map((item) => ({ title: item.title, to: `/resursi/${item.id}`, kind: "Ресурс" })),
      ...(catalog.trainings || []).map((item) => ({ title: item.title, to: `/obuki/${item.id}`, kind: "Обука" })),
      ...topics.map((item) => ({ title: item.title, to: `/forum/${item.id}`, kind: "Тема" })),
      ...(catalog.events || []).map((item) => ({ title: item.title, to: "/nastani", kind: "Настан" })),
      ...documents.map((item) => ({ title: item.title, to: "/dokumenti", kind: "Документ" })),
      ...(catalog.notices || []).map((item) => ({ title: item.title, to: "/oglasi", kind: "Оглас" })),
      ...pages.filter((item) => item.path !== "/").map((item) => ({ title: item.title, to: item.path, kind: "Страница" })),
    ];
    return hits.filter((item) => item.title.toLocaleLowerCase("mk").includes(q)).slice(0, 6);
  }, [query, topics, documents, catalog]);

  const quiet = ["/najava", "/odjava", "/privatnost", "/uslovi", "/kolacinja"];
  if (!authReady) {
    return <div className="grid min-h-screen place-items-center bg-background text-sm font-bold text-brand-deep">Се вчитува...</div>;
  }
  if (!signedIn && !quiet.includes(pathname)) return <Landing />;
  if (!signedIn) {
    return (
      <div className="min-h-screen bg-background">
        <header className="flex items-center gap-3 px-6 py-5">
          <Link to="/"><img src="/apple-touch-icon.png" alt="" className="h-11 w-11 rounded-md" /></Link>
          <Link to="/" className="text-sm font-black uppercase text-brand-deep">Клуб на наставници</Link>
        </header>
        <main className="mx-auto w-full max-w-3xl px-4 pb-16">{children}</main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background md:grid md:grid-cols-[252px_minmax(0,1fr)]">
      <MotionRoot />
      <a href="#sodrzina" className="skip-link">
        Прескокни до содржината
      </a>
      {open && (
        <button className="fixed inset-0 z-30 bg-foreground/30 md:hidden" aria-label="Затвори мени" onClick={() => setOpen(false)} />
      )}
      <aside
        className={`sidebar-pattern fixed inset-y-0 left-0 z-40 flex w-[min(252px,88vw)] flex-col overflow-hidden bg-sidebar px-4 py-6 text-sidebar-foreground transition-transform md:sticky md:top-0 md:h-screen md:w-[252px] ${
          open ? "translate-x-0" : "-translate-x-full md:translate-x-0"
        }`}
      >
        <div className="flex items-center justify-between px-2">
          <Link to="/" className="club-mark" aria-label="Клуб на наставници">
            <img src="/club-logo.png" alt="Клуб на наставници" />
          </Link>
          <Button variant="ghost" size="icon" className="text-sidebar-primary-foreground md:hidden" onClick={() => setOpen(false)}>
            <X />
            <span className="sr-only">Затвори</span>
          </Button>
        </div>
        <nav className="relative z-10 mt-7 min-h-0 flex-1 space-y-0.5 overflow-x-hidden overflow-y-auto">
          {[...nav, ...(isAdmin ? [{ label: "Админ", to: "/admin" }] : [])].map((item) => {
            const Icon = icons[item.to];
            const active = item.to === "/" ? pathname === "/" : pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                onClick={() => setOpen(false)}
                className={`group flex min-h-[2.625rem] items-center gap-2.5 rounded-md px-3 text-sm font-bold transition-all ${
                  active
                    ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-nav"
                    : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                }`}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span>{item.label}</span>
                {active && <span className="ml-auto h-2 w-2 rotate-45 bg-brand-yellow" />}
              </NavLink>
            );
          })}
        </nav>
        <div className="relative z-10 mt-auto space-y-2 px-1">
          <NavLink
            to="/dokumenti"
            onClick={() => setOpen(false)}
            className={`group flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-bold transition-all ${
              pathname.startsWith("/dokumenti")
                ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-nav"
                : "hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            }`}
          >
            <ScrollText className="h-5 w-5 shrink-0" />
            <span>Документи на клубот</span>
            {pathname.startsWith("/dokumenti") && <span className="ml-auto h-2 w-2 rotate-45 bg-brand-yellow" />}
          </NavLink>
          <button type="button" className="recommend-btn" onClick={() => setInviteOpen(true)}>
            <Heart className="h-4 w-4" />
            Препорачај го Клубот
          </button>
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm font-bold text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
            onClick={() => setContactOpen(true)}
          >
            <Mail className="h-5 w-5 shrink-0" />
            Контактирај нè
          </button>
          <ClubSocials compact />
          <a className="lead-mark" href="https://lead.org.mk/" target="_blank" rel="noreferrer">
            <img src="/lead-logo.png" alt="LEAD" />
          </a>
        </div>
      </aside>
      <div className="flex min-h-screen min-w-0 flex-col">
        <header className="sticky top-0 z-20 flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-background/95 px-4 py-3 backdrop-blur sm:h-[72px] sm:flex-nowrap sm:px-6 sm:py-0">
          <Button variant="ghost" size="icon" className="shrink-0 md:hidden" onClick={() => setOpen(true)}>
            <Menu />
            <span className="sr-only">Отвори мени</span>
          </Button>
          <div className="order-3 min-w-0 basis-full sm:order-none sm:flex sm:min-w-0 sm:flex-1 sm:basis-auto sm:justify-center">
          <label className="relative block w-full max-w-xl">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-primary" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && results[0]) {
                  navigate(results[0].to);
                  setQuery("");
                }
              }}
              className="h-11 w-full rounded-full border border-transparent bg-card pl-11 pr-4 text-sm shadow-sm outline-none ring-ring focus:ring-2"
              placeholder="Пребарај ресурси, обуки, теми..."
            />
            {results.length > 0 && (
              <div className="absolute left-0 right-0 top-13 z-30 overflow-hidden rounded-lg border bg-card shadow-panel">
                {results.map((item) => (
                  <Link
                    key={item.title}
                    to={item.to}
                    onClick={() => setQuery("")}
                    className="flex items-center justify-between gap-3 px-4 py-3 text-sm hover:bg-muted"
                  >
                    <span className="min-w-0 break-words font-semibold text-brand-deep">{item.title}</span>
                    <span className="tag">{item.kind}</span>
                  </Link>
                ))}
              </div>
            )}
          </label>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-4">
            <Link to="/oglasi" className="bell-trigger" aria-label="Огласна табла">
              <Bell className="h-5 w-5" />
              {unreadCount > 0 && (
                <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-brand-yellow text-[10px] font-bold text-brand-ink">
                  {unreadCount}
                </span>
              )}
            </Link>
            <div className="relative">
              {signedIn ? (
              <button
                className="profile-trigger"
                onClick={() => setMenuOpen(!menuOpen)}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
              >
                {profile.photo ? (
                  <img src={profile.photo} alt="" className="h-9 w-9 rounded-full object-cover" />
                ) : (
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-soft text-sm font-bold text-primary">
                    {initials}
                  </span>
                )}
                <span className="hidden max-w-40 truncate lg:inline">
                  {profile.name}
                  {isAdmin && <small className="ml-2 rounded bg-brand-pale px-1.5 py-0.5 text-[10px] font-black uppercase text-brand-deep">Раководител</small>}
                </span>
                <ChevronDown className={`h-4 w-4 ${menuOpen ? "rotate-180" : ""}`} />
              </button>
              ) : (
                <Link to="/najava" className="cta-link inline-flex h-9 items-center gap-2 rounded-md bg-primary px-3 text-sm font-bold text-primary-foreground">
                  Најави се
                  <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              {signedIn && menuOpen && (
                <div className="profile-menu" role="menu">
                  <p>{profile.name}</p>
                  <Link to="/profil" onClick={() => setMenuOpen(false)}>Мој профил</Link>
                  {isAdmin && <Link to="/admin" onClick={() => setMenuOpen(false)}>Админ панел</Link>}
                  <Link to="/profil" onClick={() => startEdit()}>Уреди профил</Link>
                  <Link to="/odjava" onClick={() => setMenuOpen(false)}>Одјава</Link>
                </div>
              )}
            </div>
          </div>
        </header>
        <main id="sodrzina" className="mx-auto w-full max-w-[1500px] flex-1 p-4 sm:p-6 lg:p-8">
          {consent && (pushState === "default" || pushState === "install" || pushState === "denied" || pushNote) && (
            <div className="push-banner">
              <p>
                {pushState === "install"
                  ? "На iPhone и iPad, Safari праќа известувања откако страницата ќе се додаде на почетниот екран: Сподели, па Додај на почетниот екран. Отвори ја од иконата и дозволи ги известувањата."
                  : pushState === "denied"
                    ? "Safari ги има одбиено известувањата. Вклучи ги во Safari, кај Поставки за веб-страници, Известувања."
                    : "Известувањата за огласната табла, календарот и форумот се вклучени. Овозможи ја опцијата известувања во прелистувачот за да ги добиваш известувањеата и кога не си на страницата."}
              </p>
              {pushNote && <p>{pushNote}</p>}
              {pushState === "default" && (
                <button
                  type="button"
                  onClick={() => {
                    setPushNote("");
                    enablePush()
                      .then((state) => {
                        if (state === "granted") setPushState("granted");
                        else if (state === "install") setPushState("install");
                        else if (state === "denied") setPushState("denied");
                        else setPushNote("Известувањата не се вклучија. Притисни го копчето уште еднаш.");
                      })
                      .catch(() => setPushNote("Известувањата не се вклучија. Притисни го копчето уште еднаш."));
                  }}
                >
                  Дозволи известувања
                </button>
              )}
            </div>
          )}
          {children}
        </main>
        <footer className="border-t px-4 py-6 sm:px-6 lg:px-8">
          <nav className="mx-auto flex max-w-[1500px] flex-wrap gap-x-4 gap-y-2 text-sm font-semibold" aria-label="Политики">
            <Link to="/privatnost" className="text-brand-deep hover:text-primary">Приватност</Link>
            <Link to="/uslovi" className="text-brand-deep hover:text-primary">Услови</Link>
            <Link to="/kolacinja" className="text-brand-deep hover:text-primary">Колачиња</Link>
            <button type="button" className="footer-link" onClick={() => setCookiesOpen(true)}>
              Поставки за колачиња
            </button>
          </nav>
          <p className="mx-auto mt-3 max-w-[1500px] text-xs text-muted-foreground">
            © {new Date().getFullYear()} Клуб на наставници. Темите, сметките и записите на раководителот се чуваат во базата на клубот.
          </p>
        </footer>
        <CookieConsent />
      </div>
      {inviteOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" onClick={() => { setInviteOpen(false); setInvited(null); setInviteError(""); }}>
          <div className="w-full max-w-md rounded-lg bg-card p-6 shadow-panel" onClick={(event) => event.stopPropagation()}>
            {invited?.opened ? (
              <>
                <h2 className="text-lg font-black text-brand-deep">Се отвори во Gmail</h2>
                <p className="mt-2 text-sm text-muted-foreground">Писмото за {invited.to} е пополнето во Google. Притисни Испрати таму. Тргнува од твојата Gmail адреса.</p>
                <Button className="mt-4" onClick={() => { setInviteOpen(false); setInvited(null); }}>Во ред</Button>
              </>
            ) : invited ? (
              <>
                <h2 className="text-lg font-black text-brand-deep">Отвори ја поканата</h2>
                <p className="mt-2 text-sm text-muted-foreground">Нема Gmail на оваа сметка. Избери каде да се отвори писмото за {invited.to}. Таму притисни Испрати.</p>
                <div className="mt-4 grid gap-2">
                  <Button type="button" onClick={() => window.open(invited.gmail, "_blank", "noopener,noreferrer")}>Отвори во Gmail</Button>
                  <Button type="button" variant="outline" onClick={() => window.open(invited.outlook, "_blank", "noopener,noreferrer")}>Отвори во Outlook</Button>
                </div>
                <Button className="mt-3" variant="outline" onClick={() => { setInviteOpen(false); setInvited(null); }}>Затвори</Button>
              </>
            ) : (
              <form
                className="space-y-3"
                onSubmit={async (event) => {
                  event.preventDefault();
                  setInviteError("");
                  setInviteBusy(true);
                  const mailTab = isGmailAddress(profile.email) ? window.open("about:blank", "_blank") : null;
                  try {
                    const data = await api.invite(inviteEmail);
                    const result = deliverInvite(data.invitation, mailTab);
                    setInvited({ ...result.links, opened: result.opened });
                    setInviteEmail("");
                  } catch (reason) {
                    if (mailTab && !mailTab.closed) mailTab.close();
                    setInviteError(reason.message);
                  } finally {
                    setInviteBusy(false);
                  }
                }}
              >
                <h2 className="flex items-center gap-2 text-lg font-black text-brand-deep"><Heart className="h-5 w-5 text-primary" /> Препорачај го Клубот</h2>
                <p className="text-sm text-muted-foreground">Познаваш наставник/наставничка на кој/која би му/ѝ бил корисен Клубот? Писмото се пополнува од твојата е-пошта, со покана и линк до Клубот.</p>
                <label className="block text-sm font-bold text-brand-deep">
                  Email адреса
                  <input required type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="kolega@uciliste.mk" className="mt-1.5 h-11 w-full rounded-md border bg-card px-3 text-sm font-medium" />
                </label>
                {inviteError && <p className="text-sm font-semibold text-brand-urgent">{inviteError}</p>}
                <Button type="submit" className="w-full" disabled={inviteBusy}>{inviteBusy ? "Се подготвува..." : "Испрати покана"}</Button>
                <div className="grid gap-2 sm:grid-cols-3">
                  <Button type="button" variant="outline" onClick={async () => { await navigator.clipboard.writeText(shareLink); setCopied(true); }}>
                    {copied ? "Копирано" : "Копирај линк"}
                  </Button>
                  <Button type="button" variant="outline" onClick={() => window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareLink)}`, "_blank", "noopener,noreferrer")}>Facebook</Button>
                  <Button type="button" variant="outline" onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(`Клуб на наставници ${shareLink}`)}`, "_blank", "noopener,noreferrer")}>WhatsApp</Button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
      {contactOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-foreground/40 p-4" onClick={() => { setContactOpen(false); setContactSent(false); }}>
          <div className="w-full max-w-md rounded-lg bg-card p-6 shadow-panel" onClick={(event) => event.stopPropagation()}>
            {contactSent ? (
              <>
                <h2 className="text-lg font-black text-brand-deep">Пораката е испратена</h2>
                <p className="mt-2 text-sm text-muted-foreground">Тимот на Клубот / LEAD ќе ви одговори наскоро.</p>
                <Button className="mt-4" onClick={() => { setContactOpen(false); setContactSent(false); }}>Во ред</Button>
              </>
            ) : (
              <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); setContactSent(true); }}>
                <h2 className="flex items-center gap-2 text-lg font-black text-brand-deep"><Mail className="h-5 w-5 text-primary" /> Контактирај нè</h2>
                <p className="text-sm text-muted-foreground">Прашање, предлог или потребна помош? Пишете му на тимот на Клубот на наставници / LEAD.</p>
                <label className="block text-sm font-bold text-brand-deep">
                  Име и презиме
                  <input required defaultValue={signedIn ? profile.name : ""} className="mt-1.5 h-11 w-full rounded-md border bg-card px-3 text-sm font-medium" />
                </label>
                <label className="block text-sm font-bold text-brand-deep">
                  Email
                  <input required type="email" placeholder="ime@uciliste.mk" className="mt-1.5 h-11 w-full rounded-md border bg-card px-3 text-sm font-medium" />
                </label>
                <label className="block text-sm font-bold text-brand-deep">
                  Порака
                  <textarea required rows={4} className="mt-1.5 w-full rounded-md border bg-card px-3 py-2 text-sm font-medium" />
                </label>
                <Button type="submit" className="w-full">Испрати</Button>
              </form>
            )}
          </div>
        </div>
      )}
      <TrainingJobBar />
      <UploadToast />
    </div>
  );
}
