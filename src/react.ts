import { useCallback, useEffect, useRef, useState } from "react";

import {
  Machine,
  type Event,
  type EventPayloads,
  type Result,
  type State,
} from "./statekit.ts";

type PayloadlessEvent<P extends EventPayloads> = {
  [E in keyof P & Event]: undefined extends P[E] ? E : never;
}[keyof P & Event];

export type ReactMachine<
  C,
  S extends State,
  P extends EventPayloads,
> = {
  snapshot: Machine<C, S, P>["snapshot"];
  send<E extends keyof P & Event>(
    event: E,
    ...args: undefined extends P[E] ? [payload?: P[E]] : [payload: P[E]]
  ): Result<S, E>;
  runAsync<T>(
    operation: Promise<T>,
    events: {
      start: PayloadlessEvent<P>;
      resolve: PayloadlessEvent<P>;
      reject: PayloadlessEvent<P>;
    },
  ): Promise<T>;
};

export function useMachine<
  C,
  S extends State,
  P extends EventPayloads,
>(machine: Machine<C, S, P>): ReactMachine<C, S, P> {
  const [, setVersion] = useState(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const send = useCallback(
    <E extends keyof P & Event>(
      event: E,
      ...args: undefined extends P[E] ? [payload?: P[E]] : [payload: P[E]]
    ) => {
      const result = machine.send(event, ...args);
      if (mounted.current) {
        setVersion((version) => version + 1);
      }
      return result;
    },
    [machine],
  );

  const runAsync = useCallback(
    async <T>(
      operation: Promise<T>,
      events: {
        start: PayloadlessEvent<P>;
        resolve: PayloadlessEvent<P>;
        reject: PayloadlessEvent<P>;
      },
    ): Promise<T> => {
      send(events.start, undefined as never);
      try {
        const value = await operation;
        if (mounted.current) {
          send(events.resolve, undefined as never);
        }
        return value;
      } catch (error) {
        if (mounted.current) {
          send(events.reject, undefined as never);
        }
        throw error;
      }
    },
    [send],
  );

  return {
    snapshot: machine.snapshot.bind(machine),
    send,
    runAsync,
  };
}
