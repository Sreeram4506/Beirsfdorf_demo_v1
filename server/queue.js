// Runs work side by side while its total cost fits the budget, in the order it
// was given. Work that costs more than the whole budget runs alone.
export function createBudget(total) {
  const waiting = [];
  let free = total;

  function startNext() {
    while (waiting.length > 0 && waiting[0].cost <= free) {
      const { cost, work, resolve } = waiting.shift();
      free -= cost;
      const result = Promise.resolve().then(work);
      resolve(result);
      result.catch(() => {}).then(() => { free += cost; startNext(); });
    }
  }

  return (cost, work) => new Promise((resolve) => {
    waiting.push({ cost: Math.min(cost, total), work, resolve });
    startNext();
  });
}

// Runs work one piece at a time.
export function createQueue() {
  const run = createBudget(1);
  return (work) => run(1, work);
}
