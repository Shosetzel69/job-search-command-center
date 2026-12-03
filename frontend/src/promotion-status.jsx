import React from 'react';
import {useText} from './ui-language-context.jsx';

const tone = status => status === 'FAIL'
  ? 'border-red-200 bg-red-50'
  : status === 'PASS'
    ? 'border-emerald-200 bg-emerald-50'
    : 'border-blue-200 bg-blue-50';

const symbol = state => state === 'PASS' ? '✓' : state === 'FAIL' ? '✕' : state === 'IN_PROGRESS' ? '●' : state === 'SKIPPED' || state === 'N/A' ? '–' : '□';

export function PromotionStatusPanel({ status }) {
  const t=useText();
  if (!status) return null;
  const active = status.status === 'IN_PROGRESS' || status.status === 'QUEUED';
  if (status.status === 'PASS') {
    return <div data-testid="promotion-status" className="flex justify-end">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
        <span aria-hidden="true">✓</span> {t('promotionPass')}
      </span>
    </div>;
  }
  return <section data-testid="promotion-status" className={`rounded-2xl border p-4 shadow-sm ${tone(status.status)}`}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t('promotionTitle')} {String(status.environment || '').toUpperCase()}</div>
        <div className="mt-1 font-display text-base font-bold text-slate-900">{active ? t('promotionActive') : status.status}</div>
      </div>
      <div className="text-xs text-slate-500">{status.candidate_sha ? `${t('promotionCandidate')} ${status.candidate_sha.slice(0,12)}` : ''}</div>
    </div>
    <details open={active || status.status === 'FAIL'} className="mt-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-700">{t('promotionChecklist')}</summary>
      <div className="mt-3 grid gap-1.5">
        {(status.steps || []).map(step => <div key={step.id} data-step={step.id} className="flex items-start gap-2 rounded-lg bg-white/70 px-3 py-2 text-sm">
          <span aria-hidden="true" className="w-4 font-bold">{symbol(step.state)}</span>
          <div className="min-w-0 flex-1">
            <div className="font-medium text-slate-800">{step.description}</div>
            <div className="text-xs text-slate-500">{step.component} · {step.state}</div>
            {step.error && <div className="mt-1 text-xs text-red-700">{step.error}</div>}
          </div>
        </div>)}
      </div>
    </details>
  </section>;
}
