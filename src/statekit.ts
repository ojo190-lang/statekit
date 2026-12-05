export type State = string;
export type Event = string;

export const UNKNOWN = "unknown" as const;

export const Decisions = {
  Applied: "applied",
  Denied: "denied",
  Unclear: "unclear",
} as const;

export type Decision = (typeof Decisions)[keyof typeof Decisions];

export type Transition<C> = {
  from: State;
  on: Event;
  to: State;
  guard?: (context: C, payload: unknown) => boolean;
  action?: (context: C, payload: unknown) => C;
  reason?: string;
};

export type Definition<C> = {
  initial?: State;
  context: C;
  transitions: readonly Transition<C>[];
};

export type Result = {
  from: State;
  event: Event;
  to: State;
  decision: Decision;
  reason?: string;
};

export type Snapshot<C> = {
  state: State;
  context: C;
  history: readonly Result[];
};

export class Machine<C> {
  readonly #transitions: readonly Transition<C>[];
  #state: State;
  #context: C;
  #history: Result[] = [];
  #sending = false;

  constructor(definition: Definition<C>) {
    this.#state = definition.initial ?? UNKNOWN;
    this.#context = structuredClone(definition.context);
    this.#transitions = [...definition.transitions];
    this.#validateDefinition();
  }

  static restore<C>(
    definition: Definition<C>,
    snapshot: Snapshot<C>,
  ): Machine<C> {
    const machine = new Machine(definition);
    const knownStates = new Set<State>([
      definition.initial ?? UNKNOWN,
      ...definition.transitions.flatMap((transition) => [
        transition.from,
        transition.to,
      ]),
    ]);

    if (!knownStates.has(snapshot.state)) {
      throw new Error(`Snapshot contains unknown state "${snapshot.state}"`);
    }
    if (!Array.isArray(snapshot.history)) {
      throw new Error("Snapshot history must be an array");
    }

    machine.#state = snapshot.state;
    machine.#context = structuredClone(snapshot.context);
    machine.#history = structuredClone(snapshot.history) as Result[];
    return machine;
  }

  send(event: Event, payload: unknown = undefined): Result {
    if (this.#sending) {
      throw new Error("Re-entrant machine.send is not allowed");
    }

    this.#sending = true;
    try {
      return this.#send(event, payload);
    } finally {
      this.#sending = false;
    }
  }

  snapshot(): Snapshot<C> {
    return {
      state: this.#state,
      context: structuredClone(this.#context),
      history: structuredClone(this.#history),
    };
  }

  #send(event: Event, payload: unknown): Result {
    const from = this.#state;
    const transition = this.#transitions.find(
      (candidate) => candidate.from === from && candidate.on === event,
    );

    if (!transition) {
      const result: Result = {
        from,
        event,
        to: from,
        decision: from === UNKNOWN ? Decisions.Unclear : Decisions.Denied,
        reason: "no transition for state and event",
      };
      this.#history.push(result);
      return result;
    }

    let guardPassed = true;
    if (transition.guard) {
      try {
        guardPassed = transition.guard(
          structuredClone(this.#context),
          structuredClone(payload),
        );
      } catch (error) {
        const result: Result = {
          from,
          event,
          to: from,
          decision: Decisions.Denied,
          reason:
            error instanceof Error
              ? `transition guard failed: ${error.message}`
              : "transition guard failed",
        };
        this.#history.push(result);
        return result;
      }
    }

    if (!guardPassed) {
      const result: Result = {
        from,
        event,
        to: from,
        decision: Decisions.Denied,
        ...(transition.reason ? { reason: transition.reason } : {}),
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
        const result: Result = {
          from,
          event,
          to: from,
          decision: Decisions.Denied,
          reason:
            error instanceof Error
              ? `transition action failed: ${error.message}`
              : "transition action failed",
        };
        this.#history.push(result);
        return result;
      }
    }

    this.#state = transition.to;
    this.#context = nextContext;
    const result: Result = {
      from,
      event,
      to: transition.to,
      decision: Decisions.Applied,
      ...(transition.reason ? { reason: transition.reason } : {}),
    };
    this.#history.push(result);
    return result;
  }

  #validateDefinition(): void {
    const seen = new Set<string>();

    for (const transition of this.#transitions) {
      if (!transition.from || !transition.on || !transition.to) {
        throw new Error("Transition requires non-empty from, on and to");
      }
      const key = JSON.stringify([transition.from, transition.on]);
      if (seen.has(key)) {
        throw new Error(
          `Duplicate transition for state "${transition.from}" and event "${transition.on}"`,
        );
      }
      seen.add(key);
    }
  }
}
