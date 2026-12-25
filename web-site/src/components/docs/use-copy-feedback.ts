'use client';

import { useEffect, useState, useTransition } from 'react';

/** A refusal stays for longer: it says what is left to do, where a success only confirms. */
const RESET_MS = { copied: 2000, failed: 10_000 } as const;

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
 * Shows a text that could not be copied and selects all of it, so that the reader's own copy — a key
 * press, or a phone's menu — is the one step left. Opens the `<details>` it is in.
 */
export function selectText(id: string): void {
  const element = document.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (element === null) {
    return;
  }
  const details = element.closest('details');
  if (details !== null) {
    details.open = true;
  }
  element.focus();
  getSelection()?.selectAllChildren(element);
}

/** The same short-lived feedback for a plain text copy and a page fetched as Markdown. */
export function useCopyStatus(): readonly [CopyStatus, (status: CopyStatus) => void] {
  const [status, setStatus] = useState<CopyStatus>('idle');

  useEffect(() => {
    if (status === 'idle') {
      return;
    }
    const timer = setTimeout(() => {
      setStatus('idle');
    }, RESET_MS[status]);
    return () => {
      clearTimeout(timer);
    };
  }, [status]);

  return [status, setStatus];
}

/**
 * A clipboard write with a short-lived outcome. The clipboard may
 * be missing (an insecure context) or refuse (a permission policy); either is reported as `failed`
 * rather than let out of the transition, where React would hand it to the page's error boundary.
 */
export function useCopyFeedback(): CopyFeedback {
  const [status, setStatus] = useCopyStatus();
  const [, startTransition] = useTransition();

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
