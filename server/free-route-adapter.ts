// Automatic fallback across the ordered free route list (shared/free-routes.ts).
//
// A wrapper around the built-in free-route engine instances (local OpenCode, OpenRouter and Groq) handles every turn
// whose model is a free route. It tries the routes in order: on 429/rate limit/quota or a missing key it moves to the next route; on a
// temporary server error it retries the same route once after a short wait, then moves on. It never retries in a loop
// and never falls through to a paid provider. Events from the answering route are rewritten to the outer instance and
// turn id, and the first turn.started is the only one the conversation sees. One-shot generateText calls with a free
// route model use the same order.
import { newEventId } from "./contracts.ts";
import type {
  ProviderAdapter,
  ProviderInstance,
  RuntimeEvent,
  RuntimeEventListener,
  SendTurnInput,
  TextGenerationOptions,
  TurnStartResult,
} from "./contracts.ts";
import {
  FREE_ROUTES,
  type FreeRoute,
  type FreeRouteFailureKind,
  type FreeRouteId,
  freeRouteForInstance,
  isFreeRouteSelection,
} from "../shared/free-routes.ts";
import {
  classifyFreeRouteFailure,
  FreeRoutesUsedUpError,
  freeRouteAllUsedText,
  freeRouteSwitchText,
  type FreeRouteAttemptMeta,
} from "./free-routes.ts";

export interface FreeRouteRouterDeps {
  /** Free automatic mode is on. */
  enabled: () => boolean;
  /** The person has a key for this route. */
  hasKey: (route: FreeRoute) => boolean;
  /** The raw (undecorated by this wrapper) engine instance for a route. */
  routeInstance: (id: FreeRouteId) => ProviderInstance | undefined;
  /** First-use setup for a local-tool route (download and verify the pinned OpenCode release). */
  prepareRoute?: (route: FreeRoute) => Promise<void>;
  usage: {
    begin(route: FreeRoute): Promise<{ allowed: boolean; used: number }>;
    record(
      route: FreeRoute,
      outcome: "answered" | "failed",
      reason: FreeRouteFailureKind | undefined,
      switchedTo: FreeRoute | undefined,
      meta: FreeRouteAttemptMeta,
    ): Promise<void>;
  };
  /** Append a plain chat line (switch or all-used-up). */
  notice: (
    threadId: string | undefined,
    text: string,
    kind: "switch" | "all_used",
    meta: FreeRouteAttemptMeta,
  ) => void;
  meta: (threadId: string | undefined) => FreeRouteAttemptMeta;
  /** The person stopped this thread's request. */
  stopped: (threadId: string) => boolean;
  /** Short wait before the one server-error retry. Defaults to 500 ms. */
  retryDelayMs?: () => number;
  /** Test hook: wait without a real timer. */
  sleep?: (ms: number) => Promise<void>;
}

type ActiveMode = "passthrough" | "free";

