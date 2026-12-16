import { EXPLORER } from '../lib/config.ts';

export type Outcome = { kind: 'ok'; title: string; hash?: string; lines?: string[] } | { kind: 'error'; message: string };

export function TxResult({ outcome }: { outcome: Outcome | null }) {
  if (!outcome) return null;
  if (outcome.kind === 'error') return <div className="note error" role="alert">{outcome.message}</div>;
  return (
    <div className="note ok" role="status">
      <strong>{outcome.title}</strong>
      {outcome.lines?.map((l) => <div key={l}>{l}</div>)}
      {outcome.hash && (
        <a href={`${EXPLORER}/tx/${outcome.hash}`} target="_blank" rel="noreferrer">View transaction on Stellar Expert</a>
      )}
    </div>
  );
}
