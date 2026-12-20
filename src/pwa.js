let promptEvent;
let registration;

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  promptEvent = event;
  window.dispatchEvent(new Event('kajer-install'));
});

export function registerDesk() {
  if ('serviceWorker' in navigator) {
    registration ??= navigator.serviceWorker.register(new URL('../sw.js', import.meta.url), { type: 'module' });
    registration.catch(() => {});
  }
}

export const installAvailable = () => Boolean(promptEvent);

export async function installDesk() {
  const event = promptEvent;
  if (!event) return;
  promptEvent = undefined;
  try { await event.prompt(); } finally { window.dispatchEvent(new Event('kajer-install')); }
}

export async function scannerOffline(progress) {
  registerDesk();
  await registration;
  const { active } = await navigator.serviceWorker.ready;
  const channel = new MessageChannel();
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      channel.port1.close();
      reject(new Error('timeout'));
    }, progress ? 240_000 : 5000);
    channel.port1.onmessage = ({ data }) => {
      if (data.total) return progress?.(data);
      clearTimeout(timeout);
      channel.port1.close();
      if (!progress || data.ready) resolve(data);
      else reject(new Error(data.quota ? 'quota' : 'network'));
    };
    active.postMessage({ type: progress ? 'scanner-offline' : 'scanner-check' }, [channel.port2]);
  });
}