interface ActiveTurn {
  owner: ProviderInstance;
  mode: ActiveMode;
  threadId: string;
  input: SendTurnInput;
  emit: (event: RuntimeEvent) => void;
  outerRaw: ProviderInstance;
  outerTurnId?: string;
  outerStarted: boolean;
  currentTurnId?: string;
  rawInstance?: ProviderInstance;
  rawAdapter?: ProviderAdapter;
  route?: FreeRoute;
  routeIndex: number;
  routeInput?: SendTurnInput;
  held: RuntimeEvent[];
  visible: boolean;
  finished: boolean;
  cancelled: boolean;
  completed: boolean;
  serverRetried: boolean;
  attemptRecorded: boolean;
  pending?: { from: FreeRoute; reason: FreeRouteFailureKind };
  notified: Set<string>;
  inFlight: boolean;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isVisibleEvent(event: RuntimeEvent): boolean {
  return (
    event.type.startsWith("item.") ||
    event.type.startsWith("content.") ||
    event.type.startsWith("request.") ||
    event.type.startsWith("cap.") ||
    event.type.startsWith("subagent.")
  );
}

function failureText(turn: ActiveTurn, completed: RuntimeEvent): string {
  const pieces: string[] = [];
  for (const held of turn.held) {
    if (held.type === "runtime.error") {
      const value = held as unknown as { message?: unknown; text?: unknown };
      if (typeof value.message === "string") pieces.push(value.message);
      if (typeof value.text === "string") pieces.push(value.text);
    }
  }
  if (
    completed.type === "turn.completed" &&
    typeof completed.stopReason === "string"
  )
    pieces.push(completed.stopReason);
  return pieces.join(" ");
}

/** Build the event with the outer wrapper's provider and the shown outer turn id. */
function mappedEvent(turn: ActiveTurn, event: RuntimeEvent): RuntimeEvent {
  const { providerInstanceId: _providerInstanceId, ...rest } = event;
  return {
    ...rest,
    provider: turn.outerRaw.driverKind,
    ...(turn.outerTurnId ? { turnId: turn.outerTurnId } : {}),
  } as RuntimeEvent;
}

function syntheticEvent(
  turn: ActiveTurn,
  fields: Record<string, unknown>,
): RuntimeEvent {
  return {
    eventId: newEventId(),
    provider: turn.outerRaw.driverKind,
    threadId: turn.threadId,
    ...(turn.outerTurnId ? { turnId: turn.outerTurnId } : {}),
    createdAt: new Date().toISOString(),
    ...fields,
  } as RuntimeEvent;
}

export interface FreeRouteRouter {
  wrap(instance: ProviderInstance): ProviderInstance;
}

export function createFreeRouteRouter(
  deps: FreeRouteRouterDeps,
): FreeRouteRouter {
  const active = new Map<string, ActiveTurn>();
  const tappedAdapters = new WeakSet<ProviderAdapter>();
  const retryDelay = () => Math.max(0, deps.retryDelayMs?.() ?? 500);
  const sleep = deps.sleep ?? defaultSleep;

  const tap = (raw: ProviderInstance) => {
    const adapter = raw.adapter;
    if (tappedAdapters.has(adapter)) return;
    tappedAdapters.add(adapter);
    adapter.onEvent((event) => {
      const turn = active.get(event.threadId);
      // Every raw adapter listener in this router looks up the shared active turn map; only the turn that currently
      // uses this exact raw adapter handles the event. This keeps two free route wrappers from publishing duplicates.
      if (!turn || turn.rawAdapter !== adapter || turn.finished) return;
      receive(turn, event);
    });
  };

  const clearActive = (turn: ActiveTurn) => {
    turn.finished = true;
    turn.inFlight = false;
    if (active.get(turn.threadId) === turn) active.delete(turn.threadId);
  };

  const recordAnswered = (turn: ActiveTurn, route: FreeRoute) => {
    if (turn.attemptRecorded) return;
    turn.attemptRecorded = true;
    void deps.usage
      .record(route, "answered", undefined, undefined, deps.meta(turn.threadId))
      .catch(() => {});
  };

  const recordFailed = (
    turn: ActiveTurn,
    route: FreeRoute,
    reason: FreeRouteFailureKind | undefined,
    next: FreeRoute | undefined,
  ) => {
    if (turn.attemptRecorded) return;
    turn.attemptRecorded = true;
    void deps.usage
      .record(route, "failed", reason, next, deps.meta(turn.threadId))
      .catch(() => {});
  };

  const notify = (
    turn: ActiveTurn,
    kind: "switch" | "all_used",
    text: string,
  ) => {
    const key = `${kind}:${text}`;
    if (turn.notified.has(key)) return;
    turn.notified.add(key);
    try {
      deps.notice(turn.threadId, text, kind, deps.meta(turn.threadId));
    } catch {
      // A notice never fails a turn; the plain error still reaches chat.
    }
  };

  const notifySwitch = (
    turn: ActiveTurn,
    from: FreeRoute,
    to: FreeRoute,
    reason: FreeRouteFailureKind,
  ) => {
    notify(turn, "switch", freeRouteSwitchText(from, to, reason));
  };

  const nextRouteAfter = (index: number): FreeRoute | undefined =>
    FREE_ROUTES[index + 1];

  const forwardHeld = (turn: ActiveTurn) => {
    const held = turn.held;
    turn.held = [];
    for (const event of held) turn.emit(mappedEvent(turn, event));
  };

  const finishTurn = (turn: ActiveTurn) => {
    turn.completed = true;
    clearActive(turn);
  };

  const finishAllUsed = async (turn: ActiveTurn): Promise<void> => {
    if (turn.finished) return;
    const text = freeRouteAllUsedText();
    notify(turn, "all_used", text);
    if (!turn.outerTurnId) {
      clearActive(turn);
      throw new FreeRoutesUsedUpError(text);
    }
    if (turn.completed) return;
    const error = syntheticEvent(turn, {
      type: "runtime.error",
      message: text,
      text,
      terminal: true,
    });
    turn.emit(error);
    turn.emit(
      syntheticEvent(turn, {
        type: "turn.completed",
        ok: false,
        stopReason: text,
        cost: null,
      }),
    );
    finishTurn(turn);
  };

  const isStopped = (turn: ActiveTurn) =>
    turn.cancelled || deps.stopped(turn.threadId);

  const releaseOnStop = (turn: ActiveTurn) => {
    if (turn.finished) return;
    if (turn.held.length) {
      forwardHeld(turn);
    } else {
      turn.emit(
        syntheticEvent(turn, {
          type: "turn.completed",
          ok: false,
          stopReason: "interrupted",
          cost: null,
        }),
      );
    }
    finishTurn(turn);
  };

  const launchAttempt = async (
    turn: ActiveTurn,
    route: FreeRoute,
    raw: ProviderInstance,
    index: number,
  ): Promise<void> => {
    turn.route = route;
    turn.routeIndex = index;
    turn.rawInstance = raw;
    turn.rawAdapter = raw.adapter;
    turn.currentTurnId = undefined;
    turn.held = [];
    turn.visible = false;
    turn.attemptRecorded = false;
    const routeInput: SendTurnInput = { ...turn.input, model: route.modelId };
    delete routeInput.effort;
    delete routeInput.variant;
    delete routeInput.resumeCursor;
    turn.routeInput = routeInput;
    tap(raw);
    tap(turn.outerRaw);
    turn.inFlight = true;
    const sent = await raw.adapter.sendTurn(routeInput);
    if (!turn.currentTurnId) turn.currentTurnId = sent.turnId;
    if (!turn.outerTurnId) turn.outerTurnId = sent.turnId;
    if (turn.currentTurnId === turn.outerTurnId && !turn.outerStarted) {
      turn.outerStarted = true;
      turn.emit(syntheticEvent(turn, { type: "turn.started" }));
    }
  };

  const tryRoutes = async (
    turn: ActiveTurn,
    startIndex: number,
    pending: { from: FreeRoute; reason: FreeRouteFailureKind } | undefined,
  ): Promise<void> => {
    for (let index = startIndex; index < FREE_ROUTES.length; index++) {
      const route = FREE_ROUTES[index]!;
      const raw = deps.routeInstance(route.id);
      if (!raw || !raw.adapter || raw.enabled === false) {
        pending ??= { from: route, reason: "no_key" };
        continue;
      }
      if (route.needsKey && !deps.hasKey(route)) {
        pending ??= { from: route, reason: "no_key" };
        continue;
      }
      let room = { allowed: true, used: 0 };
      try {
        room = await deps.usage.begin(route);
      } catch {
        // Usage bookkeeping never blocks a free route.
      }
      if (!room.allowed) {
        pending ??= { from: route, reason: "quota" };
        continue;
      }
      if (route.localTool && deps.prepareRoute) {
        try {
          await deps.prepareRoute(route);
        } catch (error) {
          if (isStopped(turn)) return releaseOnStop(turn);
          const reason = classifyFreeRouteFailure(errorMessage(error));
          recordFailed(turn, route, reason, nextRouteAfter(index));
          pending = { from: route, reason };
          if (turn.outerTurnId) {
            await tryRoutes(turn, index + 1, pending);
            return;
          }
          continue;
        }
      }
      if (pending && pending.from.id !== route.id)
        notifySwitch(turn, pending.from, route, pending.reason);
      pending = undefined;
      turn.serverRetried = false;
      try {
        await launchAttempt(turn, route, raw, index);
        return;
      } catch (error) {
        const message = errorMessage(error);
        const reason = classifyFreeRouteFailure(message);
        // A server error before the turn starts gets the same one retry with a short wait.
        if (reason === "server" && !turn.serverRetried && !turn.visible) {
          turn.serverRetried = true;
          await sleep(retryDelay());
          if (turn.finished) return;
          if (isStopped(turn)) return releaseOnStop(turn);
          try {
            turn.attemptRecorded = false;
            await launchAttempt(turn, route, raw, index);
            return;
          } catch (retryError) {
            if (isStopped(turn)) return releaseOnStop(turn);
            const retryReason = classifyFreeRouteFailure(
              errorMessage(retryError),
            );
            recordFailed(turn, route, retryReason, nextRouteAfter(index));
            pending = { from: route, reason: retryReason };
            if (turn.outerTurnId) {
              await tryRoutes(turn, index + 1, pending);
              return;
            }
            continue;
          }
        }
        recordFailed(turn, route, reason, nextRouteAfter(index));
        pending = { from: route, reason };
        if (turn.outerTurnId) {
          await tryRoutes(turn, index + 1, pending);
          return;
        }
      }
    }
    await finishAllUsed(turn);
  };

  const advance = async (
    turn: ActiveTurn,
    from: FreeRoute,
    index: number,
    reason: FreeRouteFailureKind,
  ) => {
    if (turn.finished || active.get(turn.threadId) !== turn) return;
    if (isStopped(turn)) return releaseOnStop(turn);
    turn.held = [];
    turn.inFlight = false;
    try {
      await tryRoutes(turn, index + 1, { from, reason });
    } catch (error) {
      if (turn.finished) return;
      // The turn already started, so finishAllUsed normally emits the plain error; this path is defensive.
      const text = errorMessage(error);
      turn.emit(
        syntheticEvent(turn, {
          type: "runtime.error",
          message: text,
          text,
          terminal: true,
        }),
      );
      turn.emit(
        syntheticEvent(turn, {
          type: "turn.completed",
          ok: false,
          stopReason: text,
          cost: null,
        }),
      );
      finishTurn(turn);
    }
  };

  const retrySameRoute = async (turn: ActiveTurn): Promise<void> => {
    await sleep(retryDelay());
    if (turn.finished || active.get(turn.threadId) !== turn) return;
    if (isStopped(turn)) return releaseOnStop(turn);
    const route = turn.route;
    const raw = turn.rawInstance;
    if (!route || !raw)
      return advance(
        turn,
        FREE_ROUTES[turn.routeIndex]!,
        turn.routeIndex,
        "server",
      );
    try {
      turn.attemptRecorded = false;
      await launchAttempt(turn, route, raw, turn.routeIndex);
    } catch (error) {
      if (turn.finished) return;
      const reason = classifyFreeRouteFailure(errorMessage(error));
      recordFailed(turn, route, reason, nextRouteAfter(turn.routeIndex));
      await advance(turn, route, turn.routeIndex, reason);
    }
  };

  const receive = (turn: ActiveTurn, event: RuntimeEvent): void => {
    if (turn.mode === "passthrough") {
      const clean = mappedEvent(turn, event);
      turn.emit(clean);
      if (event.type === "turn.completed") clearActive(turn);
      return;
    }
    if (turn.finished) return;
    // Stale events from an earlier raw turn in this free-route turn are dropped.
    if (
      turn.currentTurnId &&
      event.turnId &&
      event.turnId !== turn.currentTurnId
    )
      return;
    if (event.type === "turn.started") {
      if (!turn.currentTurnId) turn.currentTurnId = event.turnId;
      if (!turn.outerTurnId) turn.outerTurnId = event.turnId;
      if (!turn.outerStarted) {
        turn.outerStarted = true;
        turn.emit(mappedEvent(turn, event));
      }
      return;
    }
    if (!turn.currentTurnId && event.turnId) turn.currentTurnId = event.turnId;
    if (!turn.outerTurnId && event.turnId) turn.outerTurnId = event.turnId;
    if (event.type === "turn.completed") {
      turn.held.push(event);
      turn.inFlight = false;
      if (event.ok) {
        if (turn.route) recordAnswered(turn, turn.route);
        forwardHeld(turn);
        finishTurn(turn);
        return;
      }
      if (event.stopReason === "interrupted" || isStopped(turn)) {
        if (turn.route) recordFailed(turn, turn.route, undefined, undefined);
        forwardHeld(turn);
        finishTurn(turn);
        return;
      }
      const reason = classifyFreeRouteFailure(failureText(turn, event));
      const route = turn.route!;
      if (reason === "server" && !turn.serverRetried && !turn.visible) {
        turn.serverRetried = true;
        turn.held = [];
        setImmediate(() => {
          void retrySameRoute(turn);
        });
        return;
      }
      if (!turn.visible) {
        const next = nextRouteAfter(turn.routeIndex);
        recordFailed(turn, route, reason, next);
        setImmediate(() => {
          void advance(turn, route, turn.routeIndex, reason);
        });
        return;
      }
      // Text already reached the person: never run another route over it.
      recordFailed(turn, route, reason, undefined);
      forwardHeld(turn);
      finishTurn(turn);
      return;
    }
    if (event.type === "runtime.error") {
      if (!turn.visible) {
        turn.held.push(event);
        return;
      }
      turn.emit(mappedEvent(turn, event));
      return;
    }
    // Adapter-level retries are not allowed on a free route; the wrapper owns the single server retry.
    if (event.type === "turn.retrying") return;
    if (isVisibleEvent(event)) turn.visible = true;
    turn.emit(mappedEvent(turn, event));
  };

  const startFreeTurn = async (
    outerRaw: ProviderInstance,
    emit: (event: RuntimeEvent) => void,
    input: SendTurnInput,
  ): Promise<TurnStartResult> => {
    const turn: ActiveTurn = {
      owner: outerRaw,
      mode: "free",
      threadId: input.threadId,
      input,
      emit,
      outerRaw,
      outerStarted: false,
      routeIndex: 0,
      held: [],
      visible: false,
      finished: false,
      cancelled: false,
      completed: false,
      serverRetried: false,
      attemptRecorded: false,
      notified: new Set(),
      inFlight: false,
    };
    active.set(input.threadId, turn);
    try {
      await tryRoutes(turn, 0, undefined);
      if (!turn.outerTurnId) throw new FreeRoutesUsedUpError();
      return { turnId: turn.outerTurnId };
    } catch (error) {
      if (active.get(input.threadId) === turn) clearActive(turn);
      throw error;
    }
  };

  const startPassthrough = (
    outerRaw: ProviderInstance,
    emit: (event: RuntimeEvent) => void,
    input: SendTurnInput,
  ): Promise<TurnStartResult> => {
    const turn: ActiveTurn = {
      owner: outerRaw,
      mode: "passthrough",
      threadId: input.threadId,
      input,
      emit,
      outerRaw,
      outerStarted: false,
      routeIndex: 0,
      held: [],
      visible: false,
      finished: false,
      cancelled: false,
      completed: false,
      serverRetried: false,
      attemptRecorded: false,
      notified: new Set(),
      inFlight: true,
      rawInstance: outerRaw,
      rawAdapter: outerRaw.adapter,
    };
    active.set(input.threadId, turn);
    tap(outerRaw);
    return outerRaw.adapter.sendTurn(input).then(
      (sent) => {
        if (!turn.outerTurnId) turn.outerTurnId = sent.turnId;
        return sent;
      },
      (error: unknown) => {
        if (active.get(input.threadId) === turn) clearActive(turn);
        throw error;
      },
    );
  };

  const freeGenerateText = async (
    prompt: string,
    options: TextGenerationOptions,
  ): Promise<string> => {
    const pendingMeta = deps.meta(options.threadId);
    let pending: { from: FreeRoute; reason: FreeRouteFailureKind } | undefined;
    for (let index = 0; index < FREE_ROUTES.length; index++) {
      const route = FREE_ROUTES[index]!;
      const raw = deps.routeInstance(route.id);
      if (
        !raw?.generateText ||
        raw.enabled === false ||
        (route.needsKey && !deps.hasKey(route))
      ) {
        pending ??= { from: route, reason: "no_key" };
        continue;
      }
      let room = { allowed: true, used: 0 };
      try {
        room = await deps.usage.begin(route);
      } catch {
        // Usage bookkeeping never blocks a free route.
      }
      if (!room.allowed) {
        pending ??= { from: route, reason: "quota" };
        continue;
      }
      if (route.localTool && deps.prepareRoute) {
        try {
          await deps.prepareRoute(route);
        } catch (error) {
          if (options.signal?.aborted) throw error;
          const reason = classifyFreeRouteFailure(errorMessage(error));
          void deps.usage
            .record(
              route,
              "failed",
              reason,
              nextRouteAfter(index),
              deps.meta(options.threadId),
            )
            .catch(() => {});
          pending = { from: route, reason };
          continue;
        }
      }
      if (pending && pending.from.id !== route.id) {
        deps.notice(
          options.threadId,
          freeRouteSwitchText(pending.from, route, pending.reason),
          "switch",
          deps.meta(options.threadId),
        );
      }
      pending = undefined;
      const run = () =>
        raw.generateText!(prompt, { ...options, model: route.modelId });
      try {
        const text = await run();
        void deps.usage
          .record(
            route,
            "answered",
            undefined,
            undefined,
            deps.meta(options.threadId),
          )
          .catch(() => {});
        return text;
      } catch (error) {
        if (options.signal?.aborted) throw error;
        let reason = classifyFreeRouteFailure(errorMessage(error));
        if (reason === "server") {
          await sleep(retryDelay());
          try {
            const text = await run();
            void deps.usage
              .record(
                route,
                "answered",
                undefined,
                undefined,
                deps.meta(options.threadId),
              )
              .catch(() => {});
            return text;
          } catch (retryError) {
            if (options.signal?.aborted) throw retryError;
            reason = classifyFreeRouteFailure(errorMessage(retryError));
          }
        }
        void deps.usage
          .record(
            route,
            "failed",
            reason,
            nextRouteAfter(index),
            deps.meta(options.threadId),
          )
          .catch(() => {});
        pending = { from: route, reason };
      }
    }
    const text = freeRouteAllUsedText();
    deps.notice(options.threadId, text, "all_used", pendingMeta);
    throw new FreeRoutesUsedUpError(text);
  };

  return {
    wrap(rawInstance: ProviderInstance): ProviderInstance {
      const outerRaw = rawInstance;
      const listeners = new Set<RuntimeEventListener>();
      const emit = (event: RuntimeEvent) => {
        for (const listener of [...listeners]) listener(event);
      };
      tap(outerRaw);
      const adapter: ProviderAdapter = {
        provider: outerRaw.driverKind,
        capabilities: outerRaw.adapter.capabilities,
        sendTurn: (input) => {
          const free =
            deps.enabled() &&
            isFreeRouteSelection(
              outerRaw.instanceId,
              input.model ?? outerRaw.models.default,
            ) &&
            freeRouteForInstance(outerRaw.instanceId) !== undefined;
          return free
            ? startFreeTurn(outerRaw, emit, input)
            : startPassthrough(outerRaw, emit, input);
        },
        interruptTurn: async (threadId, turnId) => {
          const turn = active.get(threadId);
          if (!turn) return outerRaw.adapter.interruptTurn(threadId, turnId);
          if (turn.mode === "free") {
            turn.cancelled = true;
            if (turn.inFlight && turn.rawAdapter) {
              return turn.rawAdapter
                .interruptTurn(threadId, turn.currentTurnId ?? turnId)
                .catch(() => {});
            }
            releaseOnStop(turn);
            return;
          }
          return turn.rawAdapter!.interruptTurn(threadId, turnId);
        },
        respondToRequest: (threadId, requestId, decision) => {
          const raw = active.get(threadId)?.rawAdapter ?? outerRaw.adapter;
          return raw.respondToRequest(threadId, requestId, decision);
        },
        hasSession: (threadId) =>
          (active.get(threadId)?.rawAdapter ?? outerRaw.adapter).hasSession(
            threadId,
          ),
        stopAll: async () => {
          const raws = new Map<ProviderAdapter, ProviderInstance>();
          raws.set(outerRaw.adapter, outerRaw);
          for (const route of FREE_ROUTES) {
            const raw = deps.routeInstance(route.id);
            if (raw) raws.set(raw.adapter, raw);
          }
          await Promise.allSettled(
            [...raws.values()].map((raw) => raw.adapter.stopAll()),
          );
        },
        onEvent: (listener) => {
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
      const wrapped: ProviderInstance = {
        ...outerRaw,
        adapter,
        ...(outerRaw.generateText
          ? {
              generateText: (
                prompt: string,
                options?: TextGenerationOptions,
              ) => {
                if (
                  !options ||
                  !options.model ||
                  !deps.enabled() ||
                  !isFreeRouteSelection(outerRaw.instanceId, options.model)
                ) {
                  return outerRaw.generateText!(prompt, options);
                }
                return freeGenerateText(prompt, options);
              },
            }
          : {}),
        dispose: async () => {
          for (const [threadId, turn] of active)
            if (turn.owner === outerRaw) active.delete(threadId);
          await outerRaw.dispose();
        },
      };
      return wrapped;
    },
  };
}
