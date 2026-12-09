// The phones the `veloq` command found on this network, which it answers at one path of its own
// origin when it serves this page. A page served anywhere else has no such path, so every failure
// reads as no phones. A phone listed is a candidate address only: the pairing code and the pinned
// fingerprint still decide trust.

export const LOCAL_PHONES_PATH = '/local/phones';

export type LocalPhone = { address: string; protocol: number; fingerprint: string };

const isPhone = (entry: unknown): entry is LocalPhone => {
  if (typeof entry !== 'object' || entry === null) return false;
  const { address, protocol, fingerprint } = entry as Record<string, unknown>;
  return (
    typeof address === 'string' && typeof protocol === 'number' && typeof fingerprint === 'string'
  );
};

export async function readLocalPhones(fetcher: typeof fetch = fetch): Promise<LocalPhone[]> {
  try {
    const response = await fetcher(LOCAL_PHONES_PATH);
    if (!response.ok) return [];
    const body: unknown = await response.json();
    return Array.isArray(body) ? body.filter(isPhone) : [];
  } catch {
    return [];
  }
}
