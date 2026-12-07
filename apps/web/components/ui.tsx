'use client';

import clsx from 'clsx';
import type { ReactNode } from 'react';

export function Button({
  children,
  variant = 'primary',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'quiet' | 'danger' }) {
  return (
    <button
      {...props}
      className={clsx(
        'inline-flex items-center justify-center gap-2 rounded px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        variant === 'primary' && 'bg-ink text-white hover:bg-harbour',
        variant === 'quiet' && 'border border-line bg-surface text-ink hover:border-harbour hover:text-harbour',
        variant === 'danger' && 'border border-oxide text-oxide hover:bg-oxide hover:text-white',
        props.className,
      )}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm text-muted">{label}</span>
      <input
        {...props}
        className="w-full rounded border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-muted/60 focus:border-harbour focus:outline-none"
      />
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

const TONES = {
  neutral: 'border-line text-muted',
  good: 'border-deepsea/40 text-deepsea',
  warn: 'border-oxide/40 text-oxide',
  stop: 'border-oxide bg-oxide text-white',
} as const;

export function Tag({ tone = 'neutral', children }: { tone?: keyof typeof TONES; children: ReactNode }) {
  return (
    <span className={clsx('inline-block rounded border px-1.5 py-0.5 text-xs', TONES[tone])}>{children}</span>
  );
}

export function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded border border-line bg-surface">
      <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

export function Empty({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div className="px-4 py-10 text-center">
      <p className="text-sm text-muted">{title}</p>
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function Loading({ label = 'Loading' }: { label?: string }) {
  return <p className="px-4 py-8 text-sm text-muted">{label}...</p>;
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <p className="rounded border border-oxide/40 bg-oxide/5 px-3 py-2 text-sm text-oxide" role="alert">
      {message}
    </p>
  );
}
