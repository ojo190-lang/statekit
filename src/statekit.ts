export type State = string;
export type Event = string;
export type EventPayloads = Readonly<Record<Event, unknown>>;

export const UNKNOWN = "unknown" as const;
export const SNAPSHOT_SCHEMA_VERSION = 1 as const;
export const DEFAULT_MACHINE_VERSION = "1" as const;

export type StatekitErrorCode =
  | "adapter.load"
  | "adapter.save"
  | "adapter.migrate"
  | "snapshot.restore"
  | "snapshot.validate"
  | "concurrency"
  | "effect.execution";

export class StatekitError extends Error {
  readonly code: StatekitErrorCode;
  readonly operation: string;

  constructor(
    code: StatekitErrorCode,
    operation: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "StatekitError";
    this.code = code;
    this.operation = operation;
  }
}

export const Decisions = {
  Applied: "applied",
  Denied: "denied",
  Unclear: "unclear",
} as const;

export type Decision = (typeof Decisions)[keyof typeof Decisions];

export type Effect = {
  id: string;
  type: string;
  payload: unknown;
};

export type EffectHandler = (effect: Effect) => void | Promise<void>;

export type Transition<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
  E extends keyof P & Event = keyof P & Event,
> = {
  from: S;
  on: E;
  to: S;
  guard?: (context: Readonly<C>, payload: P[E]) => boolean;
  action?: (context: C, payload: P[E]) => C;
  effects?: (context: Readonly<C>, payload: P[E]) => readonly Omit<Effect, "id">[];
  reason?: string;
};

export type Transitions<
  C,
  S extends State,
  P extends EventPayloads,
> = {
  [E in keyof P & Event]: Transition<C, S, P, E>;
}[keyof P & Event];

export type Definition<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> = {
  context: C;
  machineVersion?: string;
  validateContext?: (context: unknown) => context is C;
  transitions: readonly Transitions<C, S, P>[];
} & (State extends keyof P ? { initial?: S } : { initial: S });

export type Result<
  S extends State = State,
  E extends Event = Event,
> = {
  from: S;
  event: E;
  to: S;
  decision: Decision;
  reason?: string;
  effects: readonly Effect[];
};

export type Snapshot<
  C,
  S extends State = State,
  E extends Event = Event,
> = {
  schemaVersion: number;
  machineVersion: string;
  revision: number;
  state: S;
  context: C;
  history: readonly Result<S, E>[];
  outbox: readonly Effect[];
  completedEffects: readonly string[];
};

type PayloadArguments<P> = undefined extends P
  ? [payload?: P]
  : [payload: P];

export class Machine<
  C,
  S extends State = State,
  P extends EventPayloads = EventPayloads,
