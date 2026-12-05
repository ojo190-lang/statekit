import { Machine } from "../src/index.ts";

export function createApprovalMachine() {
  return new Machine({
    initial: "draft",
    context: { requestedBy: "", approvedBy: "" },
    transitions: [
      {
        from: "draft",
        on: "SUBMIT",
        to: "review",
        action: (context, payload) => ({
          ...context,
          requestedBy: (payload as { user: string }).user,
        }),
      },
      {
        from: "review",
        on: "APPROVE",
        to: "approved",
        guard: (_context, payload) =>
          (payload as { role?: unknown } | undefined)?.role === "approver",
        action: (context, payload) => ({
          ...context,
          approvedBy: (payload as { user: string }).user,
        }),
        reason: "approver role is required",
      },
      {
        from: "review",
        on: "REJECT",
        to: "draft",
      },
    ],
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const machine = createApprovalMachine();
  console.log(machine.send("SUBMIT", { user: "alice" }));
  console.log(
    machine.send("APPROVE", { user: "bob", role: "approver" }),
  );
  console.log(machine.snapshot());
}
