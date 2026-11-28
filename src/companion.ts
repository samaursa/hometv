/** The bridge responds synchronously to a probe, including in a retained localhost tab. */
export function companionInstalled(): boolean {
  let ready = false;
  const onReady = () => {
    ready = true;
  };
  document.addEventListener("hometv:ready", onReady);
  document.dispatchEvent(new Event("hometv:probe"));
  document.removeEventListener("hometv:ready", onReady);
  return ready;
}

let launching = false;
export async function openInCompanion(
  provider: number,
  url: string,
): Promise<void> {
  if (!companionInstalled())
    throw new Error(
      "Open HomeTV from its Chrome extension to use remote Back.",
    );
  if (launching) throw new Error("A provider is already opening.");
  launching = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const onResult = (event: Event) => {
        const data = (event as CustomEvent).detail;
        if (data?.requestId !== requestId) return;
        cleanup();
        if (data.ok === true) resolve();
        else
          reject(
            new Error(data.error || "Chrome could not open the provider tab."),
          );
      };
      const timer = window.setTimeout(() => {
        cleanup();
        reject(
          new Error(
            "HomeTV did not receive a launch confirmation. Check the current tab before trying again.",
          ),
        );
      }, 10000);
      function cleanup() {
        window.clearTimeout(timer);
        document.removeEventListener("hometv:result", onResult);
      }
      document.addEventListener("hometv:result", onResult);
      document.dispatchEvent(
        new CustomEvent("hometv:launch", {
          detail: { requestId, provider, url },
        }),
      );
    });
  } finally {
    launching = false;
  }
}
