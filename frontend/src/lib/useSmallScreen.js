import { useSyncExternalStore } from 'react';

// Phones, tablets and narrow windows: below Tailwind's lg, where the menu
// would leave too little room for the page.
const query = window.matchMedia('(max-width: 1023px)');
const subscribe = (onChange) => {
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

export default function useSmallScreen() {
  return useSyncExternalStore(subscribe, () => query.matches);
}