> {
  readonly #transitions: readonly Transitions<C, S, P>[];
  readonly #machineVersion: string;
  #state: S;
  #context: C;
  #history: Result<S, keyof P & Event>[] = [];
  #outbox: Effect[] = [];
  #completedEffects: string[] = [];
  #revision = 0;
  #sending = false;

  constructor(definition: Definition<C, S, P>) {
    this.#machineVersion = definition.machineVersion ?? DEFAULT_MACHINE_VERSION;
    this.#state = definition.initial ?? (UNKNOWN as S);
    this.#context = structuredClone(definition.context);
    this.#transitions = [...definition.transitions];
    this.#validateDefinition();
  }

  static restore<
    C,
    S extends State,
    P extends EventPayloads,
  >(
    definition: Definition<C, S, P>,
    snapshot: unknown,
  ): Machine<C, S, P> {
    const expectedMachineVersion =
      definition.machineVersion ?? DEFAULT_MACHINE_VERSION;
    if (!isObject(snapshot)) {
      throw new Error("Snapshot must be an object");
    }
    if (snapshot.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
      throw new Error(
        `Unsupported snapshot schema version "${String(snapshot.schemaVersion)}"`,
      );
    }
    if (snapshot.machineVersion !== expectedMachineVersion) {
      throw new Error(
        `Snapshot machine version "${String(snapshot.machineVersion)}" is incompatible`,
      );
    }
    if (
      definition.validateContext &&
      !definition.validateContext(snapshot.context)
    ) {
      throw new Error("Snapshot context is invalid");
    }
    if (
      !Array.isArray(snapshot.history) ||
      !snapshot.history.every(isValidResult) ||
      !Array.isArray(snapshot.outbox) ||
      !snapshot.outbox.every(isValidEffect) ||
      !Array.isArray(snapshot.completedEffects) ||
      !snapshot.completedEffects.every((id) => typeof id === "string") ||
      !Number.isSafeInteger(snapshot.revision) ||
      (snapshot.revision as number) < 0
    ) {
      throw new Error("Snapshot contains invalid machine data");
    }

    const validated = snapshot as Snapshot<C, S, keyof P & Event>;
    const machine = new Machine(definition);
    const knownStates = new Set<S>([
      definition.initial ?? (UNKNOWN as S),
      ...definition.transitions.flatMap((transition) => [
        transition.from,
        transition.to,
      ]),
    ]);

    if (!knownStates.has(validated.state)) {
      throw new Error(`Snapshot contains unknown state "${validated.state}"`);
    }
    machine.#state = validated.state;
    machine.#context = structuredClone(validated.context);
    machine.#history = structuredClone(validated.history) as Result<
      S,
      keyof P & Event
    >[];
    machine.#outbox = [...structuredClone(validated.outbox)];
    machine.#completedEffects = [
      ...structuredClone(validated.completedEffects),
    ];
    machine.#revision = validated.revision;
    return machine;
  }

  send<E extends keyof P & Event>(
    event: E,
    ...args: PayloadArguments<P[E]>
  ): Result<S, E> {
    if (this.#sending) {
      throw new Error("Re-entrant machine.send is not allowed");
    }

    this.#sending = true;
    try {
      const result = this.#send(event, args[0] as P[E]);
      this.#revision += 1;
      return result;
    } finally {
      this.#sending = false;
    }
  }

  snapshot(): Snapshot<C, S, keyof P & Event> {
    return {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      machineVersion: this.#machineVersion,
      revision: this.#revision,
      state: this.#state,
      context: structuredClone(this.#context),
      history: structuredClone(this.#history),
      outbox: structuredClone(this.#outbox),
      completedEffects: structuredClone(this.#completedEffects),
    };
  }

  async executeEffects(handler: EffectHandler): Promise<void> {
    if (this.#sending) {
      throw new Error("Cannot execute effects while machine.send is active");
    }

    this.#sending = true;
    try {
      for (const effect of this.#outbox) {
        if (this.#completedEffects.includes(effect.id)) {
          continue;
        }
        await handler(structuredClone(effect));
        this.#completedEffects.push(effect.id);
      }
    } finally {
      this.#sending = false;
    }
  }

  #send<E extends keyof P & Event>(
    event: E,
    payload: P[E],
  ): Result<S, E> {
    const from = this.#state;
    const candidates = this.#transitions.filter(
      (candidate) => candidate.from === from && candidate.on === event,
    );

    if (candidates.length === 0) {
      const result: Result<S, E> = {
        from,
        event,
        to: from,
        decision: from === UNKNOWN ? Decisions.Unclear : Decisions.Denied,
        reason: "no transition for state and event",
        effects: [],
      };
      this.#history.push(result);
      return result;
    }

    let transition: Transitions<C, S, P> | undefined;
    let denialReason: string | undefined;
    for (const candidate of candidates) {
      let guardPassed = true;
      if (candidate.guard) {
        try {
          guardPassed = candidate.guard(
            structuredClone(this.#context),
            structuredClone(payload),
          );
        } catch (error) {
          const result: Result<S, E> = {
            from,
            event,
            to: from,
            decision: Decisions.Denied,
            reason:
              error instanceof Error
                ? `transition guard failed: ${error.message}`
                : "transition guard failed",
          effects: [],
          };
          this.#history.push(result);
          return result;
        }
      }

      if (guardPassed) {
        transition = candidate;
        break;
      }
      denialReason = candidate.reason;
    }

    if (!transition) {
      const result: Result<S, E> = {
        from,
        event,
        to: from,
        decision: Decisions.Denied,
        effects: [],
        ...(denialReason ? { reason: denialReason } : {}),
      };
      this.#history.push(result);
      return result;
    }

    let nextContext = structuredClone(this.#context);
    if (transition.action) {
      try {
        nextContext = structuredClone(
          transition.action(nextContext, structuredClone(payload)),
        );
      } catch (error) {
        const result: Result<S, E> = {
          from,
          event,
          to: from,
          decision: Decisions.Denied,
          reason:
            error instanceof Error
              ? `transition action failed: ${error.message}`
              : "transition action failed",
          effects: [],
        };
        this.#history.push(result);
        return result;
      }
    }

    this.#state = transition.to;
    this.#context = nextContext;
    const effects = transition.effects
      ? transition.effects(
          structuredClone(nextContext),
          structuredClone(payload),
        ).map((effect, index) => ({
          ...structuredClone(effect),
          id: `${String(event)}:${this.#history.length + 1}:${index}`,
        }))
      : [];
    this.#outbox.push(...effects);
    const result: Result<S, E> = {
      from,
      event,
      to: transition.to,
      decision: Decisions.Applied,
      effects,
      ...(transition.reason ? { reason: transition.reason } : {}),
    };
    this.#history.push(result);
    return result;
  }

  #validateDefinition(): void {
    for (const transition of this.#transitions) {
      if (!transition.from || !transition.on || !transition.to) {
        throw new Error("Transition requires non-empty from, on and to");
      }
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isValidEffect(value: unknown): value is Effect {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    typeof value.type === "string" &&
    "payload" in value
  );
}

function isValidResult(value: unknown): value is Result {
  return (
    isObject(value) &&
    typeof value.from === "string" &&
    typeof value.event === "string" &&
    typeof value.to === "string" &&
    Object.values(Decisions).includes(value.decision as Decision) &&
    Array.isArray(value.effects) &&
    value.effects.every(isValidEffect)
  );
}
