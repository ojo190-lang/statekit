# ADR-0004: Cienka warstwa maszyny stanów dla przepływu agenta

**Status:** proposed

**Kontekst:** istniejące skrypty Git, warm-cache i pre-commit są sprawdzoną
implementacją operacji. Należy uporządkować ich kolejność bez zastępowania
skryptów nową orkiestracją.

**Decyzja:**

- przepływ reprezentuje typowana maszyna stanów:
  `NoBranch -> BranchCreated -> Committed -> PreCommitPassed -> Pushed -> Merged`,
- guardy przyjmują tylko kontekst i zdarzenia; nie wywołują Git ani skryptów,
- akcja przejścia zwraca nowy kontekst i listę efektów jako dane,
- efekty są mapowane do istniejących operacji:
  `CreateTaskBranch` -> `scripts/create-task-branch.ps1`,
  `RunPreCommit` -> `scripts/run-pre-commit.ps1`,
- operacje commit/push/merge są emitowane jako osobne efekty i wymagają
  potwierdzenia. Nie zastępują istniejącego przepływu Git ani hooków.

**Konsekwencje:** dodatkową warstwę można testować deterministycznie bez
repozytorium i wykonywać dopiero przez jawny executor/komendę. Istniejące
skrypty pozostają jedyną implementacją konkretnych operacji.
