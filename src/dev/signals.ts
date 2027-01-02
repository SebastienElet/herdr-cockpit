type TerminationSignal = "SIGINT" | "SIGTERM";

const SIGINT_EXIT_CODE = 130;
const SIGTERM_EXIT_CODE = 143;

const SIGNAL_EXIT_CODE: Readonly<Record<TerminationSignal, number>> = {
  SIGINT: SIGINT_EXIT_CODE,
  SIGTERM: SIGTERM_EXIT_CODE,
};

interface CancelSignal {
  readonly isAborted: () => boolean;
  readonly onAbort: (listener: () => void) => () => void;
}

interface CancelSource {
  readonly abort: () => void;
  readonly signal: CancelSignal;
}

interface SessionSignals {
  readonly detach: () => void;
  readonly escalateSignal: CancelSignal;
  readonly getSignal: () => TerminationSignal | null;
  readonly sessionSignal: CancelSignal;
  readonly setEscalateAction: (action: () => void) => void;
}

function createCancelSource(): CancelSource {
  let aborted = false;
  const listeners = new Set<() => void>();
  return {
    abort: (): void => {
      if (aborted) {
        return;
      }
      aborted = true;
      for (const listener of listeners) {
        listeners.delete(listener);
        listener();
      }
    },
    signal: {
      isAborted: (): boolean => aborted,
      onAbort: (listener: () => void): (() => void) => {
        if (aborted) {
          listener();
          return (): void => undefined;
        }
        listeners.add(listener);
        return (): void => {
          listeners.delete(listener);
        };
      },
    },
  };
}

async function raceWithAbort(
  task: Readonly<Promise<unknown>>,
  signal: CancelSignal,
): Promise<void> {
  if (signal.isAborted()) {
    return;
  }
  let unsubscribe: (() => void) | null = null;
  try {
    await Promise.race([
      task,
      new Promise<void>((resolve) => {
        unsubscribe = signal.onAbort(resolve);
      }),
    ]);
  } finally {
    if (unsubscribe !== null) {
      (unsubscribe as () => void)();
    }
  }
}

async function sleepOrAbort(ms: number, signal: CancelSignal): Promise<void> {
  if (signal.isAborted()) {
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await raceWithAbort(
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
      signal,
    );
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function installSessionSignalHandlers(): SessionSignals {
  const session = createCancelSource();
  const escalate = createCancelSource();
  let receivedSignal: TerminationSignal | null = null;
  let escalateAction: (() => void) | null = null;

  const handleSignal = (signal: TerminationSignal): void => {
    if (receivedSignal === null) {
      receivedSignal = signal;
      session.abort();
      return;
    }
    escalate.abort();
    escalateAction?.();
  };
  const onSigint = (): void => {
    handleSignal("SIGINT");
  };
  const onSigterm = (): void => {
    handleSignal("SIGTERM");
  };

  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  return {
    detach: (): void => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    },
    escalateSignal: escalate.signal,
    getSignal: (): TerminationSignal | null => receivedSignal,
    sessionSignal: session.signal,
    setEscalateAction: (action: () => void): void => {
      escalateAction = action;
    },
  };
}

export type { CancelSignal, SessionSignals, TerminationSignal };
export {
  SIGNAL_EXIT_CODE,
  installSessionSignalHandlers,
  raceWithAbort,
  sleepOrAbort,
};
