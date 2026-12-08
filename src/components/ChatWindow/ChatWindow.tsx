'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import UpgradeModal from '@/components/UpgradeModal/UpgradeModal';
import BackButton from '@/components/BackButton/BackButton';
import Icon, { type IconName } from '@/components/editorial/Icon';
import { haptic } from '@/lib/haptics';

interface Message {
  role: 'user' | 'assistant';
  content: string;
}

interface ChatWindowProps {
  /** 'popup' = bottom sheet over any page (default); 'inline' = the /chat screen. */
  variant?: 'popup' | 'inline';
  /** Popup only — inline is always open. */
  isOpen?: boolean;
  onClose?: () => void;
  recipeId?: string;
  recipeName?: string;
  subscriptionStatus?: 'free' | 'paid';
}

interface Prompt {
  icon: IconName;
  label: string;
  message: string;
}

const GENERAL_PROMPTS: Prompt[] = [
  { icon: 'pot', label: 'Aaj kya banayein?', message: 'Aaj ghar ke saaman se kya banayein? Kuch aasaan sa bataiye.' },
  { icon: 'thali', label: 'Poore din ka plan', message: 'Aaj ke nashte, dopahar aur raat ke khaane ka simple plan bana dijiye.' },
  { icon: 'refresh', label: 'Bacha hua khaana', message: 'Kal ke bache hue chawal aur dal se kya ban sakta hai?' },
  { icon: 'leaf', label: 'Halka dinner', message: 'Raat ke liye kuch halka aur jaldi banne wala bataiye.' },
];

function recipePrompts(recipeName: string): Prompt[] {
  return [
    { icon: 'leaf', label: 'Tel kam kaise karein?', message: `${recipeName} mein tel kam kaise karein?` },
    { icon: 'refresh', label: 'Kisi cheez ki jagah kya?', message: `${recipeName} mein koi cheez na ho toh uski jagah kya daal sakte hain?` },
    { icon: 'chili', label: 'Bachchon ke liye', message: `${recipeName} bachchon ke liye kam teekha kaise banayein?` },
  ];
}

const NETWORK_ERROR = 'Internet thoda kamzor lag raha hai. Dobara bhejiye 🙏';
const GENERIC_ERROR = 'Kuch gadbad ho gayi. Dobara try karein.';

// ─────────────────────────────────────
// Light reply formatting — **bold**, bullet and numbered lines.
// Builds plain React elements; never injects HTML.
// ─────────────────────────────────────

function renderInline(text: string, keyBase: string): ReactNode[] {
  return text.split(/(\*\*[^*\n]+\*\*)/g).map((part, i) =>
    part.length > 4 && part.startsWith('**') && part.endsWith('**') ? (
      <strong key={`${keyBase}-${i}`} style={{ fontWeight: 700 }}>
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    ),
  );
}

type Block =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[]; start: number }
  | { kind: 'h'; text: string };

function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const last = () => blocks[blocks.length - 1];
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    const heading = line.match(/^\s*#{1,4}\s+(.*)$/);
    if (!line.trim()) {
      blocks.push({ kind: 'p', lines: [] });
    } else if (heading) {
      blocks.push({ kind: 'h', text: heading[1] });
    } else if (bullet) {
      const b = last();
      if (b?.kind === 'ul') b.items.push(bullet[1]);
      else blocks.push({ kind: 'ul', items: [bullet[1]] });
    } else if (numbered) {
      const b = last();
      if (b?.kind === 'ol') b.items.push(numbered[2]);
      else blocks.push({ kind: 'ol', items: [numbered[2]], start: Number(numbered[1]) || 1 });
    } else {
      const b = last();
      if (b?.kind === 'p') b.lines.push(line);
      else blocks.push({ kind: 'p', lines: [line] });
    }
  }
  return blocks.filter((b) => b.kind !== 'p' || b.lines.length > 0);
}

