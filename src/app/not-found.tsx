import Link from 'next/link';

export default function NotFound() {
  return (
    <main
      className="flex min-h-screen flex-col items-center justify-center px-6 text-center"
      style={{ background: 'var(--cream)', color: 'var(--text)' }}
    >
      <div className="mb-4 text-5xl" aria-hidden>
        🥄
      </div>
      <h1 className="t-display mb-2 text-[26px]">Yeh page nahi mila</h1>
      <p className="mb-8 max-w-xs text-[15px] leading-relaxed" style={{ color: 'var(--muted)' }}>
        Lagta hai yeh recipe ya page ab yahaan nahi hai. Chaliye, rasoi mein wapas chalte hain.
      </p>
      <Link href="/home" className="r-cta max-w-xs">
        Ghar wapas chalein
      </Link>
    </main>
  );
}
