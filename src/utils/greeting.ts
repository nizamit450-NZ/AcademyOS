import { useEffect, useState } from 'react';

export interface GreetingInfo {
  greeting: string;
  periodLabel: string;
  formattedDate: string;
}

export function getTimeGreeting(date = new Date()): GreetingInfo {
  const hour = date.getHours();
  let greeting = 'Good evening';
  let periodLabel = 'Evening';

  if (hour >= 5 && hour < 12) {
    greeting = 'Good morning';
    periodLabel = 'Morning';
  } else if (hour >= 12 && hour < 17) {
    greeting = 'Good afternoon';
    periodLabel = 'Afternoon';
  } else if (hour >= 17 && hour < 21) {
    greeting = 'Good evening';
    periodLabel = 'Evening';
  } else {
    greeting = 'Good night';
    periodLabel = 'Night';
  }

  const formattedDate = date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });

  return { greeting, periodLabel, formattedDate };
}

export function useTimeGreeting(): GreetingInfo {
  const [info, setInfo] = useState<GreetingInfo>(() => getTimeGreeting());

  useEffect(() => {
    const update = () => setInfo(getTimeGreeting());
    const id = window.setInterval(update, 60_000);
    return () => window.clearInterval(id);
  }, []);

  return info;
}