function RichText({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {blocks.map((block, bi) => {
        const key = `b${bi}`;
        if (block.kind === 'h') {
          return (
            <p key={key} style={{ margin: 0, fontWeight: 700 }}>
              {renderInline(block.text, key)}
            </p>
          );
        }
        if (block.kind === 'ul' || block.kind === 'ol') {
          const items = block.items.map((item, ii) => (
            <li key={`${key}-${ii}`} style={{ paddingLeft: 2 }}>
              {renderInline(item, `${key}-${ii}`)}
            </li>
          ));
          const listStyle = { margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column' as const, gap: 4 };
          return block.kind === 'ul' ? (
            <ul key={key} style={{ ...listStyle, listStyleType: 'disc' }}>{items}</ul>
          ) : (
            <ol key={key} start={block.start} style={{ ...listStyle, listStyleType: 'decimal' }}>{items}</ol>
          );
        }
        return (
          <p key={key} style={{ margin: 0 }}>
            {block.lines.map((l, li) => (
              <span key={`${key}-${li}`}>
                {li > 0 && <br />}
                {renderInline(l, `${key}-${li}`)}
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────
// Keyboard-aware sizing (visualViewport)
// ─────────────────────────────────────

interface ViewportBox {
  height: number;
  top: number;
  /** Pixels of the layout viewport hidden under the on-screen keyboard. */
  keyboard: number;
}

function useVisualViewport(enabled: boolean): ViewportBox | null {
  const [box, setBox] = useState<ViewportBox | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const vv = window.visualViewport;
    const update = () => {
      if (!vv) {
        setBox({ height: window.innerHeight, top: 0, keyboard: 0 });
        return;
      }
      const hidden = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setBox({ height: vv.height, top: vv.offsetTop, keyboard: hidden > 120 ? hidden : 0 });
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [enabled]);
  return enabled ? box : null;
}

export default function ChatWindow({
  variant = 'popup',
  isOpen: isOpenProp = false,
  onClose,
  recipeId,
  recipeName,
  subscriptionStatus = 'free',
}: ChatWindowProps) {
  const inline = variant === 'inline';
  const isOpen = inline || isOpenProp;

  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  /** Real messages left today; null until the server tells us. */
  const [remaining, setRemaining] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const viewport = useVisualViewport(isOpen);
  const keyboardOpen = (viewport?.keyboard ?? 0) > 0;

  const outOfMessages = remaining !== null && remaining <= 0;
  const prompts = recipeName && recipeName !== 'general' ? recipePrompts(recipeName) : GENERAL_PROMPTS;

  // Load session + today's real remaining count when chat opens
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    fetch('/api/chat/session')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { exists?: boolean; session?: { recent_messages?: Message[] }; remaining?: number | null } | null) => {
        if (cancelled || !data) return;
        if (typeof data.remaining === 'number') setRemaining(data.remaining);
        const recent = data.session?.recent_messages;
        if (data.exists && recent && recent.length > 0) {
          setMessages((prev) => (prev.length > 0 ? prev : recent));
        }
      })
      .catch(() => {});
    let t: ReturnType<typeof setTimeout> | undefined;
    if (!inline) {
      // focus input after slide-up animation
      t = setTimeout(() => inputRef.current?.focus(), 350);
    }
    return () => {
      cancelled = true;
      if (t) clearTimeout(t);
    };
  }, [isOpen, inline]);

  // Popup: Escape closes
  useEffect(() => {
    if (inline || !isOpen || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inline, isOpen, onClose]);

  // Keep the newest message in view (scroll the list only, never the page)
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, loading, error, keyboardOpen]);

  const sendMessage = useCallback(
    async (override?: string) => {
      const text = (override ?? input).trim();
      if (!text || loading || outOfMessages) return;

      haptic('tap');
      setInput('');
      setError(null);
      setMessages((prev) => [...prev, { role: 'user', content: text }]);
      setLoading(true);

      const fail = (message: string) => {
        setError(message);
        // Remove the optimistic message and give her text back to resend.
        setMessages((prev) => prev.slice(0, -1));
        setInput(text);
      };

      try {
        const res = await fetch('/api/chat/message', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: text, recipeId, recipeName }),
        });

        const data: { reply?: string; remaining?: number; error?: string } = await res.json().catch(() => ({}));

        if (res.status === 429) {
          setRemaining(0);
          fail(data.error ?? 'Aaj ke sawaal poore ho gaye. Kal phir poochhiye 😊');
          return;
        }
        if (res.status === 401) {
          fail('Pehle login karein, phir Arti se poochhiye 🙏');
          return;
        }
        if (!res.ok || !data.reply) {
          fail(res.status >= 500 && data.error ? data.error : GENERIC_ERROR);
          return;
        }

        setMessages((prev) => [...prev, { role: 'assistant', content: data.reply as string }]);
        if (typeof data.remaining === 'number') setRemaining(data.remaining);
      } catch {
        fail(NETWORK_ERROR);
      } finally {
        setLoading(false);
      }
    },
    [input, loading, outOfMessages, recipeId, recipeName],
  );

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void sendMessage();
    }
  }

  const remainingPill =
    remaining !== null ? (
      <span
        className="r-pill"
        style={{
          height: 32,
          fontSize: 12,
          flexShrink: 0,
          color: remaining <= 1 ? 'var(--hero-dk)' : 'var(--green)',
          background: remaining <= 1 ? 'var(--hero-lt)' : 'var(--green-lt)',
        }}
        aria-live="polite"
      >
        {remaining > 0 ? `Aaj ${remaining} sawaal baaki` : 'Aaj ke sawaal poore'}
      </span>
    ) : null;

  const body = (
    <>
      {/* Header */}
      {inline ? (
        <div className="flex items-center gap-3 px-[14px] py-2.5" style={{ borderBottom: '1px solid var(--border)' }}>
          <BackButton fallback="/home" className="bg-[var(--hero-lt)] text-[var(--hero-dk)]" />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="t-overline" style={{ color: 'var(--hero-dk)' }}>Aapki rasoi ki saathi</div>
            <h1 className="t-display" style={{ fontSize: 20, margin: 0, color: 'var(--text)' }}>Chef Arti</h1>
          </div>
          {remainingPill}
        </div>
      ) : (
        <>
          <div className="flex justify-center pb-1 pt-2.5">
            <div className="h-1.5 w-11 rounded-full" style={{ background: 'var(--border)' }} />
          </div>
          <div className="flex items-center gap-3 px-[18px] pb-3 pt-1" style={{ borderBottom: '1px solid var(--border)' }}>
            <span style={{ width: 44, height: 44, borderRadius: '50%', background: 'var(--hero)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Icon name="chat" size={22} color="#fff" />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="t-display" style={{ fontSize: 18, color: 'var(--text)' }}>Chef Arti</div>
              <div className="t-caption truncate">
                {remaining !== null ? (remaining > 0 ? `Aaj ${remaining} sawaal baaki` : 'Aaj ke sawaal poore') : 'Hamesha aapke saath'}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="flex items-center justify-center rounded-xl"
              style={{ width: 48, height: 48, background: 'var(--hero-lt)' }}
              aria-label="Chat band karein"
            >
              <Icon name="close" size={18} color="var(--hero-dk)" />
            </button>
          </div>
        </>
      )}

      {/* Rate limit banner — warm benefit-focused upsell */}
      {remaining === 0 && subscriptionStatus === 'free' && !bannerDismissed && (
        <div
          className="m-2 rounded-[14px] px-4 py-[14px]"
          style={{
            background: 'linear-gradient(135deg, #FFF0E6, #FFF8F0)',
            border: '1.5px solid var(--saffron-lt)',
            boxShadow: '0 4px 16px rgba(180,80,20,0.12)',
          }}
        >
          <p className="text-[13px] font-medium" style={{ color: 'var(--terracotta)' }}>
            ✨ Chef Arti aur help kar sakti hai!
          </p>

          <div className="mt-2 flex flex-col gap-1.5">
            <p className="text-[13px]" style={{ color: 'var(--muted)' }}>💬 Roz 20 sawaal — kabhi limit nahi</p>
            <p className="text-[13px]" style={{ color: 'var(--muted)' }}>📷 Fridge scan 10 baar/din</p>
            <p className="text-[13px]" style={{ color: 'var(--muted)' }}>🍱 Bacha Hua mode bhi milega</p>
          </div>

          <p className="mt-2 text-[13px]">
            <span className="font-bold" style={{ color: 'var(--saffron-dk)' }}>Sirf ₹150/mahine </span>
            <span className="italic" style={{ color: 'var(--muted)' }}>= roz ek cup chai se bhi kam ☕</span>
          </p>

          <button
            type="button"
            onClick={() => setUpgradeOpen(true)}
            className="mt-3 flex w-full items-center justify-center rounded-[12px] text-[14px] font-semibold text-white"
            style={{
              height: 52,
              background: 'linear-gradient(160deg, var(--saffron), var(--saffron-dk))',
              boxShadow: '0 4px 16px rgba(180,80,20,0.25)',
            }}
          >
            Abhi upgrade karein →
          </button>

          <button
            type="button"
            onClick={() => setBannerDismissed(true)}
            className="mt-1 block w-full text-center text-[13px]"
            style={{ color: 'var(--muted)', minHeight: 48 }}
          >
            Kal free mein jaari rakhein
          </button>
        </div>
      )}

      {remaining === 1 && (
        <div className="m-2 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2">
          <p className="text-[13px] text-[#92600A]">1 sawaal aur bacha hai aaj ke liye 💬</p>
        </div>
      )}

      {/* Messages area */}
      <div ref={scrollRef} className="no-scrollbar flex flex-1 flex-col gap-2.5 overflow-y-auto px-[18px] py-3 pb-2" style={{ overscrollBehavior: 'contain' }} aria-live="polite">
        {messages.length === 0 && !loading ? (
          <div className="flex flex-col items-center gap-2.5" style={{ paddingTop: inline ? 18 : 20 }}>
            {inline ? (
              <>
                <div className="arti-orb" style={{ width: 84, height: 84, borderRadius: 26 }}>
                  <Icon name="chat" size={38} color="var(--hero-dk)" />
                </div>
                <h2 className="t-display text-center" style={{ fontSize: 24, lineHeight: 1.15, margin: '10px 0 0', color: 'var(--text)', maxWidth: 340 }}>
                  Rasoi ka koi bhi sawaal poochhiye
                </h2>
                <p className="text-center" style={{ fontSize: 14, color: 'var(--muted)', maxWidth: 330, lineHeight: 1.6, margin: 0 }}>
                  Ingredients, timing, kisi cheez ki jagah kya daalein, ya poore hafte ka plan — normal Hinglish mein.
                </p>
              </>
            ) : (
              <p style={{ fontSize: 14, color: 'var(--muted)', margin: 0 }}>Namaskar! Khaana pakane mein koi sawaal?</p>
            )}
            <div className="mt-2 flex w-full flex-col gap-2" role="list" aria-label="Aise poochh sakte hain">
              {prompts.map((prompt) => (
                <button
                  key={prompt.label}
                  type="button"
                  role="listitem"
                  disabled={outOfMessages}
                  onClick={() => void sendMessage(prompt.message)}
                  className="tap-spring flex w-full items-center gap-3 text-left disabled:opacity-50"
                  style={{ minHeight: 56, padding: '8px 12px', borderRadius: 18, border: '1px solid var(--border)', background: 'var(--card)' }}
                >
                  <span style={{ width: 40, height: 40, borderRadius: 13, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--hero-lt)' }}>
                    <Icon name={prompt.icon} size={20} color="var(--hero-dk)" />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', color: 'var(--text)', fontWeight: 600, fontSize: 14.5 }}>{prompt.label}</span>
                    <span className="t-caption block truncate">{prompt.message}</span>
                  </span>
                  <Icon name="send" size={17} color="var(--hero-dk)" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg, i) => (
            <div key={i} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div
                className="max-w-[86%] break-words"
                style={{
                  padding: '11px 14px',
                  fontSize: 14.5,
                  lineHeight: 1.55,
                  background: msg.role === 'user' ? 'var(--hero)' : 'var(--card)',
                  color: msg.role === 'user' ? '#fff' : 'var(--text)',
                  border: msg.role === 'user' ? 'none' : '1px solid var(--border)',
                  boxShadow: '0 1px 2px var(--shadow)',
                  borderRadius: msg.role === 'user' ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
                  whiteSpace: msg.role === 'user' ? 'pre-wrap' : undefined,
                }}
              >
                {msg.role === 'assistant' ? <RichText text={msg.content} /> : msg.content}
              </div>
            </div>
          ))
        )}

        {/* Typing indicator */}
        {loading && (
          <div className="flex justify-start" aria-label="Arti likh rahi hai">
            <div style={{ display: 'flex', gap: 5, padding: '12px 16px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: '18px 18px 18px 4px' }}>
              {[0, 1, 2].map((i) => (
                <span key={i} className="dot-b" style={{ width: 7, height: 7, borderRadius: '50%', background: 'var(--muted)', animationDelay: `${i * 0.18}s` }} />
              ))}
            </div>
          </div>
        )}

        {/* Error */}
        {error && !loading && (
          <div role="alert" className="flex flex-col items-center gap-1 text-center">
            <p className="m-0 text-[13px]" style={{ color: 'var(--hero-dk)' }}>{error}</p>
            {!outOfMessages && input.trim() && (
              <button
                type="button"
                onClick={() => void sendMessage()}
                className="tap-spring rounded-full px-4 text-[13px] font-semibold"
                style={{ minHeight: 48, color: 'var(--hero-dk)' }}
              >
                Dobara bhejein
              </button>
            )}
          </div>
        )}
      </div>

      {/* Input row */}
      <div
        className="flex items-center gap-2 px-[14px] pt-2.5"
        style={{
          borderTop: '1px solid var(--border)',
          background: 'var(--cream)',
          // Popup sits on the screen edge; inline sits above the bottom nav
          // (which handles the safe area) until the keyboard covers it.
          paddingBottom: !inline && !keyboardOpen ? 'calc(10px + env(safe-area-inset-bottom))' : 10,
        }}
      >
        <input
          ref={inputRef}
          type="text"
          enterKeyHint="send"
          aria-label="Arti se sawaal likhiye"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={outOfMessages ? 'Aaj ke sawaal poore ho gaye' : 'Arti se kuch poochhiye…'}
          disabled={outOfMessages}
          className="min-w-0 flex-1 outline-none disabled:opacity-50"
          style={{ minHeight: 50, padding: '0 16px', borderRadius: 16, border: '1px solid var(--border)', background: 'var(--card)', fontSize: 16, color: 'var(--text)' }}
        />
        <button
          type="button"
          onClick={() => void sendMessage()}
          disabled={!input.trim() || loading || outOfMessages}
          className="tap-spring flex flex-shrink-0 items-center justify-center disabled:opacity-40"
          style={{ width: 50, minHeight: 50, borderRadius: 16, background: 'var(--hero)' }}
          aria-label="Bhejein"
        >
          <Icon name="send" size={20} color="#fff" />
        </button>
      </div>
    </>
  );

  if (inline) {
    // Fixed between the top of the visual viewport and the bottom nav; when
    // the keyboard is up, it covers the nav and shrinks to the visible area.
    const height = viewport
      ? keyboardOpen
        ? `${viewport.height}px`
        : `calc(${viewport.height}px - var(--nav-height) - env(safe-area-inset-bottom))`
      : 'calc(100dvh - var(--nav-height) - env(safe-area-inset-bottom))';
    return (
      <>
        <section
          aria-label="Chef Arti se baat"
          className="flex flex-col"
          style={{
            position: 'fixed',
            left: 0,
            right: 0,
            marginInline: 'auto',
            maxWidth: 'var(--content-max)',
            top: viewport?.top ?? 0,
            height,
            zIndex: keyboardOpen ? 40 : 10,
            background: 'var(--cream)',
          }}
        >
          {body}
        </section>
        <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
      </>
    );
  }

  return (
    <>
      {/* Backdrop */}
      {isOpen && <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} aria-hidden="true" />}

      {/* Bottom sheet */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chef Arti se baat"
        aria-hidden={!isOpen}
        inert={!isOpen}
        className="fixed left-0 right-0 z-50 mx-auto flex flex-col transition-transform duration-300 ease-out"
        style={{
          bottom: keyboardOpen ? viewport?.keyboard ?? 0 : 0,
          maxWidth: 'var(--content-max)',
          maxHeight: viewport ? `min(72vh, ${Math.max(240, viewport.height - 24)}px)` : '72vh',
          borderRadius: '24px 24px 0 0',
          background: 'var(--cream)',
          boxShadow: '0 -8px 40px rgba(44,24,16,0.25)',
          transform: isOpen ? 'translateY(0)' : 'translateY(100%)',
        }}
      >
        {body}
      </div>

      <UpgradeModal isOpen={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
    </>
  );
}
