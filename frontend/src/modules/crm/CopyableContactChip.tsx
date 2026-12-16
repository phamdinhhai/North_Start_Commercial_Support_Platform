import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * HubSpot / SlimCRM-inspired 1-click copyable contact pill (phone, Zalo, email, Facebook)
 * for rapid Vietnamese telesales dialing and lookup.
 */
export function CopyableContactChip({
  kind,
  value,
}: {
  readonly kind: string;
  readonly value: string;
}) {
  const [copied, setCopied] = useState(false);

  function copy() {
    if (!value || typeof navigator === 'undefined' || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }).catch(() => undefined);
  }

  return (
    <button
      type="button"
      title={`Sao chép ${kind}: ${value}`}
      onClick={copy}
      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:border-[#2457D6]/40 hover:bg-[#EEF4FF]"
    >
      <span className="text-muted-foreground">{kind}:</span>
      <span className="tabular-nums">{value}</span>
      {copied ? <Check className="size-3 text-[#15803D]" aria-hidden="true" /> : <Copy className="size-3 text-muted-foreground" aria-hidden="true" />}
    </button>
  );
}
