const transitions = [
  { from: "draft", on: "SUBMIT", to: "review" },
  {
    from: "review",
    on: "APPROVE",
    to: "approved",
    guard: "approver role",
  },
];

const initialSnapshot = () => ({
  state: "draft",
  context: { role: "viewer" },
  history: [],
});

let snapshot = initialSnapshot();

const role = document.querySelector("#approver-role");
const status = document.querySelector("#demo-status");
const output = document.querySelector("#snapshot");
const submitButton = document.querySelector("#submit");
const approveButton = document.querySelector("#approve");

role.addEventListener("change", () => {
  snapshot.context.role = role.checked ? "approver" : "viewer";
  render();
});

document.querySelector("#submit").addEventListener("click", () => {
  send("SUBMIT");
});

document.querySelector("#approve").addEventListener("click", () => {
  send("APPROVE");
});

document.querySelector("#reset").addEventListener("click", () => {
  snapshot = initialSnapshot();
  role.checked = false;
  render("ready", "Reset to a fresh draft.");
});

function send(event) {
  const from = snapshot.state;
  const transition = transitions.find(
    (candidate) => candidate.from === from && candidate.on === event,
  );

  if (!transition) {
    record(from, event, from, "denied", "no transition for state and event");
    render("denied", `No ${event} transition exists from ${from}.`);
    return;
  }

  if (transition.guard && snapshot.context.role !== "approver") {
    record(from, event, from, "denied", `${transition.guard} is required`);
    render("denied", "Approval denied. Enable approver and retry.");
    return;
  }

  snapshot.state = transition.to;
  record(from, event, transition.to, "applied");
  render(
    "applied",
    event === "SUBMIT"
      ? "Submitted for review. The approval guard is now relevant."
      : "Approval applied atomically.",
  );
}

function record(from, event, to, decision, reason) {
  snapshot.history.push({
    from,
    event,
    to,
    decision,
    ...(reason ? { reason } : {}),
  });
}

function render(result = "ready", message = "Choose a transition.") {
  document.querySelectorAll("[data-state]").forEach((node) => {
    const state = node.dataset.state;
    const completed =
      (snapshot.state === "review" && state === "draft") ||
      snapshot.state === "approved";
    node.classList.toggle("active", state === snapshot.state);
    node.classList.toggle("complete", completed);
  });

  status.className = `demo-status ${result}`;
  status.textContent = `${result} — ${message}`;
  output.textContent = JSON.stringify(snapshot, null, 2);
  submitButton.disabled = snapshot.state !== "draft";
  approveButton.disabled = snapshot.state !== "review";
}

render("ready", "Submit the draft, then try approving as a viewer.");
