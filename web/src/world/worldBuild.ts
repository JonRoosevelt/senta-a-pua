export function finishBuild<T>(build: Generator<void, T>): T {
  let step = build.next();
  while (!step.done) step = build.next();
  return step.value;
}

export function advanceBuild(preparation: Generator<void, void>, budgetMs = 6): boolean {
  const deadline = performance.now() + budgetMs;
  do {
    const step = preparation.next();
    if (step.done) return true;
  } while (performance.now() < deadline);
  return false;
}
