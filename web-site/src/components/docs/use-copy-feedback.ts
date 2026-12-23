'use client';

import { useEffect, useState, useTransition } from 'react';

const RESET_MS = 2000;

export type CopyStatus = 'idle' | 'copied' | 'failed';

export interface CopyFeedback {
  readonly status: CopyStatus;
  /**
   * Starts the write; the status reports how it went and returns to idle on its own. `onDone` hears
   * the outcome too, once: whether the clipboard took the text.
   */
  readonly copy: (text: string, onDone?: (copied: boolean) => void) => void;
}

/**
 * A clipboard write with a short-lived outcome (Arkor's `use-copy-feedback.ts`). The clipboard may
 * be missing (an insecure context) or refuse (a permission policy); either is reported as `failed`
 * rather than let out of the transition, where React would hand it to the page's error boundary.
 */
export function useCopyFeedback(): CopyFeedback {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const [, startTransition] = useTransition();

  useEffect(() => {
    if (status === 'idle') {
      return;
    }
    const timer = setTimeout(() => {
      setStatus('idle');
    }, RESET_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [status]);

  function copy(text: string, onDone?: (copied: boolean) => void): void {
    startTransition(async () => {
      let copied = false;
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
        setStatus('copied');
      } catch {
        setStatus('failed');
      }
      onDone?.(copied);
    });
  }

  return { status, copy };
}
