import { useEffect, useState } from 'react';
import { player } from '../../services/player/PlayerService';
import { usePlayer } from '../../hooks/useStores';

export function useSleepRemaining() {
  const { sleepEndsAt } = usePlayer();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!sleepEndsAt) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [sleepEndsAt]);
  return sleepEndsAt ? Math.max(0, Math.ceil((sleepEndsAt - now - 500) / 60000)) : null;
}

export function SleepTimerControl() {
  const remaining = useSleepRemaining();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between text-xs text-muted">
        <span>Sleep timer</span>
        <b className="text-sm text-primary">{remaining !== null ? `${remaining} min left` : 'Off'}</b>
      </div>
      <div className="grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Sleep timer">
        {[15, 30, 45, 60].map((m) => (
          <button key={m} className="chip" aria-pressed={false} onClick={() => player.setSleepTimer(m)}>
            {m} min
          </button>
        ))}
        <button className="chip" aria-pressed={remaining === null} onClick={() => player.setSleepTimer(null)}>
          Off
        </button>
      </div>
    </div>
  );
}
