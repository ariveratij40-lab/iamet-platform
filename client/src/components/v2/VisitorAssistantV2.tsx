import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { Send, X, RotateCcw, Loader2 } from "lucide-react";
import { businessServices } from "@shared/iamet-profile";
import { trpc } from "@/lib/trpc";
import { useAttribution } from "@/hooks/useAttribution";
import {
  assistantWelcome,
  assistantSuggestions,
  visitorGuidance,
  type VisitorAction,
} from "@shared/visitor-assistant";

// Da formato limpio al texto del asistente: convierte **negritas** en negritas
// de verdad (sin mostrar los asteriscos) y acomoda las listas numeradas o con
// viñeta en renglones ordenados. Seguro: no inyecta HTML, solo arma elementos.
function negritas(linea: string, keyBase: number) {
  return linea.split(/(\*\*[^*]+\*\*)/g).filter(Boolean).map((parte, i) =>
    /^\*\*[^*]+\*\*$/.test(parte)
      ? <strong key={`${keyBase}-${i}`}>{parte.slice(2, -2)}</strong>
      : <span key={`${keyBase}-${i}`}>{parte}</span>
  );
}
function TextoAsistente({ texto }: { texto: string }) {
  const lineas = texto.split(/\n/).map(l => l.trim());
  return (
    <div className="space-y-1.5 break-words">
      {lineas.map((l, i) => {
        if (!l) return <div key={i} className="h-1" />;
        const lista = l.match(/^(\d+[.)]|[-•])\s+(.*)$/); // "1. ..." o "- ..."
        if (lista) {
          return (
            <div key={i} className="flex gap-2">
              <span className="shrink-0 text-blue-300">{/^\d/.test(lista[1]) ? lista[1] : "•"}</span>
              <span>{negritas(lista[2], i)}</span>
            </div>
          );
        }
        return <p key={i}>{negritas(l, i)}</p>;
      })}
    </div>
  );
}
const greetingKey = "iamet-assistant-greeted-v1";
let greetedThisSession = false;
function hasGreeted() {
  try {
    return greetedThisSession || sessionStorage.getItem(greetingKey) === "1";
  } catch {
    return greetedThisSession;
  }
}
function rememberGreeting() {
  greetedThisSession = true;
  try {
    sessionStorage.setItem(greetingKey, "1");
  } catch {
    /* Storage may be disabled. */
  }
}
function greetingFor(path: string) {
  if (path.includes("infraestructura") || path === "/marcas/panduit")
    return "¿Necesita cableado estructurado o certificación con Fluke? Puedo orientarle.";
  const service = businessServices.find(service => path === service.href);
  if (service)
    return `¿Busca ${service.name.toLowerCase()}? Conozca cómo podemos ayudarle.`;
  if (path === "/cotizacion")
    return "¿Necesita ayuda para elegir una solución? Puedo orientarle antes de solicitar su cotización.";
  return "Hola, soy el asistente virtual de IAMET. ¿Qué solución necesita su empresa?";
}
type Message = { role: "assistant" | "user"; content: string };
export default function VisitorAssistantV2() {
  const [path] = useLocation();
  const visible =
    /^\/$|^\/(nosotros|soluciones|marcas|blog|cotizacion|contacto)(\/|$)/.test(
      path
    );
  return visible ? <VisitorAssistantContent path={path} /> : null;
}
function VisitorAssistantContent({ path }: { path: string }) {
  const [open, setOpen] = useState(false);
  const [showGreeting, setShowGreeting] = useState(false);
  useEffect(() => {
    if (open || hasGreeted()) return;
    const timer = window.setTimeout(() => {
      if (hasGreeted()) return;
      rememberGreeting();
      setShowGreeting(true);
    }, 20000);
    return () => window.clearTimeout(timer);
  }, [open]);
  function dismissGreeting() {
    rememberGreeting();
    setShowGreeting(false);
  }
  function launch() {
    dismissGreeting();
    setOpen(true);
  }
  const [messages, setMessages] = useState<Message[]>([
    { role: "assistant", content: assistantWelcome },
  ]);
  const [actions, setActions] = useState<VisitorAction[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const conversation = useRef<{ id: string; token: string } | undefined>(
    undefined
  );
  const [recorded, setRecorded] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"ai" | "guide" | null>(null);
  const feed = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const request = trpc.visitorAssistant.chat.useMutation();
  const { mutateAsync: readLive } = trpc.visitorAssistant.live.useMutation();
  const [human, setHuman] = useState(false);
  const seen = useRef(0);
  const currentId = conversation.current?.id;
  useEffect(() => {
    const identity = conversation.current;
    if (!open || !identity) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const state = await readLive(identity!);
        if (!active || conversation.current?.id !== identity?.id) return;
        setHuman(state.human);
        const fresh = state.replies.filter(row => row.id > seen.current);
        if (fresh.length) {
          seen.current = fresh[fresh.length - 1].id;
          setMessages(previous => [...previous, ...fresh.map(row => ({ role: "assistant" as const, content: "Asesor IAMET: " + row.answer }))]);
        }
      } catch { /* Retry while the chat is open. */ }
      if (active) timer = setTimeout(refresh, 10000);
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [open, currentId, readLive]);
  useAttribution();
  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);
  useEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [messages, busy]);
  function close() {
    setOpen(false);
    launcher.current?.focus();
  }
  async function send(content: string) {
    content = content.trim();
    if (!content || busyRef.current || content.length > 2000) return;
    busyRef.current = true;
    setBusy(true);
    setText("");
    const next: Message[] = [...messages, { role: "user", content }];
    setMessages(next);
    try {
      const result = await request.mutateAsync({
        conversation: conversation.current,
        messages: next.slice(-8).map(message => ({ ...message, content: message.content.slice(0, 2000) })),
        contextPath: path,
      });
      if (result.reply) setMessages(previous => [...previous, { role: "assistant", content: result.reply }]);
      else setHuman(true);
      setActions(result.actions);
      setMode(result.mode);
      if (result.conversation) conversation.current = result.conversation;
      setRecorded(result.recorded);
    } catch {
      if (conversation.current) {
        setMessages(previous => previous.filter(message => message !== next[next.length - 1]));
        setText(content);
        setRecorded(false);
        return;
      }
      const result = visitorGuidance(content, path);
      setMessages([...next, { role: "assistant", content: result.reply }]);
      setActions(result.actions);
      setMode("guide");
      setRecorded(false);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  return (
    <div
      className="fixed bottom-5 right-4 z-[70] text-white sm:right-6"
      onKeyDown={e => {
        if (e.key === "Escape") close();
      }}
    >
      {!open && showGreeting && (
        <aside
          aria-label="Invitación del asistente IAMET"
          className="relative mb-3 w-[min(310px,calc(100vw-32px))] rounded-2xl border border-blue-300/25 bg-[#10283d] p-4 pr-10 shadow-xl"
        >
          <p role="status" className="text-sm leading-6">
            {greetingFor(path)}
          </p>
          <button
            onClick={launch}
            className="mt-2 text-sm font-semibold text-blue-200 underline underline-offset-4"
          >
            Conversar con IAMET →
          </button>
          <button
            aria-label="Descartar saludo del asistente"
            onClick={dismissGreeting}
            className="absolute right-2 top-2 rounded p-1 hover:bg-white/10"
          >
            <X size={18} />
          </button>
        </aside>
      )}
      {open && (
        <section
          role="dialog"
          aria-label="Asistente virtual IAMET"
          aria-modal="false"
          className="mb-3 flex h-[min(620px,calc(100dvh-115px))] w-[min(390px,calc(100vw-32px))] flex-col overflow-hidden rounded-2xl border border-blue-300/25 bg-[#0b1c2c] shadow-[0_20px_80px_rgba(0,0,0,.5)]"
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-300/15 bg-[#10283d] p-4">
            <div className="flex items-center gap-3">
              <img
                src="/brand/iamet-symbol-official.svg"
                alt=""
                aria-hidden="true"
                className="h-9 w-9 shrink-0 object-contain"
              />
              <div>
              <p className="font-bold">Asistente virtual IAMET</p>
              <p className="mt-1 text-xs text-blue-200">
                {human ? "Atención personal · asesor IAMET" : mode === "guide"
                  ? "Modo guía · servicios de IAMET"
                  : mode === "ai"
                    ? "Orientación con inteligencia artificial"
                    : "Conozca nuestras soluciones"}
              </p>
              </div>
            </div>
            <div className="flex gap-1">
              <button
                disabled={busy}
                aria-label="Nueva conversación"
                onClick={() => {
                  conversation.current = undefined;
                  seen.current = 0;
                  setHuman(false);
                  setRecorded(null);
                  setMessages([
                    { role: "assistant", content: assistantWelcome },
                  ]);
                  setActions([]);
                  setMode(null);
                  setText("");
                  field.current?.focus();
                }}
                className="rounded p-2 hover:bg-white/10 disabled:opacity-40"
              >
                <RotateCcw size={16} />
              </button>
              <button
                aria-label="Cerrar asistente"
                onClick={close}
                className="rounded p-2 hover:bg-white/10"
              >
                <X size={19} />
              </button>
            </div>
          </header>
          <div
            ref={feed}
            role="log"
            aria-label="Conversación con IAMET"
            aria-live="polite"
            aria-relevant="additions"
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4"
          >
            {messages.map((m, i) => (
              <div
                key={i}
                className={`rounded-xl p-3 text-sm leading-6 ${m.role === "user" ? "ml-7 bg-blue-600" : "mr-3 border border-blue-300/10 bg-[#10283d]"}`}
              >
                <span className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-100/70">
                  {m.role === "user" ? "Usted" : "IAMET"}
                </span>
                {m.role === "user"
                  ? <p className="whitespace-pre-wrap break-words">{m.content}</p>
                  : <TextoAsistente texto={m.content} />}
              </div>
            ))}
            {busy && (
              <p
                role="status"
                className="flex items-center gap-2 text-xs text-blue-200"
              >
                <Loader2 className="animate-spin" size={14} />
                Preparando respuesta…
              </p>
            )}
            {!busy && actions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {actions.map(action => (
                  <Link
                    href={
                      action.href.startsWith("/cotizacion")
                        ? `${action.href}${action.href.includes("?") ? "&" : "?"}origen=asistente`
                        : action.href
                    }
                    key={action.href}
                    onClick={close}
                    className="rounded-full border border-blue-300/30 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-600"
                  >
                    {action.label} →
                  </Link>
                ))}
              </div>
            )}
            {messages.length === 1 && (
              <div className="space-y-2">
                {assistantSuggestions.map(q => (
                  <button
                    disabled={busy}
                    key={q}
                    onClick={() => send(q)}
                    className="block w-full rounded-xl border border-blue-300/20 px-3 py-2 text-left text-xs leading-5 text-blue-200 hover:bg-blue-600/30"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
          <p className="px-4 py-2 text-[11px] leading-4 text-slate-300">
            {recorded === false
              ? (conversation.current ? "No se pudo confirmar el envío. Revise su mensaje antes de reintentar. " : "Esta respuesta no se guardó en el CRM. ")
              : "Las conversaciones se registran para seguimiento y mejora del servicio. "}
            No comparta contraseñas ni datos sensibles.
          </p>
          <form
            className="flex shrink-0 gap-2 border-t border-blue-300/15 p-3"
            onSubmit={e => {
              e.preventDefault();
              send(text);
            }}
          >
            <label htmlFor="iamet-visitor-message" className="sr-only">
              Su consulta para IAMET
            </label>
            <input
              ref={field}
              id="iamet-visitor-message"
              value={text}
              onChange={e => setText(e.target.value)}
              maxLength={2000}
              placeholder="¿En qué podemos ayudarle?"
              className="min-w-0 flex-1 rounded-xl border border-blue-300/25 bg-[#061524] px-3 py-3 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              disabled={busy || !text.trim()}
              aria-label="Enviar consulta al asistente"
              className="rounded-xl bg-blue-600 px-3 disabled:opacity-40"
            >
              <Send size={18} />
            </button>
          </form>
        </section>
      )}
      <div className="flex justify-end">
        <button
          ref={launcher}
          aria-label={open ? "Cerrar asistente IAMET" : "Abrir asistente IAMET"}
          aria-expanded={open}
          onClick={() => (open ? close() : launch())}
          className="flex h-12 items-center gap-2 rounded-full border border-blue-300/20 bg-blue-600 px-4 text-sm font-semibold shadow-xl transition hover:bg-blue-500"
        >
          <span className="relative flex h-8 w-8 items-center justify-center">
            <span
              aria-hidden="true"
              className="absolute inset-0 rounded-full bg-blue-200/20 motion-safe:animate-pulse"
            />
            <img
              src="/brand/iamet-symbol-official.svg"
              alt=""
              aria-hidden="true"
              className="relative h-8 w-8 rounded-full bg-[#07111F] p-1 object-contain"
            />
          </span>
          <span>{open ? "Cerrar" : "¿Le orientamos?"}</span>
        </button>
      </div>
    </div>
  );
}
