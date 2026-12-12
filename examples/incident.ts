import { Machine } from "../src/index.ts";

export function createIncidentMachine() {
  return new Machine({
    initial: "triggered",
    context: {
      postmortem: "",
      escalationLevel: 0,
      acknowledgementToken: "",
      acknowledgementVersion: 0,
    },
    transitions: [
      {
        from: "triggered",
        on: "ACKNOWLEDGE",
        to: "triggered",
        guard: (context, payload) => {
          const acknowledgement = parseAcknowledgement(payload);
          return acknowledgement.version >= context.acknowledgementVersion &&
            (acknowledgement.version > context.acknowledgementVersion ||
              acknowledgement.token === context.acknowledgementToken);
        },
        action: (context, payload) => {
          const acknowledgement = parseAcknowledgement(payload);
          if (
            acknowledgement.version === context.acknowledgementVersion &&
            acknowledgement.token === context.acknowledgementToken
          ) {
            return context;
          }
          return {
            ...context,
            acknowledgementToken: acknowledgement.token,
            acknowledgementVersion: acknowledgement.version,
          };
        },
        reason: "ACK requires the latest version and token",
      },
      {
        from: "triggered",
        on: "INVESTIGATE",
        to: "investigating",
      },
      {
        from: "triggered",
        on: "ESCALATE",
        to: "triggered",
        action: (context) => ({
          ...context,
          escalationLevel: context.escalationLevel + 1,
        }),
      },
      {
        from: "investigating",
        on: "RESOLVE",
        to: "resolved",
      },
      {
        from: "resolved",
        on: "CLOSE",
        to: "closed",
        guard: (_context, payload) => {
          const postmortem = (payload as { postmortem?: unknown } | undefined)
            ?.postmortem;
          return typeof postmortem === "string" && postmortem.length > 0;
        },
        action: (context, payload) => ({
          ...context,
          postmortem: (payload as { postmortem: string }).postmortem,
        }),
        reason: "postmortem is required",
      },
    ],
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const machine = createIncidentMachine();
  console.log(machine.send("ACKNOWLEDGE", { token: "ack-101", version: 1 }));
  console.log(machine.send("ACKNOWLEDGE", { token: "ack-101", version: 1 }));
  console.log(machine.send("INVESTIGATE"));
  console.log(machine.send("RESOLVE"));
  console.log(machine.send("CLOSE", { postmortem: "pm-101" }));
}

function parseAcknowledgement(payload: unknown): {
  token: string;
  version: number;
} {
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("token" in payload) ||
    !("version" in payload) ||
    typeof payload.token !== "string" ||
    payload.token.length === 0 ||
    typeof payload.version !== "number" ||
    !Number.isSafeInteger(payload.version) ||
    payload.version < 1
  ) {
    throw new TypeError("ACK payload requires token and positive integer version");
  }
  return { token: payload.token, version: payload.version };
}
