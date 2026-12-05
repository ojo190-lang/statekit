import { Machine } from "../src/index.ts";

export function createIncidentMachine() {
  return new Machine({
    initial: "triggered",
    context: { postmortem: "", escalationLevel: 0 },
    transitions: [
      {
        from: "triggered",
        on: "ACKNOWLEDGE",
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
  console.log(machine.send("ACKNOWLEDGE"));
  console.log(machine.send("RESOLVE"));
  console.log(machine.send("CLOSE", { postmortem: "pm-101" }));
}
