import { after } from "next/server";

/**
 * Runs work that must not hold up the response, but must still finish.
 *
 * A bare `doThing().catch(() => {})` is not enough on Vercel: the function can
 * be frozen as soon as the response is sent, and the webhook or automation with
 * it. `after()` keeps it alive. Outside a request (tests, scripts) `after`
 * throws, so the work simply starts straight away.
 */
export function runInBackground(label: string, work: () => Promise<unknown>): void {
  const safely = async () => {
    try {
      await work();
    } catch (error) {
      console.error(`[background] ${label} failed`, error);
    }
  };

  try {
    after(safely);
  } catch {
    void safely();
  }
}
